import type {
	ChatQueueMutationRequest,
	ChatRequest,
	ChatSessionInfo,
	ChatSessionMetadata,
	ChatSessionResponse,
	ChatStreamEvent,
	PrimeAgentSessionPresentation,
} from "@prime-agent/web-protocol/chat-protocol";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { ChatRequestError, ChatStreamContractError } from "@/features/chat/lib/chat-fetch";
import { toChatMessage } from "@/features/chat/lib/chat-helpers";
import { usePiChat } from "@/features/chat/hooks/use-pi-chat";

const presentation: PrimeAgentSessionPresentation = {
	revision: 0,
	userBash: [],
	rlmChildren: [],
	refinements: [],
	artifactRuns: [],
};

type StreamCall = {
	onEvent: (event: ChatStreamEvent) => void;
	reject: (reason?: unknown) => void;
	request: ChatRequest;
	resolve: () => void;
};

function sessionResponse(session: ChatSessionMetadata): ChatSessionResponse {
	return {
		session,
		messages: [],
		planPresentations: [],
		presentation,
	};
}

function discoveredSession(sessionId: string, status: ChatSessionInfo["status"] = "idle"): ChatSessionInfo {
	return {
		sessionId,
		title: "Test session",
		createdAt: "2026-08-27T00:00:00.000Z",
		updatedAt: "2026-08-27T00:00:00.000Z",
		status,
		messageCount: 0,
		firstMessage: "Test session",
	};
}

function startEvent(sessionId: string, requestKind?: "session-command"): ChatStreamEvent {
	return {
		type: "start",
		id: `${sessionId}-assistant`,
		runId: `${sessionId}-run`,
		sessionId,
		requestKind,
	};
}

function queueEvent(): ChatStreamEvent {
	return { type: "queue", steering: ["queued"], followUp: [] };
}

function sessionCommandDoneEvent(sessionId: string): ChatStreamEvent {
	return {
		type: "done",
		runId: `${sessionId}-command-run`,
		sessionId,
		requestKind: "session-command",
		message: toChatMessage(`${sessionId}-command-result`, "assistant", [
			{ type: "text", text: "Session command completed" },
		]),
	};
}

function sessionResetDoneEvent(sessionId: string): ChatStreamEvent {
	return {
		type: "done",
		runId: `${sessionId}-reset-run`,
		sessionId,
		sessionReset: true,
		message: toChatMessage(`${sessionId}-reset-message`, "assistant", []),
	};
}

function completedSessionResponse(sessionId: string, prompt = "primary"): ChatSessionResponse {
	return {
		session: { sessionId },
		messages: [
			toChatMessage("persisted-user", "user", [{ type: "text", text: prompt }]),
			toChatMessage("persisted-assistant", "assistant", [{ type: "text", text: "completed answer" }]),
		],
		planPresentations: [],
		presentation,
	};
}

async function flush() {
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, reject, resolve };
}

function createQueryWrapper() {
	const queryClient = new QueryClient({
		defaultOptions: {
			mutations: { retry: false },
			queries: { retry: false, refetchOnWindowFocus: false },
		},
	});
	return function QueryWrapper({ children }: { children: ReactNode }) {
		return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
	};
}

