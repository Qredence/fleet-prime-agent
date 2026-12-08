import { expect, test, type Page, type Route } from "@playwright/test";

const PROJECT_A = {
	projectId: "proj-a",
	name: "Alpha",
	pathLabel: "/work/alpha",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-05T00:00:00.000Z",
	sessionCount: 2,
	status: "active" as const,
};

const PROJECT_B = {
	projectId: "proj-b",
	name: "Beta",
	pathLabel: "/work/beta",
	createdAt: "2026-01-01T00:00:00.000Z",
	updatedAt: "2026-01-03T00:00:00.000Z",
	sessionCount: 1,
	status: "active" as const,
};

function sessionInfo(sessionId: string, projectId: string, title: string, updatedAt: string) {
	return {
		sessionId,
		projectId,
		title,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt,
		status: "idle" as const,
		messageCount: 2,
		firstMessage: title,
	};
}

const SESSIONS = [
	sessionInfo("sess-a1", "proj-a", "Alpha one", "2026-01-02T00:00:00.000Z"),
	sessionInfo("sess-a2", "proj-a", "Alpha two", "2026-01-04T00:00:00.000Z"),
	sessionInfo("sess-b1", "proj-b", "Beta one", "2026-01-03T00:00:00.000Z"),
];

const MODELS = {
	models: [
		{
			key: "smoke/model",
			provider: "smoke",
			id: "model",
			name: "Smoke Model",
			reasoning: false,
			input: ["text"],
			available: true,
		},
	],
	selectedModelKey: "smoke/model",
	diagnostics: [],
};

const SETTINGS = {
	diagnostics: [],
	effective: {
		compaction: { enabled: true, reserveTokens: 1, keepRecentTokens: 1 },
		enableSkillCommands: true,
		extensions: [],
		followUpMode: "all",
		packages: [],
		prompts: [],
		retry: { enabled: true, maxRetries: 1, baseDelayMs: 1 },
		skills: [],
		steeringMode: "one-at-a-time",
		themes: [],
		transport: "auto",
	},
	project: {},
	projectPath: "/work/alpha",
	updateImpact: { newSessionRecommended: false, resourceReloadRequired: false },
};

type ApiCalls = {
	/** Session ids POSTed to /api/chat/resume. */
	resumes: string[];
	/** Session ids GET-loaded from /api/chat/session. */
	loads: string[];
	/** Projects POSTed to /api/chat/new. */
	created: string[];
};

/**
 * Serves the workspace collections from fixtures so a deep-link test does not
 * depend on the hermetic daemon's project registry.
 */
async function mockWorkspaceApi(
	page: Page,
	{ projects = [PROJECT_A, PROJECT_B], sessions = SESSIONS } = {},
): Promise<ApiCalls> {
	const calls: ApiCalls = { resumes: [], loads: [], created: [] };
	await page.route("**/api/**", async (route: Route) => {
		const request = route.request();
		const url = new URL(request.url());
		const path = url.pathname;
		const method = request.method();
		const json = (body: unknown) =>
			route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
		const sessionResponse = (sessionId: string, projectId?: string) => ({
			session: { sessionId, ...(projectId ? { projectId } : {}) },
			messages: [],
		});

		if (path === "/api/projects" && method === "GET") return json({ projects, sessions });
		if (path === "/api/chat/sessions" && method === "GET") {
			const projectId = url.searchParams.get("projectId");
			return json({ sessions: projectId ? sessions.filter((entry) => entry.projectId === projectId) : sessions });
		}
		if (path === "/api/chat/models" && method === "GET") return json(MODELS);
		if (path === "/api/chat/settings" && method === "GET") return json(SETTINGS);
		if (path === "/api/chat/session" && method === "GET") {
			const sessionId = url.searchParams.get("sessionId") ?? "";
			calls.loads.push(sessionId);
			return json(sessionResponse(sessionId, url.searchParams.get("projectId") ?? undefined));
		}
		if (path === "/api/chat/resume" && method === "POST") {
			const body = JSON.parse(request.postData() ?? "{}") as { sessionId?: string; projectId?: string };
			calls.resumes.push(body.sessionId ?? "");
			return json(sessionResponse(body.sessionId ?? "", body.projectId));
		}
		if (path === "/api/chat/new" && method === "POST") {
			const body = JSON.parse(request.postData() ?? "{}") as { projectId?: string };
			calls.created.push(body.projectId ?? "");
			return json(sessionResponse("sess-new", body.projectId));
		}
		if (path === "/api/chat/events") {
			return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: "" });
		}
		return route.continue();
	});
	return calls;
}

