import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { ChatWorkspaceShell } from "@/components/layout/chat-workspace-shell";
import { WorkspacePending, WorkspaceRouteError } from "@/features/chat/components/workspace-route-states";
import { useChatProjects } from "@/features/chat/hooks/chat-queries";
import { readLastProjectId } from "@/features/chat/hooks/use-last-project";
import { pickStartupProject } from "@/features/chat/lib/workspace-url";

export const Route = createFileRoute("/")({
	component: WorkspaceHome,
});

/**
 * Entry route. Session and project selection live in the URL, so `/` only
 * resolves the startup project and forwards to its workspace. With no projects
 * yet, the workspace stays here and shows the add-project state.
 */
function WorkspaceHome() {
	const navigate = useNavigate();
	const { data: projects, error, refetch } = useChatProjects();
	const startupProjectId = projects
		? pickStartupProject(projects.projects, readLastProjectId())?.projectId
		: undefined;

	useEffect(() => {
		if (!startupProjectId) return;
		void navigate({ to: "/p/$projectId", params: { projectId: startupProjectId }, replace: true });
	}, [navigate, startupProjectId]);

	// The workspace routes pair their loaders with the error card; the home
	// query is this route's loader, so a failed lookup must settle here too
	// instead of leaving the pending surface up forever.
	if (error) return <WorkspaceRouteError error={error} reset={() => void refetch()} />;
	if (projects && projects.projects.length === 0) return <ChatWorkspaceShell />;
	return <WorkspacePending label="Opening workspace…" />;
}
