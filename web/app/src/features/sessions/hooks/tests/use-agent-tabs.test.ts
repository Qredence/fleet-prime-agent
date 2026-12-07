import type { PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAgentTabs } from "@/features/sessions/hooks/use-agent-tabs";

vi.mock("@/features/chat/hooks/use-subagent-chat", () => ({
	useSubagentChat: () => ({
		loading: false,
		messages: [],
		refresh: vi.fn(),
		sendMessage: vi.fn(),
		sending: false,
		status: "ready",
		stop: vi.fn(),
	}),
}));

const presentation = {
	artifactRuns: [],
	refinements: [],
	revision: 0,
	rlmChildren: [],
	userBash: [],
} as PrimeAgentSessionPresentation;

describe("useAgentTabs", () => {
	it("places Artifacts and Session after Activity and does not close them", () => {
		const { result } = renderHook(() =>
			useAgentTabs({
				loadSubagentSession: vi.fn(),
				presentation,
			}),
		);

		expect(result.current.tabs.map((tab) => tab.id)).toEqual(["main", "activity", "artifacts", "session"]);

		act(() => result.current.selectTab("artifacts"));
		expect(result.current.activeTabId).toBe("artifacts");

		act(() => result.current.closeTab("artifacts"));
		expect(result.current.activeTabId).toBe("artifacts");

		act(() => result.current.selectTab("session"));
		expect(result.current.activeTabId).toBe("session");

		act(() => result.current.selectTab("missing"));
		expect(result.current.activeTabId).toBe("session");
	});
});
