import type { PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import { act, renderHook } from "@testing-library/react";
import type { MutableRefObject } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useChatSessionStore, type ChatSessionStore } from "@/features/chat/hooks/use-chat-session-store";
import { usePiChatSessionEvents } from "@/features/chat/hooks/use-session-events";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { EMPTY_SESSION_PRESENTATION, type ChatStreamRecoveryState } from "@/features/chat/lib/chat-stream-state";

type SessionEventsHarness = {
	client: ChatClient;
	metadata?: { sessionId?: string };
	recoveryRef?: MutableRefObject<ChatStreamRecoveryState>;
	sessionId?: string;
};

function renderSessionEvents(options: SessionEventsHarness) {
	return renderHook(
		({ sessionId }) => {
			const store: ChatSessionStore = useChatSessionStore(options.metadata ?? { sessionId: sessionId! });
			usePiChatSessionEvents({
				client: options.client,
				dispatch: store.dispatch,
				recoveryRef: options.recoveryRef,
				sessionId,
				stateRef: store.stateRef,
			});
			return store;
		},
		{ initialProps: { sessionId: options.sessionId } },
	);
}

describe("usePiChatSessionEvents", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("keeps the active reply across a nonterminal session reset", async () => {
		class Source {
			static current: Source;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			onerror = null;
			close = vi.fn();
			constructor() {
				Source.current = this;
			}
		}
		vi.stubGlobal("EventSource", Source);
		const { result, unmount } = renderSessionEvents({ client: {} as ChatClient, sessionId: "reset-session" });
		const send = (frame: unknown) =>
			Source.current.onmessage?.(new MessageEvent("message", { data: JSON.stringify(frame) }));
		await act(async () => {
			send({ type: "start", id: "reply", runId: "run", sessionId: "reset-session" });
			send({ type: "delta", text: "before " });
			send({
				type: "done",
				runId: "run",
				sessionId: "reset-session",
				sessionReset: true,
				message: { id: "reset", role: "assistant", parts: [] },
			});
			send({ type: "delta", text: "after" });
		});
		const messages = result.current.state.stream.messages;
		expect(messages).toHaveLength(1);
		expect(messages[0]).toMatchObject({ id: "reply", parts: [{ type: "text", text: "before after" }] });
		unmount();
	});

	it("merges question updates into the active assistant bubble", async () => {
		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor() {
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);
		const { result } = renderSessionEvents({ client: {} as ChatClient, sessionId: "session-a" });
		await act(async () => {
			result.current.dispatch({
				type: "messages/set",
				messages: [{ id: "active-assistant", role: "assistant", parts: [{ type: "text", text: "" }] }],
			});
			result.current.dispatch({ type: "status", status: "streaming" });
		});
		const source = EventSourceStub.instances[0]!;
		await act(async () => {
			source.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "tool",
						part: {
							type: "tool-Question",
							toolCallId: "question-1",
							state: "input-streaming",
							input: { title: "Choose" },
						},
					}),
				}),
			);
		});
		expect(result.current.state.stream.messages).toHaveLength(1);
		expect(result.current.state.stream.messages[0]?.parts).toContainEqual(
			expect.objectContaining({ toolCallId: "question-1", state: "input-streaming" }),
		);
		await act(async () => {
			result.current.dispatch({
				type: "messages/set",
				messages: [
					{
						id: "duplicate-question",
						role: "assistant",
						parts: [{ type: "tool-Question", toolCallId: "question-1", state: "input-streaming" }],
					},
					...result.current.state.stream.messages,
				],
			});
		});

		await act(async () => {
			source.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "tool",
						part: {
							type: "tool-Question",
							toolCallId: "question-1",
							state: "output-available",
							output: { choice: "yes" },
						},
					}),
				}),
			);
		});
		expect(result.current.state.stream.messages).toHaveLength(1);
		expect(result.current.state.stream.messages[0]?.id).toBe("active-assistant");
		expect(result.current.state.stream.messages[0]?.parts).toContainEqual(
			expect.objectContaining({ toolCallId: "question-1", state: "output-available" }),
		);
	});

	it("applies ordered replay once and stops at gaps or malformed frames", async () => {
		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor() {
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);
		const applyEvent = vi.fn();
		const recoveryRef = {
			current: {
				active: true,
				sessionId: "session-recovery",
				cursor: { generation: "gen-1", sequence: 4 },
				needsSnapshot: false,
				applyEvent,
			},
		};
		renderSessionEvents({ client: {} as ChatClient, recoveryRef, sessionId: "session-recovery" });
		const source = EventSourceStub.instances[0]!;
		const send = (sequence: number, text = "replayed") =>
			source.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "delta",
						text,
						eventCursor: { generation: "gen-1", sequence },
					}),
					lastEventId: String(sequence),
				}),
			);
		await act(async () => {
			source.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "reasoning_text",
						phase: "delta",
						text: "invalid index",
						eventCursor: { generation: "gen-1", sequence: 5 },
					}),
					lastEventId: "5",
				}),
			);
			send(6);
			send(6);
		});
		expect(applyEvent).toHaveBeenCalledOnce();
		expect(recoveryRef.current.cursor).toEqual({ generation: "gen-1", sequence: 6 });
		await act(async () => send(8));
		expect(applyEvent).toHaveBeenCalledOnce();
		expect(recoveryRef.current.needsSnapshot).toBe(true);
	});

	it("ignores an agent-settled hydration that resolves after the visible session changes", async () => {
		let resolveSession!: (value: {
			messages: [];
			presentation: PrimeAgentSessionPresentation;
			session: { sessionId: string };
		}) => void;
		const loadSession = vi.fn(
			() =>
				new Promise<{ messages: []; presentation: PrimeAgentSessionPresentation; session: { sessionId: string } }>(
					(resolve) => {
						resolveSession = resolve;
					},
				),
		);
		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor() {
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);

		const { result } = renderSessionEvents({
			client: { loadSession } as unknown as ChatClient,
			sessionId: "session-a",
		});

		await act(async () => {
			EventSourceStub.instances[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "state", state: { name: "agent_settled" } }),
				}),
			);
		});
		await act(async () => {
			result.current.dispatch({ type: "session/metadata", metadata: { sessionId: "session-b" } });
		});
		await act(async () => {
			resolveSession({
				messages: [],
				presentation: EMPTY_SESSION_PRESENTATION,
				session: { sessionId: "session-a" },
			});
			await Promise.resolve();
		});

		// The stale hydration must not commit: the visible session stays on
		// session-b with an untouched transcript.
		expect(result.current.state.stream.messages).toEqual([]);
		expect(result.current.state.stream.sessionMetadata).toEqual({ sessionId: "session-b" });
	});

	it("ignores an agent-settled hydration that resolves after effect teardown", async () => {
		let resolveSession!: (value: {
			messages: [];
			presentation: PrimeAgentSessionPresentation;
			session: { sessionId: string };
		}) => void;
		const loadSession = vi.fn(
			() =>
				new Promise<{ messages: []; presentation: PrimeAgentSessionPresentation; session: { sessionId: string } }>(
					(resolve) => {
						resolveSession = resolve;
					},
				),
		);

		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor() {
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);

		const { result, unmount } = renderSessionEvents({
			client: { loadSession } as unknown as ChatClient,
			sessionId: "session-a",
		});

		await act(async () => {
			EventSourceStub.instances[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "state", state: { name: "agent_settled" } }),
				}),
			);
		});
		unmount();
		await act(async () => {
			resolveSession({
				messages: [],
				presentation: EMPTY_SESSION_PRESENTATION,
				session: { sessionId: "session-a" },
			});
			await Promise.resolve();
		});

		expect(result.current.state.stream.messages).toEqual([]);
		expect(result.current.state.stream.sessionMetadata).toEqual({ sessionId: "session-a" });
	});

	it("ignores queued frames from a closed session stream after a session switch", async () => {
		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor() {
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);

		const { result, rerender } = renderSessionEvents({ client: {} as ChatClient, sessionId: "session-a" });

		const staleSource = EventSourceStub.instances[0]!;
		rerender({ sessionId: "session-b" });
		await act(async () => {
			staleSource.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "state", state: { message: "stale state" } }),
				}),
			);
		});

		expect(staleSource.close).toHaveBeenCalledOnce();
		expect(result.current.state.stream.activityLabel).toBeUndefined();
	});

	it("ignores a queued frame from a stream superseded by reconnect", async () => {
		vi.useFakeTimers();
		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor() {
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);
		const { result } = renderSessionEvents({ client: {} as ChatClient, sessionId: "session-a" });

		const staleSource = EventSourceStub.instances[0]!;
		await act(async () => {
			staleSource.onerror?.();
			await vi.advanceTimersByTimeAsync(2_000);
		});
		await act(async () => {
			staleSource.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "state", state: { message: "stale state" } }),
				}),
			);
		});

		expect(EventSourceStub.instances).toHaveLength(2);
		expect(result.current.state.stream.activityLabel).toBeUndefined();
	});

	it("retries failed snapshots without advancing the durable cursor", async () => {
		vi.useFakeTimers();
		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor() {
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);
		const key = "pi:sse:last-event-id:resync-test";
		window.sessionStorage.removeItem(key);
		let resolveLoad!: (value: unknown) => void;
		const loadSession = vi
			.fn()
			.mockRejectedValueOnce(new Error("temporary"))
			.mockImplementation(
				() =>
					new Promise((resolve) => {
						resolveLoad = resolve;
					}),
			);
		const { result, unmount } = renderSessionEvents({
			client: { loadSession } as unknown as ChatClient,
			sessionId: "resync-test",
		});
		const send = (data: unknown, sequence = "") =>
			EventSourceStub.instances[0]!.onmessage?.(
				new MessageEvent("message", { data: JSON.stringify(data), lastEventId: sequence }),
			);
		await act(async () => {
			send({ type: "connected", streamGeneration: "g" });
			send({ type: "queue", steering: [], followUp: [] }, "4");
			send({ type: "state", state: { name: "agent_settled", message: "resync-required" } }, "10");
		});
		expect(JSON.parse(window.sessionStorage.getItem(key)!).lastEventId).toBe(4);
		await act(async () => {
			send({ type: "queue", steering: [], followUp: [] }, "11");
			await vi.advanceTimersByTimeAsync(2_000);
		});
		expect(loadSession).toHaveBeenCalledTimes(2);
		expect(JSON.parse(window.sessionStorage.getItem(key)!).lastEventId).toBe(4);
		await act(async () => {
			resolveLoad({
				session: { sessionId: "resync-test" },
				messages: [],
				planPresentations: [],
				presentation: EMPTY_SESSION_PRESENTATION,
			});
		});
		expect(JSON.parse(window.sessionStorage.getItem(key)!).lastEventId).toBe(10);
		// The resync hydration committed: the canonical presentation landed in
		// the store while the transcript stayed empty.
		expect(result.current.state.stream.presentation).toBe(EMPTY_SESSION_PRESENTATION);
		expect(result.current.state.stream.messages).toEqual([]);
		unmount();
	});

	it("persists streamGeneration with lastEventId and resets the stored cursor on cursorReset", async () => {
		vi.useFakeTimers();
		class EventSourceStub {
			static instances: EventSourceStub[] = [];
			readonly url: string;
			readonly close = vi.fn();
			onerror: (() => void) | null = null;
			onmessage: ((event: MessageEvent<string>) => void) | null = null;
			constructor(url: string) {
				this.url = url;
				EventSourceStub.instances.push(this);
			}
		}
		vi.stubGlobal("EventSource", EventSourceStub);
		window.sessionStorage.removeItem("pi:sse:last-event-id:session-gen");

		const loadSession = vi.fn(async () => ({
			messages: [],
			presentation: EMPTY_SESSION_PRESENTATION,
			session: { sessionId: "session-gen" },
		}));
		const { result } = renderSessionEvents({
			client: { loadSession } as unknown as ChatClient,
			sessionId: "session-gen",
		});

		const first = EventSourceStub.instances[0]!;
		await act(async () => {
			first.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "connected",
						sessionId: "session-gen",
						streamGeneration: "gen-1",
					}),
				}),
			);
			first.onmessage?.(
				new MessageEvent("message", {
					lastEventId: "14",
					data: JSON.stringify({ type: "queue", steering: ["hi"], followUp: [] }),
				}),
			);
		});

		expect(window.sessionStorage.getItem("pi:sse:last-event-id:session-gen")).toBe(
			JSON.stringify({ generation: "gen-1", lastEventId: 14 }),
		);
		expect(result.current.state.stream.queue).toEqual({ steering: ["hi"], followUp: [] });

		await act(async () => {
			first.onerror?.();
			await vi.advanceTimersByTimeAsync(2_000);
		});

		const second = EventSourceStub.instances[1]!;
		expect(second.url).toContain("streamGeneration=gen-1");
		expect(second.url).toContain("lastEventId=14");

		await act(async () => {
			second.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "connected",
						sessionId: "session-gen",
						streamGeneration: "gen-2",
						cursorReset: true,
					}),
				}),
			);
			second.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "state",
						state: { name: "agent_settled", message: "resync-required" },
					}),
				}),
			);
		});

		expect(window.sessionStorage.getItem("pi:sse:last-event-id:session-gen")).toBe(
			JSON.stringify({ generation: "gen-2", lastEventId: 0 }),
		);
		expect(result.current.state.stream.activityLabel).toBeUndefined();
		expect(loadSession).toHaveBeenCalledWith({ sessionId: "session-gen" });
	});
});
