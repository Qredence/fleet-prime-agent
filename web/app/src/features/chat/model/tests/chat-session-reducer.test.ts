import type { ChatStreamEvent } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage } from "@prime-agent/web-protocol/chat-types";
import { describe, expect, it } from "vitest";
import { toChatMessage } from "@/features/chat/lib/chat-helpers";
import type { ChatStreamEventDeps } from "@/features/chat/lib/chat-stream-deps";
import { EMPTY_QUEUE_STATE, EMPTY_SESSION_PRESENTATION } from "@/features/chat/lib/chat-stream-state";
import {
	chatSessionReducer,
	createChatSessionReducer,
	initialChatState,
	type ChatState,
} from "@/features/chat/model/chat-session-reducer";

/** Deterministic id/time double so reducer tests need no fake timers. */
function testDeps(): ChatStreamEventDeps & { ids: string[]; times: number[] } {
	const ids: string[] = [];
	const times: number[] = [];
	return {
		ids,
		times,
		createId: () => {
			const id = `generated-${ids.length + 1}`;
			ids.push(id);
			return id;
		},
		now: () => {
			const time = 1_700_000_000_000 + times.length;
			times.push(time);
			return time;
		},
	};
}

function start(id: string, runId = "run-1"): ChatStreamEvent {
	return {
		type: "start",
		id,
		runId,
		sessionId: "session-1",
		adapterCapabilities: {
			protocolVersion: 1,
			schemaRevision: 1,
			features: ["reasoning-summary-v1"],
		},
	};
}

function delta(id: string, text: string): ChatStreamEvent {
	return { type: "delta", text, messageId: id };
}

function done(id: string, text: string, runId = "run-1"): ChatStreamEvent {
	const message: ChatMessage = toChatMessage(id, "assistant", [{ type: "text", text }]);
	return {
		type: "done",
		runId,
		message,
		sessionId: "session-1",
	};
}

function sessionSnapshot(messages: Array<ChatMessage>, sessionId = "session-2"): ChatStreamEvent {
	return {
		type: "session_snapshot",
		session: { sessionId, projectId: "project-1" },
		messages,
		presentation: EMPTY_SESSION_PRESENTATION,
		status: "ready",
	};
}

function planEvent(message?: string): ChatStreamEvent {
	return {
		type: "plan",
		mode: "plan",
		executing: true,
		completed: 1,
		total: 3,
		...(message ? { message } : {}),
		state: {
			mode: "plan",
			executing: true,
			pendingDecision: false,
			completed: 1,
			total: 3,
			todos: [],
		},
	};
}

function questionTool(toolCallId: string): ChatStreamEvent {
	return {
		type: "tool",
		part: { type: "tool-Question", toolCallId, state: "input-complete", input: {} },
	};
}

function streamThrough(state: ChatState, events: ReadonlyArray<ChatStreamEvent>, deps = testDeps()): ChatState {
	return events.reduce((next, event) => chatSessionReducer(next, { type: "stream/event", event }, deps), state);
}

function bubbleText(message: ChatMessage): string | undefined {
	const part = message.parts.find((candidate) => candidate.type === "text");
	return part?.type === "text" ? part.text : undefined;
}

describe("initialChatState", () => {
	it("starts ready, empty, and bound to the given session", () => {
		const state = initialChatState({ sessionId: " session-1 ", projectId: "project-1" });
		expect(state.status).toBe("ready");
		expect(state.error).toBeNull();
		expect(state.assistantId).toBeNull();
		expect(state.stream.messages).toEqual([]);
		expect(state.stream.queue).toEqual(EMPTY_QUEUE_STATE);
		// Metadata is normalized so `{}` is a real clear, not a keep-if-empty merge.
		expect(state.stream.sessionMetadata).toEqual({ sessionId: "session-1", projectId: "project-1" });
	});

	it("drops blank session fields", () => {
		const state = initialChatState({ sessionId: "  ", projectId: undefined });
		expect(state.stream.sessionMetadata).toEqual({});
	});
});

