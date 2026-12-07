import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { AgentTabBar, type AgentTabItem } from "@/features/sessions/components/agent-tab-bar";

const initialTabs: Array<AgentTabItem> = [
	{ id: "main", label: "Main agent", kind: "main" },
	{ id: "activity", label: "Activity", kind: "activity" },
	{ id: "research", label: "Research worker", kind: "subagent", status: "running" },
	{ id: "writer", label: "Writer worker", kind: "subagent", status: "done" },
];

function ControlledTabBar({ onClose, onNewSession }: { onClose: (id: string) => void; onNewSession: () => void }) {
	const [tabs, setTabs] = useState(initialTabs);
	const [value, setValue] = useState("main");
	return (
		<AgentTabBar
			tabs={tabs}
			value={value}
			onValueChange={setValue}
			onClose={(id) => {
				onClose(id);
				setTabs((current) => current.filter((tab) => tab.id !== id));
				setValue((current) => (current === id ? "main" : current));
			}}
			onNewSession={onNewSession}
		/>
	);
}

describe("AgentTabBar", () => {
	it("keeps tree order, exposes tab state, and roves focus with arrows", async () => {
		render(<ControlledTabBar onClose={vi.fn()} onNewSession={vi.fn()} />);

		expect(screen.getAllByRole("tab").map((tab) => tab.textContent?.trim())).toEqual([
			"Main agent",
			"Activity",
			"Research worker",
			"Writer worker",
		]);
		expect(screen.getByRole("tab", { name: "Main agent, ready" }).getAttribute("aria-selected")).toBe("true");
		expect(screen.getByRole("tab", { name: "Research worker, streaming" }).getAttribute("aria-selected")).toBe(
			"false",
		);
		expect(screen.getByRole("tab", { name: "Main agent, ready" }).className).toContain("bg-surface-4");
		expect(screen.getByRole("tab", { name: "Research worker, streaming" }).className).toContain("bg-transparent");

		// Base UI moves focus and selection from a microtask, so each keypress
		// has to settle before the next one is aimed at the new active tab.
		fireEvent.keyDown(screen.getByRole("tab", { name: "Main agent, ready" }), { key: "ArrowRight" });
		await waitFor(() =>
			expect(screen.getByRole("tab", { name: "Activity, ready" }).getAttribute("aria-selected")).toBe("true"),
		);
		expect(screen.getByRole("tab", { name: "Writer worker, complete" }).getAttribute("aria-selected")).toBe("false");

		fireEvent.keyDown(screen.getByRole("tab", { name: "Activity, ready" }), { key: "ArrowRight" });
		await waitFor(() =>
			expect(screen.getByRole("tab", { name: "Research worker, streaming" }).getAttribute("aria-selected")).toBe(
				"true",
			),
		);

		expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Research worker, streaming" }));
	});

	it("dismisses only child tabs and keeps the main tab permanent", () => {
		const onClose = vi.fn();
		const onNewSession = vi.fn();
		render(<ControlledTabBar onClose={onClose} onNewSession={onNewSession} />);

		expect(screen.queryByRole("button", { name: "Close Main agent tab" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Close Research worker tab" }));
		fireEvent.click(screen.getByRole("button", { name: "New chat" }));

		expect(onClose).toHaveBeenCalledWith("research");
		expect(screen.queryByRole("tab", { name: "Research worker, streaming" })).toBeNull();
		expect(screen.getByRole("tab", { name: "Main agent, ready" })).toBeTruthy();
		expect(onNewSession).toHaveBeenCalledOnce();
		expect(screen.getByTestId("new-chat-tab").className).toContain("hit-area-expand-dense");
	});

	it("shows the artifacts count and keeps the session label distinct from Activity", () => {
		render(
			<AgentTabBar
				onValueChange={vi.fn()}
				tabs={[
					{ id: "main", label: "Main agent", kind: "main" },
					{ id: "activity", label: "Activity", kind: "activity" },
					{ id: "artifacts", label: "Artifacts", kind: "artifacts", badge: 3 },
					{ id: "session", label: "Session", kind: "session", badge: 2 },
				]}
				value="artifacts"
			/>,
		);

		const artifacts = screen.getByRole("tab", { name: "Artifacts" });
		const session = screen.getByRole("tab", { name: "Session" });
		expect(artifacts.textContent).toContain("3");
		expect(artifacts.querySelector("svg")).toBeTruthy();
		expect(session.textContent).toContain("2");
		expect(session.textContent).toContain("Session");
		expect(session.querySelector("svg")).toBeNull();
		expect(screen.queryByRole("button", { name: "Close Artifacts tab" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Close Session tab" })).toBeNull();
	});
});
