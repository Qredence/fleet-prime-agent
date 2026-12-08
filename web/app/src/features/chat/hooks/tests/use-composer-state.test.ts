import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
	assistantMessage,
	userMessage,
	harness,
	useWorkspaceFixture,
} from "@/features/chat/hooks/tests/workspace-fixture";

describe("composer projection", () => {
	it("describes the queue ahead of the activity label", () => {
		harness.piChat.activityLabel = "Working";
		harness.piChat.queue = { followUp: [], steering: ["one steering message"] };

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.composer.infoDescription).toBe("1 steering message queued");
	});

	it("falls back to the activity label, then the plan label", () => {
		harness.piChat.activityLabel = "Working";
		const { result, rerender } = renderHook(() => useWorkspaceFixture());
		expect(result.current.composer.infoDescription).toBe("Working");

		harness.piChat.activityLabel = undefined;
		harness.piChat.planLabel = "Reviewing the plan";
		rerender();
		expect(result.current.composer.infoDescription).toBe("Reviewing the plan");
	});

	it("offers no input suggestions for an empty conversation", () => {
		harness.piChat.messages = [];

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.composer.inputSuggestionItems).toEqual([]);
	});

	it("withholds input suggestions while a turn is live", () => {
		harness.piChat.messages = [userMessage("m1", "hello"), assistantMessage("m2", "hi")];
		harness.piChat.status = "streaming";

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.composer.inputSuggestionItems).toEqual([]);
	});

	it("offers input suggestions once an assistant message has settled", () => {
		harness.piChat.messages = [userMessage("m1", "hello"), assistantMessage("m2", "hi")];
		harness.piChat.status = "ready";

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.composer.inputSuggestionItems).toEqual(harness.suggestions);
	});

	it("withholds input suggestions when the last message is from the user", () => {
		harness.piChat.messages = [assistantMessage("m1", "hi"), userMessage("m2", "again")];
		harness.piChat.status = "ready";

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.composer.inputSuggestionItems).toEqual([]);
	});

	it("prefers a recognised command over the history completion", () => {
		harness.composerIntent.command = { command: "compact", forValue: "make this shorter" };
		harness.completion.inlineCompletion = { forValue: "make this", mode: "append", text: " shorter" };

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.composer.inlineCompletion).toMatchObject({
			forValue: "make this shorter",
			mode: "replace",
			text: "/compact",
		});
	});

	it("falls back to the history completion when no command was recognised", () => {
		harness.composerIntent.command = undefined;
		harness.completion.inlineCompletion = { forValue: "ship", mode: "append", text: " it" };

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.composer.inlineCompletion).toMatchObject({
			forValue: "ship",
			mode: "append",
			text: " it",
		});
	});

	it("dismisses both the command and the history completion it was coalesced over", () => {
		harness.composerIntent.command = { command: "compact", forValue: "make this shorter" };
		harness.completion.inlineCompletion = { forValue: "make this", mode: "append", text: " shorter" };

		const { result } = renderHook(() => useWorkspaceFixture());
		act(() => {
			result.current.composer.inlineCompletion?.onDismiss?.();
		});

		expect(harness.composerIntent.dismissCommand).toHaveBeenCalled();
		expect(harness.historyDismiss).toHaveBeenCalled();
	});

	it("dismisses only the command when no history completion was coalesced", () => {
		harness.composerIntent.command = { command: "compact", forValue: "make this shorter" };
		harness.completion.inlineCompletion = undefined;

		const { result } = renderHook(() => useWorkspaceFixture());
		act(() => {
			result.current.composer.inlineCompletion?.onDismiss?.();
		});

		expect(harness.composerIntent.dismissCommand).toHaveBeenCalled();
		expect(harness.historyDismiss).not.toHaveBeenCalled();
	});

	it("publishes a draft change to both the intent router and the completion provider", () => {
		const { result } = renderHook(() => useWorkspaceFixture());

		act(() => {
			result.current.composer.onComposerDraftChange("refactor the parser");
		});

		expect(harness.composerIntent.onDraftChange).toHaveBeenCalledWith("refactor the parser");
		expect(harness.completion.onDraftChange).toHaveBeenCalledWith("refactor the parser");
	});
});