describe("stream/event", () => {
	it("opens an assistant bubble on start and appends deltas to it", () => {
		const state = streamThrough(initialChatState({ sessionId: "session-1" }), [
			start("assistant-1"),
			delta("assistant-1", "Hello "),
			delta("assistant-1", "world"),
		]);
		expect(state.assistantId).toBe("assistant-1");
		expect(state.stream.messages).toHaveLength(1);
		const bubble = state.stream.messages[0]!;
		expect(bubble.role).toBe("assistant");
		expect(bubbleText(bubble)).toBe("Hello world");
	});

	it("carries the plan label from plan events", () => {
		const state = streamThrough(initialChatState({ sessionId: "session-1" }), [planEvent("Writing plan")]);
		expect(state.stream.planLabel).toBe("Writing plan");
	});

	it("clears the assistant id and activity label on terminal done", () => {
		const streaming = streamThrough(initialChatState({ sessionId: "session-1" }), [
			start("assistant-1"),
			delta("assistant-1", "partial"),
			{ type: "queue", steering: ["queued"], followUp: [] },
			{ type: "state", state: { name: "message_start" } },
		]);
		expect(streaming.assistantId).toBe("assistant-1");
		expect(streaming.stream.queue.steering).toEqual(["queued"]);
		expect(streaming.stream.activityLabel).toBe("Thinking");

		const settled = streamThrough(streaming, [done("assistant-1", "final answer")]);
		expect(settled.assistantId).toBeNull();
		expect(settled.stream.activityLabel).toBeUndefined();
		expect(settled.stream.queue).toEqual(EMPTY_QUEUE_STATE);
		expect(bubbleText(settled.stream.messages[0]!)).toBe("final answer");
	});

	it("replaces the transcript and clears the assistant id on a session snapshot", () => {
		const streaming = streamThrough(initialChatState({ sessionId: "session-1" }), [
			start("assistant-1"),
			delta("assistant-1", "stale text"),
		]);
		const snapshotted = streamThrough(streaming, [
			sessionSnapshot([toChatMessage("m-1", "user", [{ type: "text", text: "hi" }])]),
		]);
		expect(snapshotted.assistantId).toBeNull();
		expect(snapshotted.stream.messages).toHaveLength(1);
		expect(snapshotted.stream.messages[0]?.id).toBe("m-1");
		expect(snapshotted.stream.sessionMetadata.sessionId).toBe("session-2");
	});

	it("uses injected id and time sources for an untargeted question tool", () => {
		const deps = testDeps();
		const state = streamThrough(initialChatState({ sessionId: "session-1" }), [questionTool("q-1")], deps);
		expect(deps.ids).toEqual(["generated-1"]);
		expect(deps.times).toHaveLength(1);
		const question = state.stream.messages[0]!;
		expect(question.id).toBe("generated-1");
		expect(question.createdAt).toBe(1_700_000_000_000);
	});

	it("never touches status or error", () => {
		let state = initialChatState({ sessionId: "session-1" });
		state = chatSessionReducer(state, { type: "error", error: new Error("boom") });
		state = chatSessionReducer(state, { type: "status", status: "error" });
		const next = streamThrough(state, [start("assistant-1"), delta("assistant-1", "text")]);
		expect(next.status).toBe("error");
		expect(next.error).toBeInstanceOf(Error);
	});
});

describe("session/reset", () => {
	it("clears the conversation and returns the store to ready", () => {
		let state = streamThrough(initialChatState({ sessionId: "session-1" }), [
			start("assistant-1"),
			delta("assistant-1", "text"),
			{ type: "queue", steering: ["queued"], followUp: ["next"] },
			planEvent("Plan"),
		]);
		state = chatSessionReducer(state, { type: "error", error: new Error("boom") });
		state = chatSessionReducer(state, { type: "status", status: "error" });

		const reset = chatSessionReducer(state, { type: "session/reset", metadata: { projectId: "project-2" } });
		expect(reset.assistantId).toBeNull();
		expect(reset.status).toBe("ready");
		expect(reset.error).toBeNull();
		expect(reset.stream.messages).toEqual([]);
		expect(reset.stream.queue).toEqual(EMPTY_QUEUE_STATE);
		expect(reset.stream.presentation).toBe(EMPTY_SESSION_PRESENTATION);
		expect(reset.stream.activityLabel).toBeUndefined();
		expect(reset.stream.planLabel).toBeUndefined();
		expect(reset.stream.sessionMetadata).toEqual({ projectId: "project-2" });
	});

	it("preserves adapter capabilities across a reset", () => {
		const state = streamThrough(initialChatState({ sessionId: "session-1" }), [start("assistant-1")]);
		const capabilities = state.stream.adapterCapabilities;
		const reset = chatSessionReducer(state, { type: "session/reset", metadata: {} });
		expect(reset.stream.adapterCapabilities).toBe(capabilities);
	});
});

describe("session/hydrated", () => {
	it("replaces the whole snapshot but keeps the in-flight assistant bubble", () => {
		const streaming = streamThrough(initialChatState({ sessionId: "session-1" }), [
			start("assistant-1"),
			delta("assistant-1", "streamed so far"),
		]);
		const hydrated = chatSessionReducer(streaming, {
			type: "session/hydrated",
			snapshot: {
				messages: [toChatMessage("m-1", "user", [{ type: "text", text: "hi" }])],
				presentation: EMPTY_SESSION_PRESENTATION,
				queue: EMPTY_QUEUE_STATE,
				sessionMetadata: { sessionId: "session-1", projectId: "project-1" },
			},
		});
		// A resync that lands mid-turn must keep applying deltas to the bubble
		// the stream already opened.
		expect(hydrated.assistantId).toBe("assistant-1");
		expect(hydrated.stream.messages).toHaveLength(1);
		expect(hydrated.stream.messages[0]?.id).toBe("m-1");
	});
});

