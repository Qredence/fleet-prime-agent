import type { PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { harness, useWorkspaceFixture } from "@/features/chat/hooks/tests/workspace-fixture";

describe("session lifecycle", () => {
	it("passes the route selection into the chat session", () => {
		renderHook(() => useWorkspaceFixture({ projectId: "project-a", sessionId: "session-a" }));

		const options = harness.piChatCalls.at(-1)?.options;
		expect(options?.initialSessionMetadata).toEqual({ projectId: "project-a", sessionId: "session-a" });
		expect(typeof options?.persistSession).toBe("function");
	});

	it("resumes the route session only when it differs from the live session", async () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		const { rerender } = renderHook(
			({ sessionId }: { sessionId: string }) => useWorkspaceFixture({ projectId: "project-a", sessionId }),
			{ initialProps: { sessionId: "session-a" } },
		);
		expect(harness.resumeSessionForWorkspaceWithResult).not.toHaveBeenCalled();

		rerender({ sessionId: "session-b" });
		await waitFor(() =>
			expect(harness.resumeSessionForWorkspaceWithResult).toHaveBeenCalledWith({
				projectId: "project-a",
				sessionId: "session-b",
			}),
		);

		// Returning to a session that is already live (Back/Forward) never re-POSTs.
		harness.resumeSessionForWorkspaceWithResult.mockClear();
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		rerender({ sessionId: "session-a" });
		expect(harness.resumeSessionForWorkspaceWithResult).not.toHaveBeenCalled();
	});

	it("applies the presentation thinking level to the shell", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		renderHook(() => useWorkspaceFixture());

		expect(harness.setThinkingLevel).toHaveBeenCalledWith("high");
	});

	it("does not re-apply the same thinking level for the same session", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		const { rerender } = renderHook(() => useWorkspaceFixture());
		harness.setThinkingLevel.mockClear();
		rerender();
		rerender();

		expect(harness.setThinkingLevel).not.toHaveBeenCalled();
	});

	it("applies a changed thinking level", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		const { rerender } = renderHook(() => useWorkspaceFixture());
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "low",
		} as PrimeAgentSessionPresentation;
		rerender();

		expect(harness.setThinkingLevel).toHaveBeenLastCalledWith("low");
	});

	it("re-applies the same thinking level when the session changes", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		const { rerender } = renderHook(() => useWorkspaceFixture());
		harness.piChat.sessionMetadata = { sessionId: "session-b" };
		harness.setThinkingLevel.mockClear();
		rerender();

		expect(harness.setThinkingLevel).toHaveBeenCalledWith("high");
	});
});
