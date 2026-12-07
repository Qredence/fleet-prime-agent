import type { ProjectSummary } from "@prime-agent/web-protocol";

/** Route path for a project workspace. Mirrors `src/routes/p.$projectId.tsx`. */
export function projectWorkspacePath(projectId: string): string {
	return `/p/${encodeURIComponent(projectId)}`;
}

/** Route path for a session deep link. Mirrors `src/routes/p.$projectId.s.$sessionId.tsx`. */
export function sessionWorkspacePath(projectId: string, sessionId: string): string {
	return `${projectWorkspacePath(projectId)}/s/${encodeURIComponent(sessionId)}`;
}

/**
 * Picks the project `/` should open: the last used project when it still
 * exists, otherwise the first project the server lists.
 */
export function pickStartupProject(
	projects: ReadonlyArray<ProjectSummary> | undefined,
	lastProjectId: string | undefined,
): ProjectSummary | undefined {
	if (!projects || projects.length === 0) return undefined;
	if (lastProjectId) {
		const last = projects.find((project) => project.projectId === lastProjectId);
		if (last) return last;
	}
	return projects[0];
}
