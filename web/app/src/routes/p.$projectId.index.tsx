import type { ChatSessionInfo } from "@prime-agent/web-protocol/chat-protocol";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { WorkspacePending, WorkspaceRouteError } from "@/features/chat/components/workspace-route-states";
import { chatQueryKeys, sessionsListOptions } from "@/features/chat/hooks/chat-queries";
import { chatClient } from "@/features/chat/lib/chat-client";

/**
 * `/p/$projectId` opens the project's most recent session, or creates the
 * project's first session. The resolved session replaces this entry in history
 * so Back never lands on an empty project index.
 */
export const Route = createFileRoute("/p/$projectId/")({
	component: ProjectWorkspaceIndex,
});

function latestProjectSession(
	sessions: ReadonlyArray<ChatSessionInfo> | undefined,
	projectId: string,
): ChatSessionInfo | undefined {
	if (!sessions) return undefined;
	return sessions
		.filter((session) => session.projectId === projectId)
		.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
}

function ProjectWorkspaceIndex() {
	const { projectId } = Route.useParams();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { data: sessions } = useQuery(sessionsListOptions());
	const [error, setError] = useState<Error | null>(null);
	const reachingSessionRef = useRef(false);
	const creatingSessionRef = useRef(false);

	useEffect(() => {
		if (reachingSessionRef.current) return;
		const latest = latestProjectSession(sessions, projectId);
		if (latest) {
			reachingSessionRef.current = true;
			void navigate({
				to: "/p/$projectId/s/$sessionId",
				params: { projectId, sessionId: latest.sessionId },
				search: true,
				replace: true,
			});
			return;
		}
		if (!sessions || creatingSessionRef.current) return;
		creatingSessionRef.current = true;
		void chatClient
			.createSession(projectId)
			.then((result) => {
				const sessionId = result.session.sessionId;
				if (!sessionId) throw new Error("The server did not return a session id.");
				void queryClient.invalidateQueries({ queryKey: chatQueryKeys.sessions.all });
				void queryClient.invalidateQueries({ queryKey: chatQueryKeys.projects.list });
				reachingSessionRef.current = true;
				void navigate({
					to: "/p/$projectId/s/$sessionId",
					params: { projectId, sessionId },
					search: true,
					replace: true,
				});
			})
			.catch((cause: unknown) => {
				creatingSessionRef.current = false;
				setError(cause instanceof Error ? cause : new Error(String(cause)));
			});
	}, [navigate, projectId, queryClient, sessions]);

	if (error) {
		return (
			<WorkspaceRouteError
				error={error}
				reset={() => {
					setError(null);
					reachingSessionRef.current = false;
				}}
			/>
		);
	}
	return <WorkspacePending label="Opening project…" />;
}