function createHarness(sessionId = "session-a", availableSessions: Array<ChatSessionInfo> = [], strictMode = false) {
	const discoveredSessions =
		availableSessions.length > 0
			? availableSessions
			: [
					{
						sessionId,
						title: "Test session",
						createdAt: "2026-08-27T00:00:00.000Z",
						updatedAt: "2026-08-27T00:00:00.000Z",
						status: "idle" as const,
						messageCount: 0,
						firstMessage: "Test session",
					},
				];
	const eventSources: TestEventSource[] = [];
	class TestEventSource {
		onerror: (() => void) | null = null;
		onmessage: ((event: MessageEvent<string>) => void) | null = null;
		readonly close = vi.fn();
		readonly url: string;

		constructor(url: string) {
			this.url = url;
			eventSources.push(this);
		}
	}
	vi.stubGlobal("EventSource", TestEventSource);

	const streams: Array<StreamCall> = [];
	const persistSession = vi.fn();
	const loadSession = vi.fn().mockImplementation(async (metadata: ChatSessionMetadata) => sessionResponse(metadata));
	const mutateQueuedMessage = vi.fn().mockImplementation(async (request: ChatQueueMutationRequest) => {
		if (request.mutation?.type === "replace") {
			return {
				status: "applied" as const,
				queue: {
					steering: request.lane === "steering" ? [request.mutation.text] : [],
					followUp: request.lane === "followUp" ? [request.mutation.text] : [],
				},
			};
		}
		return { status: "applied" as const, queue: { steering: [], followUp: [] } };
	});
	const deleteQueuedMessage = vi.fn((request) =>
		mutateQueuedMessage({ ...request, mutation: request.mutation ?? { type: "delete" } }),
	);
	const client = {
		abortSession: vi.fn().mockResolvedValue(undefined),
		createSession: vi.fn().mockResolvedValue(sessionResponse({ sessionId: "recovered-session" })),
		deleteQueuedMessage,
		mutateQueuedMessage,
		listSessions: vi.fn().mockResolvedValue(discoveredSessions),
		loadSession,
		resumeSession: vi.fn().mockImplementation(async (metadata: ChatSessionMetadata) => sessionResponse(metadata)),
		streamMessage: vi.fn(
			(request: ChatRequest, onEvent: (event: ChatStreamEvent) => void, signal?: AbortSignal) =>
				new Promise<void>((resolve, reject) => {
					const call: StreamCall = { onEvent, reject, request, resolve };
					streams.push(call);
					if (signal?.aborted) {
						reject(new DOMException("Aborted", "AbortError"));
						return;
					}
					signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
						once: true,
					});
				}),
		),
	} as unknown as ChatClient;

	const QueryWrapper = createQueryWrapper();
	const hook = strictMode
		? renderHook(
				() =>
					usePiChat(undefined, {
						client,
						initialSessionMetadata: { sessionId },
						persistSession,
					}),
				{
					wrapper: ({ children }) => (
						<StrictMode>
							<QueryWrapper>{children}</QueryWrapper>
						</StrictMode>
					),
				},
			)
		: renderHook(
				() =>
					usePiChat(undefined, {
						client,
						initialSessionMetadata: { sessionId },
						persistSession,
					}),
				{ wrapper: QueryWrapper },
			);

	return { client, ...hook, eventSources, loadSession, streams };
}

