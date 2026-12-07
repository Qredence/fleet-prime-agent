import { createFileRoute, Navigate, notFound, redirect } from "@tanstack/react-router";
import { ChatWorkspaceShell } from "@/components/layout/chat-workspace-shell";
import { WorkspacePending } from "@/features/chat/components/workspace-route-states";
import { sessionsListOptions } from "@/features/chat/hooks/chat-queries";

/**
 * Session deep link. `/p/$projectId/s/$sessionId` is the canonical workspace URL:
 * reload, Back/Forward, and shared links all resolve the same session.
 */
export const Route = createFileRoute("/p/$projectId/s/$sessionId")({
	loader: async ({ context, params }) => {
		// `fetchQuery` revalidates a stale list: a session created moments ago
		// invalidates it, and deciding "unknown session" from that snapshot would
		// bounce the redirect back to the project.
		const sessions = await context.queryClient.fetchQuery(sessionsListOptions());
		const session = sessions.find((candidate) => candidate.sessionId === params.sessionId);
		if (!session) throw notFound();
		if (session.projectId && session.projectId !== params.projectId) {
			throw redirect({
				to: "/p/$projectId/s/$sessionId",
				params: { projectId: session.projectId, sessionId: session.sessionId },
				search: true,
				replace: true,
			});
		}
		return { session };
	},
	pendingComponent: () => <WorkspacePending label="Opening session…" />,
	pendingMs: 0,
	pendingMinMs: 0,
	notFoundComponent: SessionNotFoundRedirect,
	component: SessionWorkspaceRoute,
});

function SessionWorkspaceRoute() {
	const { projectId, sessionId } = Route.useParams();
	return <ChatWorkspaceShell projectId={projectId} sessionId={sessionId} />;
}

function SessionNotFoundRedirect() {
	const { projectId } = Route.useParams();
	return <Navigate to="/p/$projectId" params={{ projectId }} search={true} replace />;
}
