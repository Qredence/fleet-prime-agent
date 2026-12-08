import type { ChatStreamEvent } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage } from "@prime-agent/web-protocol/chat-types";
import { describe, expect, it } from "vitest";
import { toChatMessage } from "@/features/chat/lib/chat-helpers";
import {
	applyChatStreamEvent,
	type ChatStreamSnapshot,
	type ChatStreamTransition,
	EMPTY_QUEUE_STATE,
	normalizeSessionMetadata,
} from "@/features/chat/lib/chat-stream-state";

function baseTransition(): ChatStreamTransition {
	const snapshot: ChatStreamSnapshot = {
		messages: [],
		queue: EMPTY_QUEUE_STATE,
		sessionMetadata: {},
	};
	return { assistantId: null, snapshot };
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

function assistantMessages(transition: ChatStreamTransition): Array<ChatMessage> {
	return transition.snapshot.messages.filter((m) => m.role === "assistant");
}

function foldStreamEvents(
	transition: ChatStreamTransition,
	events: ReadonlyArray<ChatStreamEvent>,
): ChatStreamTransition {
	return events.reduce((next, event) => applyChatStreamEvent(next, event), transition);
}

function reasoningTextEvent(
	messageId: string,
	phase: "start" | "delta" | "end",
	contentIndex: number,
	text: string,
	durationMs?: number,
): ChatStreamEvent {
	if (durationMs === undefined) {
		return { type: "reasoning_text", phase, contentIndex, text, messageId };
	}
	return { type: "reasoning_text", phase, contentIndex, text, messageId, durationMs };
}

function completeReasoningEpisode(
	messageId: string,
	contentIndex: number,
	text: string,
	durationMs: number,
	deltas: string[] = [text],
): ChatStreamEvent[] {
	return [
		reasoningTextEvent(messageId, "start", contentIndex, ""),
		...deltas.map((deltaText) => reasoningTextEvent(messageId, "delta", contentIndex, deltaText)),
		reasoningTextEvent(messageId, "end", contentIndex, text, durationMs),
	];
}

describe("applyChatStreamEvent", () => {
	it("streams multiple typed reasoning parts and retains them when the terminal message omits them", () => {
		const id = "run-reasoning-a0";
		let t = foldStreamEvents(baseTransition(), [
			start(id),
			...completeReasoningEpisode(id, 0, "First thought", 1200, ["First ", "thought"]),
			...completeReasoningEpisode(id, 2, "Second", 400),
			reasoningTextEvent(id, "start", 3, ""),
			reasoningTextEvent(id, "delta", 3, "Third"),
		]);
		expect(assistantMessages(t)[0].parts.filter((part) => part.type === "reasoning")).toMatchObject([
			{ contentIndex: 0, text: "First thought", state: "complete" },
			{ contentIndex: 2, text: "Second", state: "complete" },
			{ contentIndex: 3, text: "Third", state: "streaming" },
		]);
		t = applyChatStreamEvent(t, done(id, "Answer"));
		expect(assistantMessages(t)[0].parts.filter((part) => part.type === "reasoning")).toHaveLength(3);
		expect(assistantMessages(t)[0].parts.find((part) => part.type === "text")).toMatchObject({ text: "Answer" });
	});
	it("starting a completed content index opens a new reasoning episode", () => {
		const id = "run-reasoning-restart";
		const t = foldStreamEvents(baseTransition(), [
			start(id),
			...completeReasoningEpisode(id, 0, "First thought", 1200),
			reasoningTextEvent(id, "start", 0, ""),
			reasoningTextEvent(id, "delta", 0, "Second thought"),
		]);
		expect(assistantMessages(t)[0].parts.filter((part) => part.type === "reasoning")).toMatchObject([
			{ contentIndex: 0, text: "First thought", state: "complete" },
			{ contentIndex: 0, text: "Second thought", state: "streaming" },
		]);
	});

	it("keeps tool calls between reasoning episodes when done omits reasoning", () => {
		const id = "run-reasoning-tool-split";
		let t = foldStreamEvents(baseTransition(), [
			start(id),
			...completeReasoningEpisode(id, 0, "Before the shell", 800),
			{
				type: "tool",
				messageId: id,
				part: {
					type: "tool-Bash",
					toolCallId: "bash-1",
					state: "output-available",
					input: { command: "python" },
				},
			},
			...completeReasoningEpisode(id, 1, "After the shell", 600),
		]);
		expect(assistantMessages(t)[0].parts.map((part) => part.type)).toEqual([
			"reasoning",
			"tool-Bash",
			"reasoning",
			"text",
		]);
		t = applyChatStreamEvent(t, done(id, "Answer"));
		expect(assistantMessages(t)[0].parts.map((part) => (part.type === "reasoning" ? part.text : part.type))).toEqual([
			"Before the shell",
			"tool-Bash",
			"After the shell",
			"text",
		]);
	});

	it("keeps terminal text and tool interleaving when done omits streamed reasoning", () => {
		const id = "run-terminal-interleaving";
		let t = foldStreamEvents(baseTransition(), [
			start(id),
			...completeReasoningEpisode(id, 0, "Before the first tool", 800),
			{
				type: "tool",
				messageId: id,
				part: {
					type: "tool-Bash",
					toolCallId: "bash-1",
					state: "output-available",
					input: { command: "first" },
				},
			},
			...completeReasoningEpisode(id, 1, "Between the tools", 600),
			{
				type: "tool",
				messageId: id,
				part: {
					type: "tool-Bash",
					toolCallId: "bash-2",
					state: "output-available",
					input: { command: "second" },
				},
			},
		]);

		t = applyChatStreamEvent(t, {
			type: "done",
			runId: "run-1",
			sessionId: "session-1",
			message: toChatMessage(id, "assistant", [
				{ type: "text", text: "Intro" },
				{
					type: "tool-Bash",
					toolCallId: "bash-1",
					state: "output-available",
					input: { command: "first" },
					output: "first output",
				},
				{ type: "text", text: "Between terminal tools" },
				{
					type: "tool-Bash",
					toolCallId: "bash-2",
					state: "output-available",
					input: { command: "second" },
					output: "second output",
				},
				{ type: "text", text: "Answer" },
			]),
		});

		const parts = assistantMessages(t)[0]!.parts;
		const summarizePart = (part: (typeof parts)[number]) => {
			if (part.type === "reasoning") return `reasoning:${part.text}`;
			if (part.type === "text") return part.text;
			if ("toolCallId" in part) return `${part.type}:${part.toolCallId}`;
			return part.type;
		};
		expect(parts.map(summarizePart)).toEqual([
			"Intro",
			"reasoning:Before the first tool",
			"tool-Bash:bash-1",
			"Between terminal tools",
			"reasoning:Between the tools",
			"tool-Bash:bash-2",
			"Answer",
		]);
		expect(parts.filter((part) => part.type === "reasoning").every((part) => part.state === "complete")).toBe(true);
	});

	it("single turn appends exactly one assistant message and nulls assistantId on done", () => {
		const id = "run-1-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id));
		expect(t.assistantId).toBe(id);
		expect(assistantMessages(t)).toHaveLength(1);
		expect(assistantMessages(t)[0].id).toBe(id);
		expect(assistantMessages(t)[0].parts[0]).toEqual({
			type: "text",
			text: "",
		});

		t = applyChatStreamEvent(t, delta(id, "Hello"));
		expect(assistantMessages(t)[0].parts[0]).toEqual({
			type: "text",
			text: "Hello",
		});

		t = applyChatStreamEvent(t, done(id, "Hello world"));
		expect(t.assistantId).toBeNull();
		expect(assistantMessages(t)).toHaveLength(1);
		const parts = assistantMessages(t)[0].parts;
		const text = parts.map((p) => (p.type === "text" ? (p.text as string) : "")).join("");
		expect(text).toBe("Hello world");
	});

	it("preserves an in-flight assistant across a non-terminal session reset", () => {
		const firstId = "run-1-a0";
		const resumedId = "run-2-a0";
		let t = applyChatStreamEvent(baseTransition(), start(firstId));
		t = applyChatStreamEvent(t, delta(firstId, "partial"));
		const beforeReset = t;

		const afterReset = applyChatStreamEvent(t, {
			type: "done",
			runId: "reset-run",
			sessionId: "session-1",
			sessionReset: true,
			message: toChatMessage("reset-message", "assistant", []),
		});
		expect(afterReset).toBe(beforeReset);

		t = applyChatStreamEvent(afterReset, delta(resumedId, " answer"));
		expect(assistantMessages(t)).toHaveLength(1);
		expect(assistantMessages(t)[0]).toMatchObject({
			id: resumedId,
			parts: [{ type: "text", text: "partial answer" }],
		});

		t = applyChatStreamEvent(t, done(resumedId, "partial answer", "run-2"));
		expect(t.assistantId).toBeNull();
		expect(assistantMessages(t)).toHaveLength(1);
		expect(assistantMessages(t)[0]?.parts).toEqual([{ type: "text", text: "partial answer" }]);
	});

	it("two sequential turns with distinct ids produce two assistant messages", () => {
		const s1 = "run-1-a0";
		const s2 = "run-2-a0";
		let t = baseTransition();

		// turn 1
		t = applyChatStreamEvent(t, start(s1, "run-1"));
		t = applyChatStreamEvent(t, delta(s1, "First "));
		t = applyChatStreamEvent(t, done(s1, "First answer", "run-1"));
		expect(t.assistantId).toBeNull();

		// turn 2 with a fresh id
		t = applyChatStreamEvent(t, start(s2, "run-2"));
		t = applyChatStreamEvent(t, delta(s2, "Second "));
		t = applyChatStreamEvent(t, done(s2, "Second answer", "run-2"));
		expect(t.assistantId).toBeNull();

		const assistants = assistantMessages(t);
		expect(assistants).toHaveLength(2);
		expect(assistants[0].id).toBe(s1);
		expect(assistants[1].id).toBe(s2);

		const textOf = (m: ChatMessage) => m.parts.map((p) => (p.type === "text" ? (p.text as string) : "")).join("");
		expect(textOf(assistants[0])).toBe("First answer");
		expect(textOf(assistants[1])).toBe("Second answer");
	});

	it("defensive guard: start with an id equal to an existing assistant message does not duplicate it", () => {
		const id = "run-1-a0";
		let t = baseTransition();
		t = applyChatStreamEvent(t, start(id));
		t = applyChatStreamEvent(t, delta(id, "persisted"));
		t = applyChatStreamEvent(t, done(id, "persisted"));
		expect(t.assistantId).toBeNull();
		const before = assistantMessages(t).length;
		expect(before).toBe(1);

		// A stale/duplicate start whose id collides with the existing assistant message.
		t = applyChatStreamEvent(t, start(id));
		expect(assistantMessages(t)).toHaveLength(before);
		expect(t.assistantId).toBe(id);
	});

	it("delta before any start reconciles a bubble with the delta's messageId", () => {
		const id = "run-1-a0";
		let t = baseTransition();
		expect(t.assistantId).toBeNull();
		t = applyChatStreamEvent(t, delta(id, "orphan"));
		expect(t.assistantId).toBe(id);
		expect(assistantMessages(t)).toHaveLength(1);
		expect(assistantMessages(t)[0].id).toBe(id);
		expect(assistantMessages(t)[0].parts[0]).toEqual({
			type: "text",
			text: "orphan",
		});
	});

	it("ignores legacy raw thinking frames", () => {
		const id = "run-error-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id));
		const before = t;
		t = applyChatStreamEvent(t, { type: "thinking", phase: "delta", text: "private", messageId: id });
		expect(t).toBe(before);
		expect(JSON.stringify(t.snapshot)).not.toContain("private");
	});

	it("stores only capability-gated safe reasoning and removes legacy raw thinking on completion", () => {
		const id = "run-1-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id));
		t = applyChatStreamEvent(t, {
			type: "reasoning",
			messageId: id,
			presentation: {
				runId: "run-1",
				phase: "planning",
				steps: [{ id: "step-1", title: "Planning next step", body: "Choosing the next safe action." }],
				visibleSteps: 1,
				streaming: true,
				startedAt: 0,
				restingLabel: "Prepared next step",
			},
		});
		t = applyChatStreamEvent(t, { type: "thinking", text: "fleet-web-ok", messageId: id });
		const streamed = assistantMessages(t)[0];
		expect(streamed.parts.some((part) => part.type === "tool-FleetReasoning")).toBe(true);
		expect(JSON.stringify(streamed.parts)).not.toContain("fleet-web-ok");

		t = applyChatStreamEvent(t, {
			type: "done",
			runId: "run-1",
			sessionId: "session-1",
			message: toChatMessage(id, "assistant", [
				{
					type: "tool-Thinking",
					state: "output-available",
					input: { thought: "fleet-web-ok" },
					output: "fleet-web-ok",
				},
			]),
		});
		expect(t.assistantId).toBeNull();
		const doneParts = assistantMessages(t)[0].parts;
		expect(doneParts.some((part) => part.type === "tool-FleetReasoning")).toBe(true);
		expect(JSON.stringify(doneParts)).not.toContain("fleet-web-ok");
	});

	it("preserves separate id-less Bash payloads in live reduction and replay", () => {
		const payloads = ["first", "second"].map((text) => ({
			type: "payload" as const,
			kind: "bash",
			title: "Bash",
			text,
		}));
		const events: ChatStreamEvent[] = [
			start("bash-run"),
			...payloads.map((part) => ({ type: "payload" as const, messageId: "bash-run", part })),
		];
		let live = baseTransition();
		for (const event of events) live = applyChatStreamEvent(live, event);
		const replay = foldStreamEvents(baseTransition(), events);
		for (const transition of [live, replay]) {
			expect(assistantMessages(transition)[0]?.parts.filter((part) => part.type === "payload")).toEqual(payloads);
			const terminal = applyChatStreamEvent(transition, {
				type: "done",
				runId: "run-1",
				sessionId: "session-1",
				message: toChatMessage("bash-run", "assistant", [payloads[0]!, { type: "text", text: "done" }]),
			});
			expect(assistantMessages(terminal)[0]?.parts.filter((part) => part.type === "payload")).toEqual(payloads);
		}
	});

	it("keeps distinct streamed payloads when the terminal payload has no id", () => {
		const id = "run-payload-same-kind";
		let t = applyChatStreamEvent(baseTransition(), start(id, "run-payload-same-kind"));
		t = applyChatStreamEvent(t, {
			type: "payload",
			messageId: id,
			part: { type: "payload", id: "payload-a", kind: "note", title: "Note", text: "first" },
		});
		t = applyChatStreamEvent(t, {
			type: "payload",
			messageId: id,
			part: { type: "payload", id: "payload-b", kind: "note", title: "Note", text: "second" },
		});
		t = applyChatStreamEvent(t, {
			type: "done",
			runId: "run-payload-same-kind",
			sessionId: "session-1",
			message: toChatMessage(id, "assistant", [
				{ type: "payload", kind: "note", title: "Note", text: "first" },
				{ type: "text", text: "Answer" },
			]),
		});
		const payloads = assistantMessages(t)[0]?.parts.filter((part) => part.type === "payload") ?? [];
		expect(payloads.map((part) => (part.type === "payload" ? part.text : ""))).toEqual(["first", "second"]);
		expect(payloads).toContainEqual(expect.objectContaining({ id: "payload-b", text: "second" }));
	});

	it("preserves multiple runtime payload parts when the terminal message replaces the bubble", () => {
		const id = "run-payload-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id, "run-payload"));
		t = applyChatStreamEvent(t, {
			type: "payload",
			messageId: id,
			part: { type: "payload", id: "payload-1", kind: "custom-one", title: "[custom-one]", text: "one" },
		});
		t = applyChatStreamEvent(t, {
			type: "payload",
			messageId: id,
			part: { type: "payload", id: "payload-2", kind: "custom-two", title: "[custom-two]", text: "two" },
		});

		t = applyChatStreamEvent(t, done(id, "final answer", "run-payload"));
		const assistant = assistantMessages(t)[0]!;
		expect(assistant.parts).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ type: "payload", id: "payload-1", text: "one" }),
				expect.objectContaining({ type: "payload", id: "payload-2", text: "two" }),
				expect.objectContaining({ type: "text", text: "final answer" }),
			]),
		);
	});

	it("accepts only newer presentation revisions and keeps the last snapshot after done", () => {
		const id = "run-presentation-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id));
		const presentation = (revision: number) => ({
			type: "presentation" as const,
			sessionId: "session-1",
			presentation: {
				revision,
				sessionName: `session-${revision}`,
				userBash: [],
				rlmChildren: [],
				refinements: [],
				artifactRuns: [],
			},
		});

		t = applyChatStreamEvent(t, presentation(2));
		const replay = applyChatStreamEvent(t, presentation(2));
		expect(replay).toBe(t);
		expect(applyChatStreamEvent(t, presentation(1))).toBe(t);
		t = applyChatStreamEvent(t, presentation(3));
		expect(t.snapshot.presentation?.sessionName).toBe("session-3");

		t = applyChatStreamEvent(t, done(id, "finished"));
		expect(t.snapshot.presentation?.revision).toBe(3);
		expect(t.snapshot.presentation?.sessionName).toBe("session-3");
	});

	it("bootstraps a read-only transcript from a session snapshot", () => {
		const message = toChatMessage("child-assistant", "assistant", [{ type: "text", text: "snapshot answer" }]);
		const presentation = {
			revision: 4,
			sessionName: "Research worker",
			userBash: [],
			rlmChildren: [],
			refinements: [],
			artifactRuns: [],
		};

		const transition = applyChatStreamEvent(baseTransition(), {
			type: "session_snapshot",
			session: { sessionId: "child-session" },
			messages: [message],
			presentation,
			status: "ready",
		});

		expect(transition.assistantId).toBeNull();
		expect(transition.snapshot.messages).toEqual([message]);
		expect(transition.snapshot.presentation).toEqual(presentation);
		expect(transition.snapshot.queue).toEqual(EMPTY_QUEUE_STATE);
	});

	it("updates only the RLM presentation when a child status event arrives", () => {
		const presentation = {
			revision: 2,
			userBash: [],
			rlmChildren: [],
			refinements: [],
			artifactRuns: [],
		};
		const transition = applyChatStreamEvent(
			{
				...baseTransition(),
				snapshot: { ...baseTransition().snapshot, presentation },
			},
			{
				type: "rlm",
				child: { id: "child-1", label: "Research worker", status: "running", timestamp: 10 },
				tree: { rootSessionId: "session-1", rootChildrenIds: ["child-1"], nodes: {} },
			},
		);

		expect(transition.snapshot.messages).toEqual([]);
		expect(transition.snapshot.presentation?.rlmChildren).toEqual([
			{ id: "child-1", label: "Research worker", status: "running", timestamp: 10 },
		]);
		expect(transition.snapshot.presentation?.rlmTree).toEqual({
			rootSessionId: "session-1",
			rootChildrenIds: ["child-1"],
			nodes: {},
		});
	});

	it("merges the terminal assistant and presentation instead of replacing the conversation", () => {
		const id = "run-terminal-snapshot-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id, "run-terminal-snapshot"));
		t = applyChatStreamEvent(t, delta(id, "streamed answer"));
		const terminalPresentation = {
			revision: 7,
			sessionName: "completed session",
			userBash: [],
			rlmChildren: [],
			refinements: [],
			artifactRuns: [
				{
					id: "openui-run",
					runId: "openui-run",
					artifacts: [],
				},
			],
		};

		t = applyChatStreamEvent(t, {
			type: "done",
			runId: "run-terminal-snapshot",
			sessionId: "session-1",
			message: toChatMessage(id, "assistant", [{ type: "text", text: "completed answer" }]),
			presentation: terminalPresentation,
		});

		expect(t.snapshot.messages).toHaveLength(1);
		expect(t.snapshot.messages[0]).toMatchObject({ id, parts: [{ type: "text", text: "completed answer" }] });
		expect(t.snapshot.presentation).toEqual(terminalPresentation);
		expect(t.assistantId).toBeNull();
	});

	it("replaces the optimistic user message when the live stream supplies image parts", () => {
		const optimistic = {
			...toChatMessage("optimistic", "user", [{ type: "text", text: "Inspect this" }]),
			optimistic: true,
		};
		let t: ChatStreamTransition = {
			assistantId: null,
			snapshot: { ...baseTransition().snapshot, messages: [optimistic] },
		};
		t = applyChatStreamEvent(t, {
			type: "message",
			message: {
				id: "server-user-1",
				role: "user",
				parts: [
					{ type: "text", text: "Inspect this" },
					{ type: "image", url: "data:image/png;base64,aW1hZ2U=", mimeType: "image/png" },
				],
			},
		});
		expect(t.snapshot.messages).toHaveLength(1);
		expect(t.snapshot.messages[0]).toMatchObject({ id: "optimistic", role: "user" });
		expect(t.snapshot.messages[0]?.parts).toContainEqual(expect.objectContaining({ type: "image" }));
	});

	it("applies a replayed user message once when the first copy kept the optimistic id", () => {
		const optimistic = {
			...toChatMessage("optimistic", "user", [{ type: "text", text: "Write the integers from 1 to 40." }]),
			optimistic: true,
		};
		let t: ChatStreamTransition = {
			assistantId: null,
			snapshot: { ...baseTransition().snapshot, messages: [optimistic] },
		};
		const serverMessage = toChatMessage("run-1-u0", "user", [
			{ type: "text", text: "Write the integers from 1 to 40." },
		]);
		t = applyChatStreamEvent(t, { type: "message", message: serverMessage });
		t = applyChatStreamEvent(t, { type: "message", message: serverMessage });

		expect(t.snapshot.messages).toHaveLength(1);
		expect(t.snapshot.messages[0]).toMatchObject({ id: "optimistic", role: "user" });
	});

	it("reconciles attachment-enriched user text with the optimistic turn", () => {
		const optimistic = {
			...toChatMessage("optimistic", "user", [{ type: "text", text: "Inspect this" }]),
			optimistic: true,
		};
		let t: ChatStreamTransition = {
			assistantId: null,
			snapshot: { ...baseTransition().snapshot, messages: [optimistic] },
		};

		t = applyChatStreamEvent(t, {
			type: "message",
			message: toChatMessage("server-user-1", "user", [
				{ type: "text", text: "Inspect this\n\n[Workspace attachment: README.md]" },
			]),
		});

		expect(t.snapshot.messages).toHaveLength(1);
		expect(t.snapshot.messages[0]).toMatchObject({
			id: "optimistic",
			role: "user",
			parts: [{ type: "text", text: "Inspect this\n\n[Workspace attachment: README.md]" }],
		});
		expect(t.snapshot.messages[0]).not.toHaveProperty("optimistic");
	});

	it("reconciles multiple optimistic user messages in FIFO order", () => {
		const first = {
			...toChatMessage("optimistic-1", "user", [{ type: "text", text: "First" }]),
			optimistic: true,
		};
		const second = {
			...toChatMessage("optimistic-2", "user", [{ type: "text", text: "Second" }]),
			optimistic: true,
		};
		let t: ChatStreamTransition = {
			assistantId: null,
			snapshot: { ...baseTransition().snapshot, messages: [first, second] },
		};

		t = applyChatStreamEvent(t, {
			type: "message",
			message: toChatMessage("server-user-1", "user", [{ type: "text", text: "First (canonical)" }]),
		});
		t = applyChatStreamEvent(t, {
			type: "message",
			message: toChatMessage("server-user-2", "user", [{ type: "text", text: "Second (canonical)" }]),
		});

		expect(t.snapshot.messages).toMatchObject([
			{ id: "optimistic-1", parts: [{ type: "text", text: "First (canonical)" }] },
			{ id: "optimistic-2", parts: [{ type: "text", text: "Second (canonical)" }] },
		]);
	});

	it("ignores a reasoning presentation when an older adapter omits the capability", () => {
		const id = "run-legacy-a0";
		let t = applyChatStreamEvent(baseTransition(), {
			type: "start",
			id,
			runId: "run-legacy",
			sessionId: "session-1",
		});
		t = applyChatStreamEvent(t, {
			type: "reasoning",
			messageId: id,
			presentation: {
				runId: "run-legacy",
				phase: "planning",
				steps: [{ id: "step-1", title: "Planning next step", body: "Choosing the next safe action." }],
				visibleSteps: 1,
				streaming: true,
				startedAt: 0,
				restingLabel: "Prepared next step",
			},
		});
		expect(assistantMessages(t)[0]?.parts.some((part) => part.type === "tool-FleetReasoning")).toBe(false);
	});

	it("keeps one abort error when done merges a streamed message that already has it", () => {
		const id = "run-abort-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id));
		t = foldStreamEvents(t, completeReasoningEpisode(id, 0, "Looking up the range", 20));
		t = applyChatStreamEvent(t, delta(id, "200 201 202"));
		t = applyChatStreamEvent(t, {
			type: "message",
			message: toChatMessage(id, "assistant", [
				{ type: "reasoning", contentIndex: 0, text: "Looking up the range", state: "complete" },
				{ type: "text", text: "200 201 202" },
				{ type: "error", title: "Operation aborted", message: "Request was aborted" },
			]),
		});
		t = applyChatStreamEvent(t, {
			type: "done",
			runId: "run-1",
			sessionId: "session-1",
			message: toChatMessage(id, "assistant", [
				{ type: "reasoning", contentIndex: 2, text: "Looking up the range", state: "complete" },
				{ type: "text", text: "200 201 202" },
				{ type: "error", title: "Operation aborted", message: "Request was aborted" },
			]),
		});

		const parts = assistantMessages(t)[0]?.parts ?? [];
		expect(parts.filter((part) => part.type === "error")).toEqual([
			{ type: "error", title: "Operation aborted", message: "Request was aborted" },
		]);
		expect(parts.some((part) => part.type === "text" && part.text === "200 201 202")).toBe(true);
	});

	it("keeps terminal tool parts when done reconciles the streamed assistant bubble", () => {
		const id = "run-1-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id));
		t = applyChatStreamEvent(t, {
			type: "tool",
			messageId: id,
			part: {
				type: "tool-IPython",
				toolCallId: "python-1",
				state: "input-streaming",
				input: { code: "1 + 1" },
			},
		});
		t = applyChatStreamEvent(t, {
			type: "tool",
			messageId: id,
			part: {
				type: "tool-IPython",
				toolCallId: "python-1",
				state: "input-streaming",
				result: { details: { stdout: "2" } },
			},
		});
		t = applyChatStreamEvent(t, {
			type: "done",
			runId: "run-1",
			sessionId: "session-1",
			message: toChatMessage(id, "assistant", [
				{
					type: "tool-IPython",
					toolCallId: "python-1",
					state: "output-available",
					input: { code: "1 + 1" },
					output: { details: { stdout: "2" } },
				},
			]),
		});

		const toolPart = assistantMessages(t)[0].parts.find(
			(part) => "toolCallId" in part && part.toolCallId === "python-1",
		);
		expect(toolPart).toMatchObject({
			state: "output-available",
			output: { details: { stdout: "2" } },
		});
		expect(assistantMessages(t)[0].parts.some((part) => "state" in part && part.state === "input-streaming")).toBe(
			false,
		);
	});

	it("normalizeSessionMetadata drops blank fields so {} is a real clear", () => {
		expect(normalizeSessionMetadata({})).toEqual({});
		expect(normalizeSessionMetadata({ sessionId: "  " })).toEqual({});
		expect(normalizeSessionMetadata({ sessionId: " session-1 " })).toEqual({ sessionId: "session-1" });
	});

	it("does not clear live session metadata when done omits sessionId", () => {
		const id = "run-1-a0";
		let t = applyChatStreamEvent(baseTransition(), start(id));
		expect(t.snapshot.sessionMetadata.sessionId).toBe("session-1");
		t = applyChatStreamEvent(t, {
			type: "done",
			runId: "run-1",
			sessionId: "",
			message: toChatMessage(id, "assistant", [{ type: "text", text: "ok" }]),
		});
		expect(t.snapshot.sessionMetadata.sessionId).toBe("session-1");
	});
});
