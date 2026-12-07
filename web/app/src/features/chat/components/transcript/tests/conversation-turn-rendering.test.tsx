import type { ChatMessage } from "@prime-agent/web-protocol/chat-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationTurnView } from "@/features/chat/components/transcript/conversation-turn";
import { buildAssistantElements } from "@/features/chat/components/transcript/message-turns";

const renderCounter = vi.hoisted(() => ({ userMessage: 0 }));

vi.mock("@/features/chat/components/transcript/user-message", () => ({
	UserMessage: ({ message }: { message: ChatMessage }) => {
		renderCounter.userMessage += 1;
		return <div>{message.id}</div>;
	},
}));

describe("conversation turn rendering", () => {
	beforeEach(() => {
		renderCounter.userMessage = 0;
	});

	it("does not rerender a completed turn while the active turn streams", () => {
		const completedMessage = {
			id: "completed-user",
			role: "user",
			parts: [{ type: "text", text: "Completed prompt" }],
		} as ChatMessage;
		const completedTurn = { user: completedMessage, assistants: [] };
		const rendering = { toolRenderers: {} };
		const activity = {};
		const { rerender } = render(
			<>
				<ConversationTurnView
					turn={completedTurn}
					state={{ isLast: false, isStreaming: false }}
					rendering={rendering}
					activity={activity}
				/>
				<div data-stream-update="1">active stream update</div>
			</>,
		);

		expect(renderCounter.userMessage).toBe(1);
		rerender(
			<>
				<ConversationTurnView
					turn={{ user: completedMessage, assistants: [] }}
					state={{ isLast: false, isStreaming: false }}
					rendering={rendering}
					activity={activity}
				/>
				<div data-stream-update="2">active stream update</div>
			</>,
		);

		expect(renderCounter.userMessage).toBe(1);
	});

	it("renders one turn-progress region and no AgentActivity stack", () => {
		const turn = {
			user: {
				id: "user-1",
				role: "user",
				parts: [{ type: "text", text: "Inspect files" }],
			} as ChatMessage,
			assistants: [
				{
					id: "assistant-1",
					role: "assistant",
					parts: [
						{ type: "text", text: "Looking" },
						{ type: "tool-Bash", toolCallId: "bash-1", state: "input-streaming", input: { command: "ls" } },
					],
				} as ChatMessage,
			],
		};
		const { container } = render(
			<ConversationTurnView
				turn={turn}
				state={{ isLast: true, isStreaming: true }}
				rendering={{}}
				activity={{ label: "Queued behind another run" }}
			/>,
		);

		expect(container.querySelectorAll("[data-testid='turn-progress']")).toHaveLength(1);
		expect(container.querySelector("[data-testid='agent-activity']")).toBeNull();
		expect(container.textContent).not.toContain("thoughtContent");
	});

	it("keeps assistant text on either side of tool calls in transcript order", () => {
		const parts = [
			{ type: "text", text: "Before" },
			{ type: "tool-Bash", toolCallId: "call-1" },
			{ type: "text", text: "After" },
		];
		const elements = buildAssistantElements(parts, {
			messageId: "ordered",
			isLast: false,
			isStreaming: false,
			ToolRendererComponent: ({ part }) => <div data-order="tool">{part.type}</div>,
			TextRendererComponent: ({ content }) => <div data-order="text">{content}</div>,
		});
		const { container } = render(<>{elements}</>);

		expect(
			Array.from(container.querySelectorAll("[data-order], [data-testid='assistant-tool-trace']"))
				.filter((node) => !node.parentElement?.closest("[data-testid='assistant-tool-trace']"))
				.map((node) => node.getAttribute("data-order") ?? "tool"),
		).toEqual(["text", "tool", "text"]);
		expect(container.textContent).toContain("Before");
		expect(container.textContent).toContain("After");
	});

	it("starts a new Thought run after a tool call between reasoning episodes", () => {
		const parts = [
			{ type: "reasoning", contentIndex: 0, text: "Before the shell", state: "complete", durationMs: 800 },
			{ type: "tool-Bash", toolCallId: "bash-1", state: "output-available" },
			{ type: "reasoning", contentIndex: 1, text: "After the shell", state: "complete", durationMs: 600 },
		];
		const elements = buildAssistantElements(parts, {
			messageId: "split-thoughts",
			isLast: false,
			isStreaming: false,
			ToolRendererComponent: ({ part }) => <div data-order="tool">{part.type}</div>,
			TextRendererComponent: ({ content }) => <div data-order="text">{content}</div>,
		});
		const { container } = render(<>{elements}</>);
		const thoughts = screen.getAllByRole("button", { name: /Thought/ });
		expect(thoughts).toHaveLength(2);
		expect(
			Array.from(
				container.querySelectorAll("[data-testid='reasoning-line'], [data-testid='assistant-tool-trace']"),
			).map((node) => node.getAttribute("data-testid")),
		).toEqual(["reasoning-line", "assistant-tool-trace", "reasoning-line"]);
		expect(thoughts[0]?.textContent).toContain("1s");
		expect(thoughts[1]?.textContent).toContain("1s");
	});

	it("keeps a Thought run's open state when it gains another reasoning episode", () => {
		const build = (parts: Array<Record<string, unknown>>) =>
			buildAssistantElements(parts, {
				messageId: "growing-thought",
				isLast: true,
				isStreaming: true,
				ToolRendererComponent: ({ part }) => <div>{part.type}</div>,
				TextRendererComponent: ({ content }) => <div>{content}</div>,
			});
		const { rerender } = render(
			<>{build([{ type: "reasoning", contentIndex: 0, text: "First", state: "streaming" }])}</>,
		);
		fireEvent.click(screen.getByRole("button", { name: /Thinking/ }));
		expect(screen.getByRole("button", { name: /Thinking/ }).getAttribute("aria-expanded")).toBe("false");

		rerender(
			<>
				{build([
					{ type: "reasoning", contentIndex: 0, text: "First", state: "complete" },
					{ type: "reasoning", contentIndex: 1, text: "Second", state: "streaming" },
				])}
			</>,
		);

		expect(screen.getAllByRole("button", { name: /Thinking/ })).toHaveLength(1);
		expect(screen.getByRole("button", { name: /Thinking/ }).getAttribute("aria-expanded")).toBe("false");
	});

	it("hides questionnaire tool parts from transcript presentation", () => {
		const elements = buildAssistantElements(
			[{ type: "tool-Question", toolCallId: "question-1", state: "input-available" }],
			{
				messageId: "question",
				isLast: true,
				isStreaming: true,
				ToolRendererComponent: ({ part }) => <div>{part.type}</div>,
				TextRendererComponent: ({ content }) => <div>{content}</div>,
			},
		);

		expect(elements).toHaveLength(0);
	});
});
