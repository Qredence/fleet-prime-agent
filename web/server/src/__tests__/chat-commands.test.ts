import { beforeEach, expect, it, vi } from "vitest";
import { handleChatCommandsGet } from "../handlers/chat-commands";

const mocks = vi.hoisted(() => ({
	getSession: vi.fn(),
	resumeSessionById: vi.fn(),
	listDaemonCommands: vi.fn(),
	getResourceSnapshot: vi.fn(),
	enableSkillCommands: false,
	skills: [] as Array<{ name: string; description?: string }>,
}));
vi.mock("../singleton", () => ({ getBridge: () => ({ ...mocks, retainSession: () => () => {} }) }));
vi.mock("../prime-config", () => ({
	getPrimeConfig: () => ({
		defaultCwd: "/project",
		projectRegistry: { get: async () => ({}), cwdForProject: async () => "/project" },
		settingsFor: () => ({ getEnableSkillCommands: () => mocks.enableSkillCommands }),
		resourceLoaderFor: async () => ({
			getSkills: () => ({ skills: mocks.skills, diagnostics: [] }),
			getPrompts: () => ({ prompts: [], diagnostics: [] }),
			getExtensions: () => ({ extensions: [], errors: [] }),
		}),
	}),
}));
beforeEach(() => {
	vi.resetAllMocks();
	mocks.enableSkillCommands = false;
	mocks.skills = [];
});
const request = () => new Request("http://localhost/api/chat/commands?sessionId=session-a&projectId=project-a");
it("uses the baseline catalog for a session from another project", async () => {
	mocks.getSession.mockReturnValue({ sessionId: "session-a", projectId: "project-b" });
	const response = await handleChatCommandsGet(request());
	expect(response.status).toBe(200);
	expect((await response.json()).commands).toContainEqual(expect.objectContaining({ name: "copy" }));
	expect(mocks.listDaemonCommands).not.toHaveBeenCalled();
});
it("uses the baseline catalog after resume rejection", async () => {
	mocks.resumeSessionById.mockRejectedValue(new Error("resume failed"));
	const response = await handleChatCommandsGet(request());
	expect(response.status).toBe(200);
	expect((await response.json()).commands.length).toBeGreaterThan(0);
	expect(mocks.listDaemonCommands).not.toHaveBeenCalled();
});
it("preserves daemon commands for matching sessions and falls back on daemon failure", async () => {
	mocks.getSession.mockReturnValue({ sessionId: "session-a", projectId: "project-a" });
	mocks.listDaemonCommands.mockResolvedValueOnce([{ name: "custom", description: "Custom" }]);
	expect((await (await handleChatCommandsGet(request())).json()).commands).toContainEqual(
		expect.objectContaining({ name: "custom" }),
	);
	mocks.listDaemonCommands.mockRejectedValueOnce(new Error("offline"));
	expect((await (await handleChatCommandsGet(request())).json()).commands).toContainEqual(
		expect.objectContaining({ name: "copy" }),
	);
});
it("hides daemon skill commands when skill slash commands are off and still reports diagnostics", async () => {
	mocks.getSession.mockReturnValue({ sessionId: "session-a", projectId: "project-a" });
	mocks.listDaemonCommands.mockResolvedValue([
		{ name: "settings", description: "Open settings menu" },
		{ name: "skill:factory", description: "Bundled factory skill" },
	]);
	mocks.skills = [{ name: "loader-only", description: "From the loader" }];
	mocks.getResourceSnapshot.mockResolvedValue({
		diagnostics: {
			skills: [
				{
					type: "warning",
					message: "invalid YAML frontmatter: mapping values are not allowed",
					path: "/skills/colon/SKILL.md",
				},
			],
			prompts: [],
			themes: [],
		},
	});

	const body = await (await handleChatCommandsGet(request())).json();

	expect(body.commands.filter((command: { name: string }) => command.name.startsWith("skill:"))).toEqual([]);
	expect(body.diagnostics).toContain(
		"warning: invalid YAML frontmatter: mapping values are not allowed (/skills/colon/SKILL.md)",
	);
});
it("uses daemon skill commands and omits loader-only skills when the daemon returned a command list", async () => {
	mocks.enableSkillCommands = true;
	mocks.getSession.mockReturnValue({ sessionId: "session-a", projectId: "project-a" });
	mocks.listDaemonCommands.mockResolvedValue([
		{ name: "settings", description: "Open settings menu" },
		{ name: "skill:factory", description: "Bundled factory skill" },
	]);
	mocks.skills = [{ name: "loader-only", description: "From the loader" }];
	mocks.getResourceSnapshot.mockResolvedValue({ diagnostics: { skills: [], prompts: [], themes: [] } });

	const body = await (await handleChatCommandsGet(request())).json();

	expect(body.commands.filter((command: { name: string }) => command.name.startsWith("skill:"))).toEqual([
		{ name: "skill:factory", description: "Bundled factory skill", source: "skill", passThrough: true },
	]);
});
it("uses loader skills when skill commands are on and the daemon returned none", async () => {
	mocks.enableSkillCommands = true;
	mocks.getSession.mockReturnValue({ sessionId: "session-a", projectId: "project-a" });
	mocks.listDaemonCommands.mockResolvedValue([]);
	mocks.skills = [{ name: "loader-only", description: "From the loader" }];
	mocks.getResourceSnapshot.mockResolvedValue({ diagnostics: { skills: [], prompts: [], themes: [] } });

	const body = await (await handleChatCommandsGet(request())).json();

	expect(body.commands.filter((command: { name: string }) => command.name.startsWith("skill:"))).toEqual([
		{ name: "skill:loader-only", description: "From the loader", source: "skill", passThrough: true },
	]);
});
it("keeps the command list when the resource snapshot cannot be read", async () => {
	mocks.enableSkillCommands = true;
	mocks.getSession.mockReturnValue({ sessionId: "session-a", projectId: "project-a" });
	mocks.listDaemonCommands.mockResolvedValue([{ name: "skill:goal", description: "Goal" }]);
	mocks.getResourceSnapshot.mockRejectedValue(new Error("snapshot unavailable"));

	const body = await (await handleChatCommandsGet(request())).json();

	expect(body.commands).toContainEqual(
		expect.objectContaining({ name: "skill:goal", source: "skill", passThrough: true }),
	);
	expect(body.diagnostics).toEqual([]);
});