describe("usePiChat stream admission", () => {
	it("keeps an empty project selected when an older session load succeeds", async () => {
		const { client, result } = createHarness();
		await act(async () => flush());
		const staleResume = deferred<ChatSessionResponse>();
		vi.mocked(client.resumeSession).mockReturnValueOnce(staleResume.promise);

		let first!: Promise<boolean>;
		await act(async () => {
			first = result.current.switchProject("project-a", "session-a");
			await result.current.switchProject("project-b");
			staleResume.resolve(sessionResponse({ sessionId: "session-a", projectId: "project-a" }));
			await expect(first).resolves.toBe(false);
		});

		expect(result.current.sessionMetadata).toEqual({ projectId: "project-b" });
	});

	it("does not recover a stale failed resume after a newer resume succeeds", async () => {
		const { client, result } = createHarness();
		await act(async () => flush());
		const staleResume = deferred<ChatSessionResponse>();
		vi.mocked(client.resumeSession)
			.mockReturnValueOnce(staleResume.promise)
			.mockResolvedValueOnce(sessionResponse({ sessionId: "session-b" }));

		let first!: Promise<boolean>;
		await act(async () => {
			first = result.current.resumeSession({ sessionId: "session-a", projectId: "project-a" });
			await flush();
			await result.current.resumeSession({ sessionId: "session-b", projectId: "project-b" });
		});
		staleResume.reject(new ChatRequestError(404, JSON.stringify({ message: "Unknown session: session-a" })));
		await act(async () => {
			await expect(first).resolves.toBe(false);
		});

		expect(result.current.sessionMetadata.sessionId).toBe("session-b");
		expect(client.createSession).not.toHaveBeenCalled();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("ignores bootstrap after an explicit selection", async () => {
		let resolveLoad!: (value: ChatSessionResponse) => void;
		const client = {
			listSessions: vi.fn().mockResolvedValue([discoveredSession("old")]),
			loadSession: vi.fn(
				() =>
					new Promise<ChatSessionResponse>((resolve) => {
						resolveLoad = resolve;
					}),
			),
			resumeSession: vi.fn().mockResolvedValue(sessionResponse({ sessionId: "new" })),
		} as unknown as ChatClient;
		const persistSession = vi.fn();
		const { result } = renderHook(
			() => usePiChat(undefined, { client, initialSessionMetadata: {}, persistSession }),
			{
				wrapper: createQueryWrapper(),
			},
		);
		await act(async () => flush());
		await act(async () => {
			await result.current.resumeSession({ sessionId: "new" });
		});
		persistSession.mockClear();
		await act(async () => {
			resolveLoad(sessionResponse({ sessionId: "old" }));
			await flush();
		});
		expect(result.current.sessionMetadata.sessionId).toBe("new");
		expect(persistSession).not.toHaveBeenCalled();
	});

	it("allows bootstrap recovery while it still owns selection", async () => {
		const client = {
			listSessions: vi.fn().mockResolvedValue([discoveredSession("old")]),
			loadSession: vi.fn().mockRejectedValue(new ChatRequestError(403, "Session belongs to another user")),
			createSession: vi.fn().mockResolvedValue(sessionResponse({ sessionId: "replacement" })),
		} as unknown as ChatClient;
		const persistSession = vi.fn();
		const { result } = renderHook(
			() => usePiChat(undefined, { client, initialSessionMetadata: {}, persistSession }),
			{
				wrapper: createQueryWrapper(),
			},
		);
		await act(async () => flush());
		expect(result.current.sessionMetadata.sessionId).toBe("replacement");
		expect(persistSession).toHaveBeenCalledWith({ sessionId: "replacement" });
	});

	it.each([false, true])("ignores superseded recovery completion (reject=%s)", async (reject) => {
		let resolveRecovery!: (value: ChatSessionResponse) => void;
		let rejectRecovery!: (error: Error) => void;
		const client = {
			listSessions: vi.fn().mockResolvedValue([discoveredSession("old")]),
			loadSession: vi.fn().mockRejectedValue(new ChatRequestError(403, "Session belongs to another user")),
			createSession: vi.fn(
				() =>
					new Promise<ChatSessionResponse>((resolve, reject) => {
						resolveRecovery = resolve;
						rejectRecovery = reject;
					}),
			),
			resumeSession: vi.fn().mockResolvedValue(sessionResponse({ sessionId: "new" })),
		} as unknown as ChatClient;
		const persistSession = vi.fn();
		const { result } = renderHook(
			() => usePiChat(undefined, { client, initialSessionMetadata: {}, persistSession }),
			{
				wrapper: createQueryWrapper(),
			},
		);
		await act(async () => flush());
		await act(async () => {
			await result.current.resumeSession({ sessionId: "new" });
		});
		await act(async () => {
			if (reject) rejectRecovery(new Error("failed"));
			else resolveRecovery(sessionResponse({ sessionId: "replacement" }));
			await flush();
		});
		expect(result.current.sessionMetadata.sessionId).toBe("new");
		expect(result.current.error).toBeNull();
	});

	it("refreshes the session list once during bootstrap", async () => {
		const { client } = createHarness("session-a", [], true);

		await act(async () => flush());

		expect(client.listSessions).toHaveBeenCalledTimes(1);
	});

	it("binds queued submissions to their originating session and releases the next post on queue admission", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let primary!: Promise<boolean>;
		await act(async () => {
			primary = result.current.sendMessage({ text: "primary" });
			await flush();
		});
		expect(streams).toHaveLength(1);

		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			await flush();
		});

		let firstQueued!: Promise<boolean>;
		await act(async () => {
			firstQueued = result.current.sendMessage({ text: "first queued" });
			await flush();
		});
		expect(streams).toHaveLength(2);

		let secondQueued!: Promise<boolean>;
		await act(async () => {
			secondQueued = result.current.sendMessage({ text: "second queued" });
			await flush();
		});
		await act(async () => {
			await result.current.resumeSession({ sessionId: "session-b" }, { preserveRunning: true });
		});

		await act(async () => {
			streams[1].onEvent(queueEvent());
			await flush();
		});

		expect(streams).toHaveLength(3);
		expect(streams[2].request).toMatchObject({ message: "second queued", sessionId: "session-a" });

		streams[1].resolve();
		streams[2].resolve();
		streams[0].resolve();
		await act(async () => {
			await Promise.all([primary, firstQueued, secondQueued]);
		});
	});

	it("updates a queued message optimistically and reconciles the server queue", async () => {
		const { client, eventSources, result } = createHarness();
		await act(async () => flush());

		await act(async () => {
			eventSources[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "queue", steering: ["queued"], followUp: [] }),
				}),
			);
			await flush();
		});
		await act(async () => {
			await result.current.editQueuedMessage("steering", 0, "queued", "updated");
		});

		expect(client.mutateQueuedMessage).toHaveBeenCalledWith({
			sessionId: "session-a",
			lane: "steering",
			index: 0,
			expectedText: "queued",
			mutation: { type: "replace", text: "updated", lane: "steering" },
		});
		expect(result.current.queue).toEqual({ steering: ["updated"], followUp: [] });
	});

	it("removes a queued message optimistically and reconciles the server queue", async () => {
		const { client, eventSources, result } = createHarness();
		await act(async () => flush());

		await act(async () => {
			eventSources[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "queue", steering: ["queued"], followUp: [] }),
				}),
			);
			await flush();
		});
		await act(async () => {
			await result.current.deleteQueuedMessage("steering", 0, "queued");
		});

		expect(client.mutateQueuedMessage).toHaveBeenCalledWith({
			sessionId: "session-a",
			lane: "steering",
			index: 0,
			expectedText: "queued",
			mutation: { type: "delete" },
		});
		expect(result.current.queue).toEqual({ steering: [], followUp: [] });
	});

	it("serializes queued-message deletes and re-resolves shifted indices", async () => {
		const { client, eventSources, result } = createHarness();
		await act(async () => flush());

		await act(async () => {
			eventSources[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "queue", steering: ["first", "second"], followUp: [] }),
				}),
			);
			await flush();
		});

		const firstResponse = deferred<{
			status: "applied" | "rejected" | "invalid" | "unsupported";
			queue: { steering: string[]; followUp: string[] };
		}>();
		const secondResponse = deferred<{
			status: "applied" | "rejected" | "invalid" | "unsupported";
			queue: { steering: string[]; followUp: string[] };
		}>();
		vi.mocked(client.mutateQueuedMessage)
			.mockReturnValueOnce(firstResponse.promise)
			.mockReturnValueOnce(secondResponse.promise);

		let firstDeletion!: Promise<boolean>;
		await act(async () => {
			firstDeletion = result.current.deleteQueuedMessage("steering", 0, "first");
			await flush();
		});
		let secondDeletion!: Promise<boolean>;
		await act(async () => {
			secondDeletion = result.current.deleteQueuedMessage("steering", 1, "second");
			await flush();
		});

		expect(client.mutateQueuedMessage).toHaveBeenCalledTimes(1);
		firstResponse.resolve({ status: "applied", queue: { steering: ["second"], followUp: [] } });
		await waitFor(() => expect(client.mutateQueuedMessage).toHaveBeenCalledTimes(2));
		expect(client.mutateQueuedMessage).toHaveBeenNthCalledWith(2, {
			sessionId: "session-a",
			lane: "steering",
			index: 0,
			expectedText: "second",
			mutation: { type: "delete" },
		});

		secondResponse.resolve({ status: "applied", queue: { steering: [], followUp: [] } });
		await act(async () => {
			await Promise.all([firstDeletion, secondDeletion]);
		});
		expect(result.current.queue).toEqual({ steering: [], followUp: [] });
	});

	it("fails closed when a shifted queued delete has duplicate text", async () => {
		const { client, eventSources, result } = createHarness();
		await act(async () => flush());

		await act(async () => {
			eventSources[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "queue", steering: ["first", "same", "same"], followUp: [] }),
				}),
			);
			await flush();
		});

		const firstResponse = deferred<{
			status: "applied" | "rejected" | "invalid" | "unsupported";
			queue: { steering: string[]; followUp: string[] };
		}>();
		vi.mocked(client.mutateQueuedMessage).mockReturnValueOnce(firstResponse.promise);

		let firstDeletion!: Promise<boolean>;
		await act(async () => {
			firstDeletion = result.current.deleteQueuedMessage("steering", 0, "first");
			await flush();
		});
		let duplicateDeletion!: Promise<boolean>;
		await act(async () => {
			duplicateDeletion = result.current.deleteQueuedMessage("steering", 2, "same");
			await flush();
		});

		expect(client.mutateQueuedMessage).toHaveBeenCalledTimes(1);
		firstResponse.resolve({ status: "applied", queue: { steering: ["same", "same"], followUp: [] } });
		await act(async () => {
			await expect(firstDeletion).resolves.toBe(true);
			await expect(duplicateDeletion).resolves.toBe(false);
		});

		expect(client.mutateQueuedMessage).toHaveBeenCalledTimes(1);
		expect(result.current.queue).toEqual({ steering: ["same", "same"], followUp: [] });
	});

	it("ignores a queued-message response after switching sessions", async () => {
		const { client, eventSources, result } = createHarness();
		await act(async () => flush());

		await act(async () => {
			eventSources[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "queue", steering: ["queued"], followUp: [] }),
				}),
			);
			await flush();
		});

		const response = deferred<{
			status: "applied" | "rejected" | "invalid" | "unsupported";
			queue: { steering: string[]; followUp: string[] };
		}>();
		vi.mocked(client.mutateQueuedMessage).mockReturnValueOnce(response.promise);
		let deletion!: Promise<boolean>;
		await act(async () => {
			deletion = result.current.deleteQueuedMessage("steering", 0, "queued");
			await flush();
		});

		await act(async () => {
			await result.current.resumeSession({ sessionId: "session-b" });
		});
		response.resolve({ status: "applied", queue: { steering: ["stale"], followUp: [] } });
		await act(async () => {
			await deletion;
		});

		expect(result.current.sessionMetadata.sessionId).toBe("session-b");
		expect(result.current.queue).toEqual({ steering: [], followUp: [] });
	});

	it("sends the artifact prompt flag once while ordinary chat remains unflagged", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let artifactTurn!: Promise<boolean>;
		await act(async () => {
			artifactTurn = result.current.sendMessage({
				text: "Generate an architecture visualization",
				openUI: true,
				openUIArtifact: true,
			});
			await flush();
		});
		expect(streams[0]?.request).toMatchObject({
			message: "Generate an architecture visualization",
			openUI: true,
			openUIArtifact: true,
		});
		streams[0]!.resolve();
		await act(async () => artifactTurn);

		let ordinaryTurn!: Promise<boolean>;
		await act(async () => {
			ordinaryTurn = result.current.sendMessage({ text: "Explain the architecture" });
			await flush();
		});
		expect(streams[1]?.request.openUI).toBeUndefined();
		expect(streams[1]?.request.openUIArtifact).toBeUndefined();
		streams[1]!.resolve();
		await act(async () => ordinaryTurn);
	});

	it("uses the newest discovered session when the stored selection is unavailable", async () => {
		const discovered: ChatSessionInfo = {
			sessionId: "newest-session",
			projectId: "project-a",
			title: "Newest session",
			createdAt: "2026-08-27T00:00:00.000Z",
			updatedAt: "2026-08-27T01:00:00.000Z",
			status: "idle",
			messageCount: 2,
			firstMessage: "Continue this work",
		};
		const { client, result } = createHarness("missing-session", [discovered]);

		await waitFor(() =>
			expect(client.loadSession).toHaveBeenCalledWith({
				sessionId: discovered.sessionId,
				projectId: discovered.projectId,
			}),
		);

		expect(result.current.sessionMetadata).toEqual({
			sessionId: discovered.sessionId,
			projectId: discovered.projectId,
		});
	});

	it("settles an admission when its stream starts after the session is hidden", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let primary!: Promise<boolean>;
		await act(async () => {
			primary = result.current.sendMessage({ text: "primary" });
			await flush();
		});

		let queued!: Promise<boolean>;
		await act(async () => {
			queued = result.current.sendMessage({ text: "queued while waiting" });
			await flush();
		});
		expect(streams).toHaveLength(1);

		await act(async () => {
			await result.current.resumeSession({ sessionId: "session-b" }, { preserveRunning: true });
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			await flush();
		});

		expect(streams).toHaveLength(2);
		expect(streams[1].request).toMatchObject({ message: "queued while waiting", sessionId: "session-a" });

		streams[1].resolve();
		streams[0].resolve();
		await act(async () => {
			await Promise.all([primary, queued]);
		});
	});

	it("removes a failed optimistic turn so a retry starts cleanly", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let failed!: Promise<boolean>;
		await act(async () => {
			failed = result.current.sendMessage({ text: "will fail" });
			await flush();
		});
		expect(result.current.messages.some((message) => message.role === "user")).toBe(true);

		streams[0].reject(new Error("transport failed"));
		await act(async () => {
			expect(await failed).toBe(false);
		});
		expect(result.current.messages.some((message) => message.role === "user")).toBe(false);

		let retry!: Promise<boolean>;
		await act(async () => {
			retry = result.current.sendMessage({ text: "retry" });
			await flush();
		});
		expect(streams).toHaveLength(2);
		expect(result.current.messages.some((message) => message.role === "user")).toBe(true);

		streams[1].resolve();
		await act(async () => {
			await retry;
		});
	});

	it("keeps the user prompt and streamed text when a stream contract fails", async () => {
		const { client, result, streams } = createHarness();
		await act(async () => flush());
		vi.mocked(client.loadSession).mockResolvedValueOnce(completedSessionResponse("session-a", "keep this prompt"));
		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "keep this prompt" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-assistant", text: "partial reply" });
			streams[0].reject(new ChatStreamContractError());
			expect(await turn).toBe(true);
		});
		expect(JSON.stringify(result.current.messages)).toContain("keep this prompt");
		expect(JSON.stringify(result.current.messages)).toContain("completed answer");
		expect(result.current.status).toBe("ready");
		expect(result.current.error).toBeNull();
		expect(streams).toHaveLength(1);
	});

	it("keeps the streamed transcript while the runtime is active, then hydrates on completion", async () => {
		const { client, result, streams } = createHarness();
		await act(async () => flush());
		vi.mocked(client.listSessions)
			.mockResolvedValueOnce([{ ...discoveredSession("session-a"), status: "running" }])
			.mockResolvedValueOnce([discoveredSession("session-a")]);
		vi.mocked(client.loadSession).mockResolvedValueOnce(sessionResponse({ sessionId: "session-a" }));
		vi.mocked(client.loadSession).mockResolvedValueOnce(completedSessionResponse("session-a", "keep this prompt"));

		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "keep this prompt" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-assistant", text: "partial reply" });
			streams[0].reject(new ChatStreamContractError());
			await flush();
		});
		expect(result.current.status).toBe("streaming");
		expect(result.current.activityLabel).toBe("Reconnecting…");
		expect(JSON.stringify(result.current.messages)).toContain("partial reply");

		await vi.waitFor(() => expect(client.listSessions).toHaveBeenCalledTimes(3), { timeout: 3_500 });
		await act(async () => flush());
		await expect(turn).resolves.toBe(true);
		expect(JSON.stringify(result.current.messages)).toContain("completed answer");
		expect(result.current.status).toBe("ready");
	});

	it("replays live tool and text events from the last applied POST cursor", async () => {
		const { client, result, streams, eventSources } = createHarness();
		await act(async () => flush());
		let runtimeStatus: "idle" | "running" = "running";
		vi.mocked(client.listSessions).mockImplementation(async () => [
			{ ...discoveredSession("session-a"), status: runtimeStatus },
		]);
		vi.mocked(client.loadSession).mockImplementation(async () =>
			runtimeStatus === "running"
				? sessionResponse({ sessionId: "session-a" })
				: completedSessionResponse("session-a", "single prompt"),
		);
		const generation = "stream-generation";
		await act(async () => {
			eventSources[0]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ type: "connected", sessionId: "session-a", streamGeneration: generation }),
				}),
			);
		});
		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "single prompt" });
			await flush();
		});
		await act(async () => {
			streams[0]!.onEvent(startEvent("session-a"));
			streams[0]!.onEvent({
				type: "delta",
				messageId: "session-a-assistant",
				text: "partial response",
				eventCursor: { generation, sequence: 1 },
			});
			streams[0]!.onEvent({
				type: "queue",
				steering: ["keep queued item"],
				followUp: [],
				eventCursor: { generation, sequence: 2 },
			});
			streams[0]!.reject(new ChatStreamContractError());
			await flush();
		});
		expect(eventSources).toHaveLength(2);
		expect(eventSources[1]?.url).toContain("streamGeneration=stream-generation");
		expect(eventSources[1]?.url).toContain("lastEventId=2");

		const replay = (sequence: number, frame: ChatStreamEvent) =>
			eventSources[1]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({ ...frame, eventCursor: { generation, sequence } }),
					lastEventId: String(sequence),
				}),
			);
		await act(async () => {
			replay(1, { type: "delta", messageId: "session-a-assistant", text: "partial response" });
			replay(2, { type: "queue", steering: ["keep queued item"], followUp: [] });
			eventSources[1]?.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "reasoning_text",
						phase: "delta",
						text: "bad reasoning frame",
						eventCursor: { generation, sequence: 3 },
					}),
					lastEventId: "3",
				}),
			);
			replay(4, {
				type: "tool",
				messageId: "session-a-assistant",
				part: { type: "tool-Shell", toolCallId: "tool-1", state: "input-streaming", input: { command: "ls" } },
			});
			replay(5, { type: "delta", messageId: "session-a-assistant", text: " plus replayed text" });
		});
		expect(JSON.stringify(result.current.messages)).toContain("partial response plus replayed text");
		expect(JSON.stringify(result.current.messages)).toContain("tool-1");
		expect(result.current.queue.steering).toEqual(["keep queued item"]);
		expect(result.current.status).toBe("streaming");
		expect(client.streamMessage).toHaveBeenCalledOnce();

		runtimeStatus = "idle";
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 2_100));
			await flush();
		});
		await expect(turn).resolves.toBe(true);
		expect(JSON.stringify(result.current.messages)).toContain("completed answer");
		expect(result.current.status).toBe("ready");
		expect(client.streamMessage).toHaveBeenCalledOnce();
	});

	it("keeps replay alive when the user steers during recovery", async () => {
		const { client, result, streams, eventSources } = createHarness();
		await act(async () => flush());
		// Recovery keeps the turn running so the loop stays in flight while the
		// steered message is queued.
		vi.mocked(client.listSessions).mockImplementation(async () => [
			{ ...discoveredSession("session-a"), status: "running" as const },
		]);
		vi.mocked(client.loadSession).mockImplementation(async () => sessionResponse({ sessionId: "session-a" }));
		const generation = "recovery-generation";

		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "keep this prompt" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({
				type: "delta",
				messageId: "session-a-assistant",
				text: "partial reply",
				eventCursor: { generation, sequence: 1 },
			});
			streams[0].reject(new ChatStreamContractError());
			await flush();
		});
		expect(result.current.status).toBe("streaming");

		// Steering must not tear down the recovery's replay handoff. The queued
		// message resolves independently; recovery keeps running behind it.
		let steer!: Promise<boolean>;
		await act(async () => {
			steer = result.current.sendMessage({ text: "steer while recovering" });
			await flush();
		});
		await act(async () => {
			streams[1].onEvent({
				type: "queue",
				steering: ["steer while recovering"],
				followUp: [],
				eventCursor: { generation, sequence: 1 },
			});
			await flush();
		});
		streams[1].resolve();
		await act(async () => {
			await expect(steer).resolves.toBe(true);
		});

		// The replayed frame must reach the transcript. Before the fix,
		// `cancelStreamRecovery()` had cleared `active`/`applyEvent`, so this
		// branch was skipped and the frame was dropped by the streaming guard.
		const liveReplay = eventSources.at(-1)!;
		await act(async () => {
			liveReplay.onmessage?.(
				new MessageEvent("message", {
					data: JSON.stringify({
						type: "delta",
						messageId: "session-a-assistant",
						text: " and replayed after steering",
						eventCursor: { generation, sequence: 2 },
					}),
					lastEventId: "2",
				}),
			);
			await flush();
		});
		expect(JSON.stringify(result.current.messages)).toContain("partial reply and replayed after steering");

		// stop() must reach the still-running recovery through its own controller.
		await act(async () => result.current.stop());
		await act(async () => {
			await expect(turn).resolves.toBe(false);
		});
		expect(result.current.status).toBe("ready");
	});

	it("stops recovery when the user stops the active runtime", async () => {
		const { client, result, streams } = createHarness();
		await act(async () => flush());
		vi.mocked(client.listSessions).mockResolvedValueOnce([{ ...discoveredSession("session-a"), status: "running" }]);
		vi.mocked(client.loadSession).mockResolvedValueOnce(sessionResponse({ sessionId: "session-a" }));

		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "keep this prompt" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-assistant", text: "partial reply" });
			streams[0].reject(new ChatStreamContractError());
			await flush();
		});
		await act(async () => result.current.stop());
		await expect(turn).resolves.toBe(false);
		expect(client.abortSession).toHaveBeenCalledTimes(1);
		expect(result.current.status).toBe("ready");
		expect(JSON.stringify(result.current.messages)).toContain("keep this prompt");
	});

	it("keeps the visible content and shows reload guidance after three refresh failures", async () => {
		const { client, result, streams } = createHarness();
		await act(async () => flush());
		vi.useFakeTimers();
		vi.mocked(client.loadSession).mockRejectedValue(new Error("session refresh unavailable"));

		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "keep this prompt" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-assistant", text: "partial reply" });
			streams[0].reject(new ChatStreamContractError());
			await flush();
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(4_000);
			await flush();
		});

		await expect(turn).resolves.toBe(false);
		expect(result.current.status).toBe("error");
		expect(result.current.error).toBeInstanceOf(ChatStreamContractError);
		expect(JSON.stringify(result.current.messages)).toContain("keep this prompt");
		expect(JSON.stringify(result.current.messages)).toContain("partial reply");
	});

	it("settles an idle session command without leaving its optimistic user message", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let command!: Promise<boolean>;
		await act(async () => {
			command = result.current.sendMessage({ text: "/goal status" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent(sessionCommandDoneEvent("session-a"));
			await flush();
		});

		const userMessage = result.current.messages.find((message) => message.role === "user");
		expect(userMessage).toBeDefined();
		expect(userMessage).not.toHaveProperty("optimistic");

		streams[0].resolve();
		await act(async () => {
			await command;
		});
	});

	it("keeps the primary answer visible when a runtime reset arrives before completion", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "primary" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-assistant", text: "partial" });
			streams[0].onEvent(sessionResetDoneEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-resumed-assistant", text: " answer" });
			streams[0].onEvent({
				type: "done",
				runId: "session-a-resumed-run",
				sessionId: "session-a",
				message: toChatMessage("session-a-resumed-assistant", "assistant", [
					{ type: "text", text: "partial answer" },
				]),
			});
			await flush();
		});

		streams[0].resolve();
		await act(async () => {
			await turn;
		});

		expect(result.current.status).toBe("ready");
		expect(result.current.messages).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ role: "assistant", parts: [{ type: "text", text: "partial answer" }] }),
			]),
		);
	});

	it("rehydrates the persisted answer when the turn stream ends without a terminal frame", async () => {
		const { client, loadSession, result, streams } = createHarness();
		await act(async () => flush());

		loadSession.mockResolvedValue(completedSessionResponse("session-a"));
		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "primary" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-assistant", text: "partial" });
			await flush();
		});

		streams[0].resolve();
		await act(async () => {
			await turn;
		});

		expect(loadSession).toHaveBeenLastCalledWith({ sessionId: "session-a" });
		expect(client.listSessions).toHaveBeenCalled();
		expect(result.current.status).toBe("ready");
		expect(result.current.messages).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: "persisted-assistant", parts: [{ type: "text", text: "completed answer" }] }),
			]),
		);
	});

	it("rehydrates canonical tool payloads after a terminal frame replaces the live bubble", async () => {
		const { client, loadSession, result, streams } = createHarness();
		await act(async () => flush());

		loadSession.mockResolvedValue({
			session: { sessionId: "session-a" },
			messages: [
				toChatMessage("persisted-user", "user", [{ type: "text", text: "primary" }]),
				toChatMessage("persisted-assistant", "assistant", [
					{ type: "text", text: "completed answer" },
					{
						type: "tool-IPython",
						toolCallId: "persisted-tool",
						state: "output-available",
						output: { stdout: "persisted output" },
					},
				]),
			],
			planPresentations: [],
			presentation,
		});

		let turn!: Promise<boolean>;
		await act(async () => {
			turn = result.current.sendMessage({ text: "primary" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({ type: "delta", messageId: "session-a-assistant", text: "partial" });
			streams[0].onEvent({
				type: "done",
				runId: "session-a-run",
				sessionId: "session-a",
				message: toChatMessage("session-a-assistant", "assistant", [{ type: "text", text: "completed answer" }]),
			});
			await flush();
		});

		streams[0].resolve();
		await act(async () => {
			await turn;
		});

		expect(client.loadSession).toHaveBeenLastCalledWith({ sessionId: "session-a" });
		expect(result.current.status).toBe("ready");
		expect(result.current.messages).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					id: "persisted-assistant",
					parts: expect.arrayContaining([
						{ type: "text", text: "completed answer" },
						expect.objectContaining({ type: "tool-IPython", output: { stdout: "persisted output" } }),
					]),
				}),
			]),
		);
	});

	it("does not append a hidden session-command result to the newly visible session", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let primary!: Promise<boolean>;
		await act(async () => {
			primary = result.current.sendMessage({ text: "primary" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			await flush();
		});

		let command!: Promise<boolean>;
		await act(async () => {
			command = result.current.sendMessage({ text: "/goal status" });
			await flush();
		});
		expect(streams).toHaveLength(2);

		await act(async () => {
			await result.current.resumeSession({ sessionId: "session-b" }, { preserveRunning: true });
			streams[1].onEvent(sessionCommandDoneEvent("session-a"));
			await flush();
		});

		expect(result.current.messages.some((message) => message.id === "session-a-command-result")).toBe(false);

		streams[1].resolve();
		streams[0].resolve();
		await act(async () => {
			await Promise.all([primary, command]);
		});
	});

	it("releases later queued sends when a session command is admitted", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let primary!: Promise<boolean>;
		await act(async () => {
			primary = result.current.sendMessage({ text: "primary" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			await flush();
		});

		let command!: Promise<boolean>;
		await act(async () => {
			command = result.current.sendMessage({ text: "/goal status" });
			await flush();
		});
		expect(streams).toHaveLength(2);

		await act(async () => {
			streams[1].onEvent(startEvent("session-a", "session-command"));
			await flush();
		});

		let next!: Promise<boolean>;
		await act(async () => {
			next = result.current.sendMessage({ text: "after command" });
			await flush();
		});
		expect(streams).toHaveLength(3);
		expect(streams[2].request).toMatchObject({ message: "after command", sessionId: "session-a" });

		streams[1].resolve();
		streams[2].resolve();
		streams[0].resolve();
		await act(async () => {
			await Promise.all([primary, command, next]);
		});
	});

	it("resets admission synchronously when stopping so the next send is not blocked", async () => {
		const { client, result, streams } = createHarness();
		await act(async () => flush());

		let stopped!: Promise<boolean>;
		await act(async () => {
			stopped = result.current.sendMessage({ text: "stopped" });
			await flush();
		});

		await act(async () => {
			result.current.stop();
			await flush();
		});
		expect(client.abortSession).toHaveBeenCalledWith({ sessionId: "session-a" });

		let next!: Promise<boolean>;
		await act(async () => {
			next = result.current.sendMessage({ text: "next" });
			await flush();
		});
		expect(streams).toHaveLength(2);

		streams[1].resolve();
		await act(async () => {
			await Promise.all([stopped, next]);
		});
	});

	it("preserves a canonicalized user message when stopping an active stream", async () => {
		const { result, streams } = createHarness();
		await act(async () => flush());

		let primary!: Promise<boolean>;
		await act(async () => {
			primary = result.current.sendMessage({ text: "accepted prompt" });
			await flush();
		});
		await act(async () => {
			streams[0].onEvent(startEvent("session-a"));
			streams[0].onEvent({
				type: "message",
				message: toChatMessage("server-user", "user", [{ type: "text", text: "accepted prompt" }]),
			});
			await flush();
		});

		await act(async () => {
			result.current.stop();
			await flush();
		});

		expect(result.current.messages).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ role: "user", parts: [{ type: "text", text: "accepted prompt" }] }),
			]),
		);

		await act(async () => {
			await primary;
		});
	});
});
