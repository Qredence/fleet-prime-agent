import type { ChatMessage } from "@prime-agent/web-protocol/chat-types";
import { describe, expect, it } from "vitest";
import { buildContextSuggestions } from "@/features/chat/hooks/use-chat-view";

const messages: Array<ChatMessage> = [
	{
		id: "message-1",
		role: "user",
		parts: [{ type: "text", text: "Transcript title" }],
	},
];

describe("buildContextSuggestions", () => {
	it("does not mistake review prose for a failed turn", () => {
		const suggestions = buildContextSuggestions({
			messages: [
				messages[0]!,
				{
					id: "assistant-review",
					role: "assistant",
					parts: [{ type: "text", text: "I found two issues and one error-handling improvement." }],
				},
			],
			resources: null,
			workspaceTree: null,
		});

		expect(suggestions.map((item) => item.label)).toEqual([
			"Go deeper on this",
			"What should I do next?",
			"Show workspace files",
		]);
	});

	it("offers recovery actions for a structured error", () => {
		const suggestions = buildContextSuggestions({
			messages: [
				messages[0]!,
				{
					id: "assistant-error",
					role: "assistant",
					parts: [{ type: "error", message: "Command failed" }],
				},
			],
			resources: null,
			workspaceTree: null,
		});

		expect(suggestions.map((item) => item.label)).toEqual([
			"Fix the error",
			"Explain what went wrong",
			"Suggest an alternative approach",
		]);
	});
});
