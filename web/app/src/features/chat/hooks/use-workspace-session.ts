import type { ChatSessionInfo, ChatSessionMetadata } from "@prime-agent/web-protocol/chat-protocol";
import type { ProjectId } from "@prime-agent/web-protocol";
import { useCallback, useEffect } from "react";
import { useChatModels, useChatProjects } from "@/features/chat/hooks/chat-queries";
import { useLastProjectHint } from "@/features/chat/hooks/use-last-project";
import { useWorkspaceRoute } from "@/features/chat/hooks/use-workspace-route";
import { useChatShellState } from "@/components/layout/use-chat-shell-state";
import { isSessionView } from "@/components/layout/right-panel-registry";
import type { RightPanel } from "@/lib/layout/canvas-utils";

/** Route-owned selection. `/` passes no project until the startup redirect runs. */
export type ChatWorkspaceSelection = {
	projectId?: ProjectId;
	sessionId?: string;
};

export type WorkspaceSession = ReturnType<typeof useWorkspaceSession>;

/**
 * Owns the workspace identity and shell preferences: the route adapter, the
 * active project, the model catalog, and the chat shell state (model and
 * thinking selection, theme, command palette, resource canvas, and the
 * URL-mirrored right panel).
 *
 * Project, session, panel, and tab selection come from the URL; this hook only
 * mirrors them into the data and conversation layers. The other workspace
 * hooks consume its outputs, so it runs first.
 */
export function useWorkspaceSession({ projectId: routeProjectId }: { projectId?: ProjectId }) {
	const route = useWorkspaceRoute();
	const { rememberProject } = useLastProjectHint();
	const { data: projectsData } = useChatProjects();
	const activeProjectId = routeProjectId ?? projectsData?.projects[0]?.projectId;
	const { data: modelsData } = useChatModels(activeProjectId);
	const routedRightPanel: RightPanel =
		route.panel && !isSessionView(route.panel) && route.panel !== "artifacts" ? route.panel : null;
	const shell = useChatShellState(modelsData, {
		rightPanel: routedRightPanel,
		onRightPanelChange: (panel) => {
			if (panel === "artifacts") {
				route.setWorkspaceLocation({ panel: "artifacts", tab: "artifacts" });
				return;
			}
			if (isSessionView(panel)) {
				route.setWorkspaceLocation({ panel, tab: "session" });
				return;
			}
			route.setWorkspaceLocation({ panel: panel ?? undefined, tab: route.tab });
		},
	});

	useEffect(() => {
		if (activeProjectId) rememberProject(activeProjectId);
	}, [activeProjectId, rememberProject]);

	const persistProjectHint = useCallback(
		(metadata: ChatSessionMetadata) => rememberProject(metadata.projectId),
		[rememberProject],
	);

	const openSession = useCallback(
		(sessionToOpen: Pick<ChatSessionInfo, "projectId" | "sessionId">) => {
			const destinationProjectId = sessionToOpen.projectId ?? activeProjectId;
			if (!destinationProjectId) return;
			route.openSession(destinationProjectId, sessionToOpen.sessionId);
		},
		[activeProjectId, route],
	);

	return {
		activeProjectId,
		openSession,
		persistProjectHint,
		projects: projectsData?.projects ?? [],
		route,
		shell,
	};
}
