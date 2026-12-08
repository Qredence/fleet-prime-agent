import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { userMessage, project, harness, useWorkspaceFixture } from "@/features/chat/hooks/tests/workspace-fixture";

describe("panel actions", () => {
	it("refuses a panel action that targets another project", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };
		const { result } = renderHook(() => useWorkspaceFixture({ projectId: "project-a" }));

		act(() => {
			result.current.panels.openProjectPanelAction({ panel: "workspace", projectId: "project-b" });
		});

		expect(harness.openPanelAction).not.toHaveBeenCalled();
		expect(harness.notifyError).toHaveBeenCalledWith("This panel action targets a different project.");
	});

	it("applies a panel action for the active project without switching", () => {
		const { result } = renderHook(() => useWorkspaceFixture({ projectId: "project-a" }));

		act(() => {
			result.current.panels.openProjectPanelAction({ panel: "workspace" });
		});

		expect(harness.openPanelAction).toHaveBeenCalledWith({ panel: "workspace" });
		expect(harness.selectProject).not.toHaveBeenCalled();
	});

	it("navigates to the target project before applying a sidebar panel action", async () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useWorkspaceFixture({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		await act(async () => {
			result.current.panels.openSidebarPanelAction({ panel: "workspace", projectId: "project-b" });
			await Promise.resolve();
		});

		expect(harness.selectProject).toHaveBeenCalledWith("project-b");
		expect(harness.openPanelAction).not.toHaveBeenCalled();

		// The destination project and its session become live after navigation.
		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });
		await waitFor(() =>
			expect(harness.openPanelAction).toHaveBeenCalledWith({ panel: "workspace", projectId: "project-b" }),
		);
	});

	it.each([
		["artifacts", "artifacts"],
		["resources", "session"],
	] as const)("opens %s using the destination session's tab scope", async (panel, tab) => {
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useWorkspaceFixture({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		await act(async () => result.current.panels.openSidebarPanelAction({ panel, projectId: "project-b" }));
		expect(harness.selectTab).not.toHaveBeenCalled();

		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });
		await waitFor(() =>
			expect(harness.selectScopedTab).toHaveBeenCalledExactlyOnceWith("project-b", "session-b", tab),
		);
		if (panel === "resources") {
			rerender({ projectId: "project-b" });
			expect(result.current.panels.sessionView).toBe("resources");
		}
	});

	it("supersedes a pending cross-project panel action", async () => {
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useWorkspaceFixture({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		await act(async () => {
			result.current.panels.openSidebarPanelAction({ panel: "resources", projectId: "project-b" });
			await Promise.resolve();
		});
		expect(harness.selectTab).not.toHaveBeenCalled();

		await act(async () => {
			result.current.panels.openSidebarPanelAction({ panel: "artifacts", projectId: "project-a" });
		});
		expect(harness.selectTab).toHaveBeenCalledWith("artifacts");

		// The dropped cross-project request must not apply after landing.
		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });
		expect(harness.selectTab).not.toHaveBeenCalledWith("session");
	});

	it("keeps the newest pending panel request for the destination project", async () => {
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useWorkspaceFixture({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		act(() => result.current.panels.openSidebarPanelAction({ panel: "artifacts", projectId: "project-b" }));
		act(() => result.current.panels.openSidebarPanelAction({ panel: "resources", projectId: "project-b" }));
		expect(harness.selectTab).not.toHaveBeenCalled();

		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });

		await waitFor(() =>
			expect(harness.selectScopedTab).toHaveBeenCalledExactlyOnceWith("project-b", "session-b", "session"),
		);
	});

	it("returns to the main agent when the URL drops the panel it owned", () => {
		harness.activeTabId = "artifacts";
		harness.route.panel = "artifacts";
		harness.route.tab = "artifacts";
		const { rerender } = renderHook(() => useWorkspaceFixture());
		expect(harness.selectTab).not.toHaveBeenCalled();

		// A new session navigates with `resetSearch`, so the URL no longer
		// addresses a chat-column view and the column has to close.
		harness.route.panel = undefined;
		harness.route.tab = undefined;
		rerender();

		expect(harness.selectTab).toHaveBeenCalledExactlyOnceWith("main");
	});

	it("leaves a locally selected tab open while the URL is unchanged", () => {
		const { rerender } = renderHook(() => useWorkspaceFixture());

		// The tab is selected before the URL catches up; an unchanged search must
		// not pull the column back to the main chat.
		harness.activeTabId = "artifacts";
		rerender();

		expect(harness.selectTab).not.toHaveBeenCalled();
	});

	it("opens Main agent and reveals the selected tree message only when it is in the transcript", () => {
		harness.selectedTreeMessageId = "session-a-m1";
		const { result, rerender } = renderHook(() => useWorkspaceFixture());
		expect(result.current.panels.chatPanelData.viewSessionTreeMessage).toBeUndefined();

		harness.piChat.messages = [userMessage("session-a-m1", "Earlier question")];
		rerender();
		act(() => result.current.panels.chatPanelData.viewSessionTreeMessage?.());

		expect(harness.selectTab).toHaveBeenCalledExactlyOnceWith("main");
		expect(result.current.panels.highlightedTranscriptMessageId).toBe("session-a-m1");
		expect(result.current.panels.revealTranscriptMessage).toMatchObject({
			messageId: "session-a-m1",
			requestId: 1,
		});
		act(() => result.current.panels.chatPanelData.viewSessionTreeMessage?.());
		expect(result.current.panels.revealTranscriptMessage).toMatchObject({
			messageId: "session-a-m1",
			requestId: 2,
		});
	});

	it("opens an artifact in the Artifacts chat tab instead of the side panel", () => {
		const { result } = renderHook(() => useWorkspaceFixture());

		act(() => {
			result.current.panels.openArtifactInColumn("artifact-1");
		});

		expect(harness.openArtifact).toHaveBeenCalledWith("artifact-1", "artifacts");
		expect(harness.selectTab).toHaveBeenCalledWith("artifacts");
		expect(harness.setRightPanel).not.toHaveBeenCalled();
	});

	it("stops loading the workspace tree when the active tab leaves Session Skills", () => {
		harness.route.panel = "resources";
		harness.activeTabId = "session";
		const { rerender } = renderHook(() => useWorkspaceFixture());
		expect(harness.workspaceTreeOptions).toHaveBeenLastCalledWith(undefined, { enabled: true });

		harness.activeTabId = "main";
		rerender();
		expect(harness.workspaceTreeOptions).toHaveBeenLastCalledWith(undefined, { enabled: false });
	});

	it("opens the session tree in the Session chat tab instead of the side panel", () => {
		const { result, rerender } = renderHook(() => useWorkspaceFixture());

		act(() => {
			result.current.panels.setRightPanel("session-tree");
		});
		rerender();

		expect(harness.selectTab).toHaveBeenCalledWith("session");
		expect(result.current.panels.sessionView).toBe("session-tree");
		expect(harness.setRightPanel).not.toHaveBeenCalled();
	});

	it("returns to the main agent when the artifacts shortcut is pressed again", () => {
		harness.activeTabId = "artifacts";
		const { result } = renderHook(() => useWorkspaceFixture());

		act(() => {
			result.current.panels.toggleChatTab("artifacts");
		});

		expect(harness.selectTab).toHaveBeenCalledWith("main");
		expect(harness.setRightPanel).not.toHaveBeenCalled();
	});
});
