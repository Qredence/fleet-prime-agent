import type { Page } from "@playwright/test";

/**
 * Workspace fixtures for browser tests.
 *
 * Workspace routes resolve their project and session through the loader, so a
 * test that fakes a chat session must also serve that session from
 * `/api/chat/sessions`. Only the session list is faked: the project is the one
 * the hermetic daemon registered, so project-scoped endpoints (models,
 * settings, resources, workspace) keep answering from real state.
 */
type WorkspaceSessionFixture = {
	createdAt: string;
	firstMessage: string;
	messageCount: number;
	projectId: string;
	sessionId: string;
	status: "idle" | "running" | "interrupted" | "failed";
	title: string;
	updatedAt: string;
};

export type WorkspaceFixture = {
	addSession: (sessionId: string) => void;
	projectId: string;
	sessions: WorkspaceSessionFixture[];
};

const FIXED_TIME = "2026-01-01T00:00:00.000Z";

export function createWorkspaceFixture(sessionIds: readonly string[] = []): WorkspaceFixture {
	const fixture: WorkspaceFixture = {
		projectId: "",
		sessions: [],
		addSession: (sessionId: string) => {
			if (fixture.sessions.some((session) => session.sessionId === sessionId)) return;
			fixture.sessions.push({
				createdAt: FIXED_TIME,
				firstMessage: sessionId,
				messageCount: 0,
				projectId: fixture.projectId,
				sessionId,
				status: "idle",
				title: sessionId,
				updatedAt: FIXED_TIME,
			});
		},
	};
	for (const sessionId of sessionIds) fixture.addSession(sessionId);
	return fixture;
}

const SESSIONS_PATH = /\/api\/chat\/sessions(?:\?|$)/;

/**
 * Serves `/api/chat/sessions`, `/api/chat/session`, and `/api/chat/events` from
 * the fixture. Register this after any broader `/api/chat` handler: Playwright
 * runs the most recently registered matching route first.
 *
 * The session list alone is not enough: a workspace route loads the session it
 * names, so a faked list without a matching transcript makes the app treat the
 * session as unknown and create a replacement.
 */
export async function mockWorkspaceCollections(page: Page, fixture: WorkspaceFixture): Promise<WorkspaceFixture> {
	const response = await page.request.get("/api/projects");
	const body = (await response.json()) as { projects: Array<{ projectId: string }> };
	const project = body.projects[0];
	if (!project) throw new Error("the hermetic dev server registered no project to scope the fixture to");
	fixture.projectId = project.projectId;
	for (const session of fixture.sessions) session.projectId = project.projectId;

	const fixtureSession = (sessionId: string | null) =>
		sessionId ? fixture.sessions.find((session) => session.sessionId === sessionId) : undefined;

	await page.route(SESSIONS_PATH, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const projectId = new URL(route.request().url()).searchParams.get("projectId");
		const sessions = projectId
			? fixture.sessions.filter((session) => session.projectId === projectId)
			: fixture.sessions;
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ sessions }),
		});
	});

	await page.route(/\/api\/chat\/session(?:\?|$)/, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		const session = fixtureSession(new URL(route.request().url()).searchParams.get("sessionId"));
		if (!session) return route.fallback();
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				session: { projectId: session.projectId, sessionId: session.sessionId },
				messages: [],
			}),
		});
	});

	await page.route(/\/api\/chat\/events(?:\?|$)/, async (route) => {
		const session = fixtureSession(new URL(route.request().url()).searchParams.get("sessionId"));
		if (!session) return route.fallback();
		await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "" });
	});
	return fixture;
}
