import type { ChatModelsResponse } from "@prime-agent/web-protocol/chat-protocol";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useChatShellState } from "@/components/layout/use-chat-shell-state";

const models: ChatModelsResponse = {
	models: [
		{ key: "one/a", provider: "one", id: "a", name: "A", reasoning: false, input: ["text"], available: true },
		{ key: "two/b", provider: "two", id: "b", name: "B", reasoning: false, input: ["text"], available: true },
	],
	selectedModelKey: "one/a",
	diagnostics: [],
};

describe("chat model selection", () => {
	afterEach(() => window.sessionStorage.clear());

	it("restores the selected model on reload when it is still available", async () => {
		const options = { rightPanel: null, onRightPanelChange: vi.fn() };
		const first = renderHook(() => useChatShellState(models, options));
		await waitFor(() => expect(first.result.current.modelKey).toBe("one/a"));
		act(() => first.result.current.setModelKey("two/b"));
		await waitFor(() => expect(window.sessionStorage.getItem("fleet:chat:model-selection")).toBe("two/b"));
		first.unmount();

		const restored = renderHook(() => useChatShellState(models, options));
		await waitFor(() => expect(restored.result.current.modelKey).toBe("two/b"));
	});

	it("falls back to the configured default when the stored model is unavailable", async () => {
		window.sessionStorage.setItem("fleet:chat:model-selection", "missing/model");
		const restored = renderHook(() => useChatShellState(models, { rightPanel: null, onRightPanelChange: vi.fn() }));
		await waitFor(() => expect(restored.result.current.modelKey).toBe("one/a"));
	});
});

describe("workspace panel selection", () => {
	it("keeps the selected file while the workspace panel is open", () => {
		const options = { rightPanel: "workspace" as const, onRightPanelChange: vi.fn() };
		const { result, rerender } = renderHook(() => useChatShellState(models, options));

		act(() => result.current.setSelectedWorkspacePath("docs/README.md"));
		expect(result.current.selectedWorkspacePath).toBe("docs/README.md");

		rerender();
		expect(result.current.selectedWorkspacePath).toBe("docs/README.md");
	});

	it("hides the selection when another panel takes the slot", () => {
		type PanelProps = { rightPanel: "workspace" | "resources" };
		const { result, rerender } = renderHook(
			({ rightPanel }: PanelProps) => useChatShellState(models, { rightPanel, onRightPanelChange: vi.fn() }),
			{ initialProps: { rightPanel: "workspace" } as PanelProps },
		);

		act(() => result.current.setSelectedWorkspacePath("docs/README.md"));
		rerender({ rightPanel: "resources" });

		expect(result.current.selectedWorkspacePath).toBeNull();
	});
});