describe("slash command routing", () => {
	it("leaves prompt commands as turns even when a builtin shares the name", () => {
		harness.commands = [
			{ name: "new", source: "builtin" },
			{ name: "new", source: "prompt" },
		];
		const { result } = renderHook(() => useWorkspaceFixture());
		expect(result.current.composer.handleLocalSlashSubmit("/new")).toBe(false);
		expect(result.current.composer.handleSlashCommandSelect({ id: "new" })).toBe(false);
		expect(harness.piChat.startNewSession).not.toHaveBeenCalled();
	});
	it.each([
		"/skill:review changes",
		"/extension-action now",
		"/usr/bin/foo is missing",
		"/unknown",
		"please /skill:review this",
		"see /usr/bin/foo",
	])("leaves unsupported slash input as a turn: %s", (input) => {
		const { result } = renderHook(() => useWorkspaceFixture());
		expect(result.current.composer.handleLocalSlashSubmit(input)).toBe(false);
		expect(harness.runChatCommand).not.toHaveBeenCalled();
	});
	it("leaves selected skill and extension commands as turns", () => {
		harness.commands = [
			{ name: "skill:review", source: "skill" },
			{ name: "extension-action", source: "extension" },
		];
		const { result } = renderHook(() => useWorkspaceFixture());
		for (const id of ["skill:review", "extension-action"]) {
			expect(result.current.composer.handleSlashCommandSelect({ id })).toBe(false);
		}
		expect(harness.runChatCommand).not.toHaveBeenCalled();
	});
	it.each([
		"session",
		"name",
		"context",
		"system-prompt",
		"export",
		"reload",
		"tree",
		"fork",
		"clone",
		"rename",
		"usage",
	])("preserves the server command route for %s", async (command) => {
		const { result } = renderHook(() => useWorkspaceFixture());
		await act(async () => {
			expect(result.current.composer.handleLocalSlashSubmit(`/${command} argument`)).toBe(true);
		});
		expect(harness.runChatCommand).toHaveBeenCalledWith({
			sessionId: "session-a",
			command: command === "rename" ? "name" : command === "usage" ? "context" : command,
			args: "argument",
		});
	});
	it("resumes a fork created with an explicit entry id", async () => {
		harness.runChatCommand.mockResolvedValueOnce({ newSessionId: "forked" });
		const { result } = renderHook(() => useWorkspaceFixture());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/fork entry");
		});
		expect(harness.piChat.resumeSession).toHaveBeenCalledWith({ sessionId: "forked" });
	});
	it("reports an empty fork candidate list", async () => {
		const { result } = renderHook(() => useWorkspaceFixture());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/fork");
		});
		expect(harness.piChat.appendLocalMessage).toHaveBeenCalledWith("No fork points available.");
		expect(harness.setForkPickerEntries).not.toHaveBeenCalled();
	});

	it("reports new-session failures", async () => {
		harness.piChat.startNewSession.mockRejectedValueOnce(new Error("create failed"));
		const { result } = renderHook(() => useWorkspaceFixture());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/new");
		});
		expect(harness.notifyError).toHaveBeenCalledWith("create failed");
	});
	it("restores openui attachments after failed submission", async () => {
		harness.uploaded = [
			{
				kind: "upload",
				attachmentId: "00000000-0000-4000-8000-000000000001",
				name: "file.txt",
				mimeType: "text/plain",
				size: 4,
			},
		];
		harness.workspace = [{ kind: "workspace", relativePath: "README.md", name: "README.md" }];
		harness.piChat.sendMessage.mockResolvedValueOnce(false);
		const { result } = renderHook(() => useWorkspaceFixture());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/openui draw a chart");
		});
		expect(harness.clearUploadedAttachments).toHaveBeenCalled();
		expect(harness.clearWorkspaceAttachments).toHaveBeenCalled();
		expect(harness.piChat.sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({ text: "draw a chart", attachments: [...harness.workspace, ...harness.uploaded] }),
		);
		expect(harness.restoreAttachments).toHaveBeenCalledWith(harness.uploaded, harness.workspace);
	});
	it("copies assistant text locally", async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		harness.piChat.messages = [
			assistantMessage("older", "old reply"),
			assistantMessage("a", "reply"),
			userMessage("u", "question"),
			{ ...assistantMessage("local", "context report"), source: "local" },
		];
		const { result } = renderHook(() => useWorkspaceFixture());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/copy");
		});
		expect(writeText).toHaveBeenCalledWith("reply");
		expect(harness.runChatCommand).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
	it("does not publish context in a different session", async () => {
		let resolve!: (payload: Record<string, unknown>) => void;
		harness.runChatCommand.mockImplementationOnce(
			() =>
				new Promise((done) => {
					resolve = done;
				}),
		);
		const { result } = renderHook(() => useWorkspaceFixture());
		act(() => {
			result.current.composer.handleLocalSlashSubmit("/context");
		});
		harness.piChat.getSessionMetadata.mockReturnValue({ sessionId: "session-b" });
		await act(async () => {
			resolve({ message: "context" });
		});
		expect(harness.piChat.appendLocalMessage).not.toHaveBeenCalled();
	});
	it("opens fork candidates and resumes a successful fork", async () => {
		harness.getSessionTree.mockResolvedValueOnce({
			nodes: [{ id: "entry", kind: "message", role: "user", preview: "question", children: [] }],
		});
		const { result } = renderHook(() => useWorkspaceFixture());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/fork");
		});
		expect(harness.setForkPickerEntries).toHaveBeenCalledWith([{ id: "entry", preview: "question" }]);
		harness.runChatCommand.mockResolvedValueOnce({ newSessionId: "forked" });
		await act(async () => {
			result.current.dialogs.forkFromEntry("entry");
		});
		expect(harness.piChat.resumeSession).toHaveBeenCalledWith({ sessionId: "forked" });
	});
});
