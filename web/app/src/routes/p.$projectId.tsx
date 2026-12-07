import { createFileRoute, notFound, Outlet } from "@tanstack/react-router";
import {
	modelsOptions,
	projectsListOptions,
	sessionsListOptions,
	settingsOptions,
} from "@/features/chat/hooks/chat-queries";
import {
	WorkspacePending,
	WorkspaceProjectNotFound,
	WorkspaceRouteError,
} from "@/features/chat/components/workspace-route-states";

/**
 * Project workspace layout.
 *
 * The loader is the only place that reads server collections for a workspace
 * route: projects, sessions, models, and settings are cached by TanStack Query
 * before the shell mounts, and an unknown project stops the match here.
 *
 * `ssr: false` keeps the loader on the client. The chat client speaks to the
 * local Fleet server over relative `/api` URLs, which the server render has no
 * origin for; the workspace is client-rendered exactly like its data.
 */
export const Route = createFileRoute("/p/$projectId")({
	ssr: false,
	loader: async ({ context, params }) => {
		// `fetchQuery` revalidates stale collections, unlike the cached-only
		// `ensureQueryData`. A project or session created moments ago invalidates
		// these lists, and deciding "unknown" from that snapshot would bounce.
		const [projects] = await Promise.all([
			context.queryClient.fetchQuery(projectsListOptions()),
			context.queryClient.fetchQuery(sessionsListOptions()),
			context.queryClient.fetchQuery(modelsOptions(params.projectId)),
			context.queryClient.fetchQuery(settingsOptions(params.projectId)),
		]);
		const project = projects.projects.find((candidate) => candidate.projectId === params.projectId);
		if (!project) throw notFound();
		return { project };
	},
	pendingComponent: () => <WorkspacePending />,
	pendingMs: 0,
	pendingMinMs: 0,
	errorComponent: WorkspaceRouteError,
	notFoundComponent: WorkspaceProjectNotFound,
	component: WorkspaceLayout,
});

function WorkspaceLayout() {
	return <Outlet />;
}
