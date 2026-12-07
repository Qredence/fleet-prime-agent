import type { ProjectSummary } from "@prime-agent/web-protocol";
import { describe, expect, it } from "vitest";
import { pickStartupProject, projectWorkspacePath, sessionWorkspacePath } from "@/features/chat/lib/workspace-url";

function project(projectId: string): ProjectSummary {
	return {
		projectId,
		name: projectId,
		pathLabel: `/work/${projectId}`,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		sessionCount: 0,
		status: "active",
	};
}

describe("workspace route paths", () => {
	it("builds a project path", () => {
		expect(projectWorkspacePath("proj-1")).toBe("/p/proj-1");
	});

	it("builds a session path under its project", () => {
		expect(sessionWorkspacePath("proj-1", "sess-1")).toBe("/p/proj-1/s/sess-1");
	});

	it("escapes ids that are not URL safe", () => {
		expect(projectWorkspacePath("a/b")).toBe("/p/a%2Fb");
		expect(sessionWorkspacePath("a/b", "c d")).toBe("/p/a%2Fb/s/c%20d");
	});
});

describe("pickStartupProject", () => {
	it("returns undefined when no project is loaded", () => {
		expect(pickStartupProject(undefined, "proj-1")).toBeUndefined();
		expect(pickStartupProject([], "proj-1")).toBeUndefined();
	});

	it("prefers the last used project", () => {
		expect(pickStartupProject([project("a"), project("b")], "b")?.projectId).toBe("b");
	});

	it("falls back to the first project when the last one is gone", () => {
		expect(pickStartupProject([project("a"), project("b")], "deleted")?.projectId).toBe("a");
	});

	it("falls back to the first project without a hint", () => {
		expect(pickStartupProject([project("a"), project("b")], undefined)?.projectId).toBe("a");
	});
});