function sidebarLink(page: Page, sessionId: string) {
	return page.locator(`[data-sidebar-resource-link="session:${sessionId}"]`);
}

function composer(page: Page) {
	return page.getByRole("textbox", { name: "Prompt" });
}

const PROMPT_VISIBLE = 20_000;

test.describe("workspace routes", () => {
	test("`/` forwards to the first project's latest session and remembers the project", async ({ page }) => {
		await mockWorkspaceApi(page);
		await page.goto("/");

		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a2$/, { timeout: PROMPT_VISIBLE });
		await expect(composer(page)).toBeVisible({ timeout: PROMPT_VISIBLE });
		await expect(sidebarLink(page, "sess-a2")).toHaveAttribute("aria-current", "page");
		expect(await page.evaluate(() => localStorage.getItem("fleet-prime:v1:last-project"))).toBe("proj-a");
	});

	test("the last-project hint decides which project `/` reopens", async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("fleet-prime:v1:last-project", "proj-b"));
		await mockWorkspaceApi(page);
		await page.goto("/");

		await expect(page).toHaveURL(/\/p\/proj-b\/s\/sess-b1$/, { timeout: PROMPT_VISIBLE });
		await expect(sidebarLink(page, "sess-b1")).toHaveAttribute("aria-current", "page");
	});

	test("migrates the pre-URL session key and clears both legacy keys", async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem(
				"fleet-prime:v1:chat-session",
				JSON.stringify({ sessionId: "sess-b1", projectId: "proj-b" }),
			);
			localStorage.setItem("fleet-prime:v1:chat-sessions", JSON.stringify({ normal: null }));
		});
		await mockWorkspaceApi(page);
		await page.goto("/");

		await expect(page).toHaveURL(/\/p\/proj-b\/s\/sess-b1$/, { timeout: PROMPT_VISIBLE });
		const storage = await page.evaluate(() => ({
			lastProject: localStorage.getItem("fleet-prime:v1:last-project"),
			legacySession: localStorage.getItem("fleet-prime:v1:chat-session"),
			legacySessions: localStorage.getItem("fleet-prime:v1:chat-sessions"),
		}));
		expect(storage).toEqual({
			lastProject: "proj-b",
			legacySession: null,
			legacySessions: null,
		});
	});

	test("a deep link loads its session and a reload never creates a new one", async ({ page }) => {
		const calls = await mockWorkspaceApi(page);
		await page.goto("/p/proj-a/s/sess-a1");

		await expect(composer(page)).toBeVisible({ timeout: PROMPT_VISIBLE });
		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a1$/);
		await expect(sidebarLink(page, "sess-a1")).toHaveAttribute("aria-current", "page");
		expect(calls.loads).toContain("sess-a1");

		await page.reload();

		await expect(composer(page)).toBeVisible({ timeout: PROMPT_VISIBLE });
		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a1$/);
		await expect(sidebarLink(page, "sess-a1")).toHaveAttribute("aria-current", "page");
		expect(calls.created).toEqual([]);
	});

	test("sidebar links and browser history move between sessions", async ({ page }) => {
		const calls = await mockWorkspaceApi(page);
		await page.goto("/p/proj-a/s/sess-a1");
		await expect(composer(page)).toBeVisible({ timeout: PROMPT_VISIBLE });

		await sidebarLink(page, "sess-a2").click();
		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a2$/);
		await expect(sidebarLink(page, "sess-a2")).toHaveAttribute("aria-current", "page");
		await expect.poll(() => calls.resumes).toEqual(["sess-a2"]);

		await page.goBack();
		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a1$/);
		await expect(sidebarLink(page, "sess-a1")).toHaveAttribute("aria-current", "page");

		await page.goForward();
		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a2$/);
		await expect(sidebarLink(page, "sess-a2")).toHaveAttribute("aria-current", "page");
		expect(calls.created).toEqual([]);
	});

	test("an unknown session redirects to the project's latest session", async ({ page }) => {
		const calls = await mockWorkspaceApi(page);
		await page.goto("/p/proj-a/s/sess-gone");

		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a2$/, { timeout: PROMPT_VISIBLE });
		await expect(composer(page)).toBeVisible({ timeout: PROMPT_VISIBLE });
		expect(calls.created).toEqual([]);
	});

	test("streams a reply, edits the queue, stops a pending turn, and deletes a switched session", async ({ page }) => {
		const sessions = [...SESSIONS, sessionInfo("sess-b2", "proj-b", "Beta two", "2026-01-01T00:00:00.000Z")];
		await mockWorkspaceApi(page, { sessions });
		const sessionId = "sess-a1";
		const runId = "fixture-run";
		const id = "fixture-assistant";
		const queue = { steering: ["Run tests"], followUp: [] };
		await page.route(
			"**/api/chat/events?**",
			async (route) => {
				const url = new URL(route.request().url());
				if (url.searchParams.get("sessionId") !== sessionId) return route.fallback();
				await sessionLoaded;
				const frames = [
					{ type: "start", id, sessionId, runId },
					{ type: "delta", messageId: id, text: "Fixture reply" },
					{ type: "queue", ...queue },
				];
				await route.fulfill({
					contentType: "text/event-stream",
					body: frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""),
				});
			},
			{ times: 1 },
		);
		// The replayed frames must land after the bootstrap session GET: a late
		// load dispatches `messages/set` with this (empty) fixture session and
		// would otherwise wipe the replayed reply nondeterministically.
		let resolveSessionLoaded: () => void = () => {};
		const sessionLoaded = new Promise<void>((resolve) => {
			resolveSessionLoaded = resolve;
		});
		await page.route("**/api/chat/session**", async (route) => {
			const url = new URL(route.request().url());
			if (route.request().method() === "GET" && url.pathname === "/api/chat/session") {
				await route.fulfill({ json: { session: { sessionId, projectId: "proj-a" }, messages: [] } });
				resolveSessionLoaded();
				return;
			}
			if (route.request().method() !== "PATCH") return route.fallback();
			await route.fulfill({ json: { status: "applied", queue: { ...queue, steering: ["Run lint"] } } });
		});
		let finishPending: () => void = () => {};
		const pending = new Promise<void>((resolve) => {
			finishPending = resolve;
		});
		let aborted = false;
		await page.route("**/api/chat", async (route) => {
			await pending;
			await route.fulfill({ contentType: "application/x-ndjson", body: "" });
		});
		await page.route("**/api/chat/abort", async (route) => {
			// Count only an abort addressed at this main session: a subagent or
			// wrong-session abort must not settle the pending turn.
			const body = route.request().postDataJSON() as { sessionId?: string; childId?: string };
			if (body.sessionId === sessionId && body.childId === undefined) aborted = true;
			await route.fulfill({ json: { ok: true } });
			finishPending();
		});
		await page.route("**/api/chat/sessions**", async (route) => {
			if (route.request().method() !== "DELETE") return route.fallback();
			const { sessionId: deleted } = route.request().postDataJSON();
			const index = sessions.findIndex((session) => session.sessionId === deleted);
			if (index !== -1) sessions.splice(index, 1);
			await route.fulfill({ json: { ok: true } });
		});

		try {
			await page.goto("/p/proj-a/s/sess-a1");
			await expect(page.getByText("Fixture reply", { exact: true })).toBeVisible({ timeout: PROMPT_VISIBLE });
			await page.getByRole("button", { name: "Edit queued message: Run tests" }).click();
			await page.getByRole("textbox", { name: "Edit queued message: Run tests" }).fill("Run lint");
			const queuePatch = page.waitForRequest(
				(request) => request.method() === "PATCH" && new URL(request.url()).pathname === "/api/chat/session",
			);
			await page.getByRole("button", { name: "Save", exact: true }).click();
			expect((await queuePatch).postDataJSON()).toMatchObject({
				sessionId,
				expectedText: "Run tests",
				mutation: { type: "replace", text: "Run lint" },
			});
			await expect(page.getByRole("button", { name: "Edit queued message: Run lint" })).toBeVisible();

			await composer(page).fill("A pending fixture turn");
			await composer(page).press("Enter");
			await page.getByRole("button", { name: "Stop generating" }).click();
			await expect.poll(() => aborted).toBe(true);

			await page.getByRole("treeitem", { name: /^Beta New chat in Beta/ }).press("ArrowRight");
			await sidebarLink(page, "sess-b1").click();
			await expect(page).toHaveURL(/\/p\/proj-b\/s\/sess-b1$/);
			await sidebarLink(page, "sess-b1").hover();
			await page.getByRole("button", { name: "Actions for Beta one" }).click();
			await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
			const dialog = page.getByRole("alertdialog", { name: "Delete session?" });
			await dialog.getByRole("button", { name: "Delete", exact: true }).click();
			await expect.poll(() => sessions.some((session) => session.sessionId === "sess-b1")).toBe(false);
			await expect(sidebarLink(page, "sess-b1")).toHaveCount(0);
			await expect(page).toHaveURL(/\/p\/proj-b\/s\/sess-b2$/);
		} finally {
			finishPending();
		}
	});

	test("an unknown project offers a way back to the workspace", async ({ page }) => {
		await mockWorkspaceApi(page);
		await page.goto("/p/proj-gone");

		// Card titles render a hidden measure copy plus the visible label.
		await expect(page.getByText("Project not found", { exact: true }).filter({ visible: true })).toBeVisible({
			timeout: PROMPT_VISIBLE,
		});
		await page.getByRole("link", { name: "Back to workspace" }).click();
		await expect(page).toHaveURL(/\/p\/proj-a\/s\/sess-a2$/, { timeout: PROMPT_VISIBLE });
	});

	test("the URL owns the open panel and drops unknown panel ids", async ({ page }) => {
		await page.setViewportSize({ width: 1400, height: 900 });
		await mockWorkspaceApi(page);
		await page.goto("/p/proj-a/s/sess-a1?panel=workspace");

		const launcher = page.locator('[data-testid="right-panel-inline-launcher"]:visible');
		await expect(launcher).toHaveAttribute("data-active-panel", "workspace", { timeout: PROMPT_VISIBLE });
		await expect(page.getByTestId("pi-workspace-canvas")).toBeVisible();

		await launcher.getByRole("tab", { name: "Subagents", exact: true }).click();
		await expect(page).toHaveURL(/[?&]panel=subagents/);
		await expect(launcher).toHaveAttribute("data-active-panel", "subagents");

		await page.goto("/p/proj-a/s/sess-a1?panel=nope");
		await expect(composer(page)).toBeVisible({ timeout: PROMPT_VISIBLE });
		await expect(page.getByTestId("pi-workspace-canvas")).toHaveCount(0);
		await expect(page.getByTestId("pi-subagents-canvas")).toHaveCount(0);
	});
});
