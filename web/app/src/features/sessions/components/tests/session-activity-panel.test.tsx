import type { PrimeAgentArtifact, PrimeAgentRlmChild } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage } from "@prime-agent/web-protocol/chat-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SessionActivityPanel } from "@/features/sessions/components/session-activity-panel";

const messages: Array<ChatMessage> = [
	{ id: "user-1", role: "user", parts: [{ type: "text", text: "Find the answer" }] },
	{ id: "assistant-1", role: "assistant", parts: [{ type: "text", text: "I found it." }] },
];

const child: PrimeAgentRlmChild = {
	id: "child-1",
	label: "Research worker",
	sessionName: "Research notes",
	status: "done",
	model: "test-model",
	timestamp: 1,
};

describe("SessionActivityPanel", () => {
	it("assigns tool-linked and message-linked artifacts to their turn only once", () => {
		const artifact = (id: string, source: Partial<PrimeAgentArtifact>): PrimeAgentArtifact => ({
			id,
			runId: "run-1",
			kind: "bash",
			title: id,
			status: "success",
			timestamp: 1,
			...source,
		});
		const openArtifact = vi.fn();
		const { container } = render(
			<SessionActivityPanel
				artifactRuns={[
					{
						id: "run-1",
						runId: "run-1",
						artifacts: [
							artifact("tool-linked", { sourceToolCallId: "bash-1" }),
							artifact("message-linked", { sourceMessageId: "assistant-1" }),
							artifact("unassigned", {}),
						],
					},
				]}
				childAgents={[]}
				messages={[
					messages[0]!,
					{
						id: "assistant-1",
						role: "assistant",
						parts: [{ type: "tool-Bash", toolCallId: "bash-1", output: "done" }],
					},
				]}
				onOpenArtifact={openArtifact}
				onSelectChild={vi.fn()}
				streaming={false}
			/>,
		);
		for (const title of ["tool-linked", "message-linked", "unassigned"]) {
			const buttons = screen.getAllByRole("button", { name: `Open ${title} in artifacts` });
			expect(buttons).toHaveLength(1);
			const sectionId = buttons[0]?.closest("section")?.getAttribute("aria-labelledby");
			expect(sectionId).toBe(title === "unassigned" ? "activity-tools-heading" : "activity-messages-heading");
		}
		fireEvent.click(screen.getByRole("button", { name: "Open tool-linked in artifacts" }));
		expect(openArtifact).toHaveBeenCalledWith("tool-linked", "artifacts");
		expect(container.querySelectorAll("[data-testid='tool-trace']")).toHaveLength(2);
	});
	it("shows conversation and dismissed child metadata and opens the child tab", () => {
		const openChildTab = vi.fn();
		render(
			<SessionActivityPanel
				artifactRuns={[]}
				childAgents={[child]}
				messages={messages}
				onOpenArtifact={vi.fn()}
				onSelectChild={openChildTab}
				streaming={false}
			/>,
		);

		expect(screen.getByText("Find the answer")).toBeTruthy();
		expect(screen.getByText("I found it.")).toBeTruthy();
		expect(screen.getByText("done · test-model")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Open Research notes agent tab" }));
		expect(openChildTab).toHaveBeenCalledWith("child-1");
	});

	it("keeps full assistant text accessible while clamping the preview and showing the turn trace first", () => {
		const report = "A detailed report that continues beyond the two-line visual preview. ".repeat(12).trim();
		render(
			<SessionActivityPanel
				artifactRuns={[]}
				childAgents={[]}
				messages={[
					{ id: "user-1", role: "user", parts: [{ type: "text", text: "Inspect the workspace" }] },
					{
						id: "assistant-1",
						role: "assistant",
						parts: [
							{ type: "reasoning", contentIndex: 0, text: "Inspecting the workspace", state: "complete" },
							{ type: "tool-Bash", toolCallId: "bash-1", state: "output-available" },
							{ type: "text", text: report },
						],
					},
				]}
				onOpenArtifact={vi.fn()}
				onSelectChild={vi.fn()}
				streaming={false}
			/>,
		);

		const preview = screen.getByText(/A detailed report that continues beyond the two-line visual preview/);
		expect(preview.textContent).toBe(report);
		expect(preview.className).toContain("line-clamp-2");
		const activity = screen.getByTestId("session-activity");
		fireEvent.click(screen.getByRole("button", { name: /Thought/ }));
		expect(screen.getByText("Inspecting the workspace")).toBeTruthy();
		const trace = screen.getByTestId("tool-trace");
		expect(activity.querySelectorAll("[data-testid='tool-trace']").length).toBe(1);
		expect(trace.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("collapses many reasoning episodes into one activity summary", () => {
		const reasoning = Array.from({ length: 12 }, (_, index) => ({
			type: "reasoning" as const,
			contentIndex: index,
			text: `Step ${index + 1}: inspect module ${index + 1}`,
			state: "complete" as const,
			durationMs: 1000,
		}));
		render(
			<SessionActivityPanel
				artifactRuns={[]}
				childAgents={[]}
				messages={[
					{ id: "user-1", role: "user", parts: [{ type: "text", text: "Explore the codebase" }] },
					{ id: "assistant-1", role: "assistant", parts: reasoning },
				]}
				onOpenArtifact={vi.fn()}
				onSelectChild={vi.fn()}
				streaming={false}
			/>,
		);

		expect(screen.getAllByRole("button", { name: /Thought/ })).toHaveLength(1);
		expect(screen.getByTestId("reasoning-summary").textContent).toContain("12");
		expect(screen.getByTestId("reasoning-summary").textContent).toContain("12s");
		fireEvent.click(screen.getByRole("button", { name: /Thought/ }));
		expect(screen.getByText(/12 reasoning steps in this turn/)).toBeTruthy();
		expect(screen.getByText("Step 1: inspect module 1")).toBeTruthy();
		expect(screen.getByText("Step 6: inspect module 6")).toBeTruthy();
		expect(screen.getByText("Step 12: inspect module 12")).toBeTruthy();
	});

	it("assigns an artifact to its assistant turn by tool call id", async () => {
		const artifact = {
			id: "artifact-bash",
			runId: "run-1",
			sourceToolCallId: "bash-1",
			kind: "bash" as const,
			title: "Bash output",
			status: "success" as const,
			timestamp: 2,
		};
		const { container, findByTestId } = render(
			<SessionActivityPanel
				artifactRuns={[{ id: "artifacts-1", runId: "run-1", artifacts: [artifact] }]}
				childAgents={[]}
				messages={[
					{ id: "user-1", role: "user", parts: [{ type: "text", text: "Run it" }] },
					{
						id: "assistant-1",
						role: "assistant",
						parts: [{ type: "tool-Bash", toolCallId: "bash-1", input: { command: "echo ok" } }],
					},
				]}
				onOpenArtifact={vi.fn()}
				onSelectChild={vi.fn()}
				streaming={false}
			/>,
		);

		await findByTestId("tool-trace");
		expect(container.querySelectorAll("[data-testid='tool-trace']")).toHaveLength(1);
	});
});