describe("session/metadata", () => {
	it("replaces the metadata when the selection changes", () => {
		const state = initialChatState({ sessionId: "session-1" });
		const next = chatSessionReducer(state, {
			type: "session/metadata",
			metadata: { sessionId: "session-2", projectId: "project-1" },
		});
		expect(next).not.toBe(state);
		expect(next.stream.sessionMetadata).toEqual({ sessionId: "session-2", projectId: "project-1" });
	});

	it("returns the same reference when the normalized selection is unchanged", () => {
		const state = initialChatState({ sessionId: "session-1", projectId: "project-1" });
		const next = chatSessionReducer(state, {
			type: "session/metadata",
			metadata: { sessionId: " session-1 ", projectId: "project-1" },
		});
		// Resume and bootstrap dispatch this on every completion; an unchanged
		// selection must not produce a new render or invalidate queue mutations.
		expect(next).toBe(state);
	});
});

describe("messages/set", () => {
	it("accepts a whole list", () => {
		const messages = [toChatMessage("m-1", "user", [{ type: "text", text: "hi" }])];
		const next = chatSessionReducer(initialChatState({}), { type: "messages/set", messages });
		expect(next.stream.messages).toBe(messages);
	});

	it("accepts an updater over the current list", () => {
		const state = chatSessionReducer(initialChatState({}), {
			type: "messages/set",
			messages: [toChatMessage("m-1", "user", [{ type: "text", text: "hi" }])],
		});
		const next = chatSessionReducer(state, {
			type: "messages/set",
			messages: (current) => [...current, toChatMessage("m-2", "assistant", [{ type: "text", text: "hello" }])],
		});
		expect(next.stream.messages).toHaveLength(2);
		expect(next.stream.messages[1]?.id).toBe("m-2");
	});
});

describe("snapshot/merge", () => {
	it("patches only the provided fields", () => {
		const state = streamThrough(initialChatState({ sessionId: "session-1" }), [
			start("assistant-1"),
			delta("assistant-1", "text"),
		]);
		const messages = state.stream.messages;
		const next = chatSessionReducer(state, {
			type: "snapshot/merge",
			patch: { queue: { steering: ["one"], followUp: [] }, activityLabel: "Working" },
		});
		expect(next.stream.queue).toEqual({ steering: ["one"], followUp: [] });
		expect(next.stream.activityLabel).toBe("Working");
		expect(next.stream.messages).toBe(messages);
	});
});

describe("status and error", () => {
	it("set their fields without touching the transcript", () => {
		const state = initialChatState({ sessionId: "session-1" });
		const error = new Error("stream failed");
		const errored = chatSessionReducer(state, { type: "error", error });
		const streaming = chatSessionReducer(errored, { type: "status", status: "streaming" });
		expect(streaming.error).toBe(error);
		expect(streaming.status).toBe("streaming");
		expect(streaming.stream).toBe(state.stream);
	});
});

describe("purity", () => {
	it("does not mutate the previous state", () => {
		const deps = testDeps();
		const state = initialChatState({ sessionId: "session-1" });
		const frozen: ChatState = {
			...state,
			stream: Object.freeze({
				...state.stream,
				// Object.freeze's readonly array type is immaterial here: the
				// runtime guarantee is what the test asserts.
				messages: Object.freeze([...state.stream.messages]) as Array<ChatMessage>,
			}),
		};
		const next = streamThrough(
			frozen,
			[start("assistant-1"), delta("assistant-1", "text"), done("assistant-1", "done text")],
			deps,
		);
		expect(frozen.stream.messages).toEqual([]);
		expect(frozen.assistantId).toBeNull();
		expect(next.stream.messages).toHaveLength(1);
		expect(bubbleText(next.stream.messages[0]!)).toBe("done text");
		expect(next.assistantId).toBeNull();
	});

	it("produces the same output for the same injected deps", () => {
		const events: ReadonlyArray<ChatStreamEvent> = [start("assistant-1"), questionTool("q-1")];
		const first = streamThrough(initialChatState({ sessionId: "session-1" }), events, testDeps());
		const second = streamThrough(initialChatState({ sessionId: "session-1" }), events, testDeps());
		expect(first).toEqual(second);
	});
});

describe("createChatSessionReducer", () => {
	it("binds the deps into a two-argument reducer", () => {
		const deps = testDeps();
		const reducer = createChatSessionReducer(deps);
		const state = reducer(initialChatState({ sessionId: "session-1" }), {
			type: "stream/event",
			event: questionTool("q-1"),
		});
		expect(deps.ids).toEqual(["generated-1"]);

		const direct = chatSessionReducer(
			initialChatState({ sessionId: "session-1" }),
			{ type: "stream/event", event: questionTool("q-1") },
			testDeps(),
		);
		expect(state).toEqual(direct);
	});
});
