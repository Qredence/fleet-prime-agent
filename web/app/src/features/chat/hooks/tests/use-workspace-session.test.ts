import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { project, harness, useWorkspaceFixture } from "@/features/chat/hooks/tests/workspace-fixture";

describe("route-selected project", () => {
	it("uses the route project instead of the first project", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };

		const { result } = renderHook(() => useWorkspaceFixture({ projectId: "project-b" }));

		expect(result.current.session.activeProjectId).toBe("project-b");
		expect(harness.piChatCalls.at(-1)?.options.projectId).toBe("project-b");
	});

	it("falls back to the first project when the route has none yet", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.session.activeProjectId).toBe("project-a");
	});

	it("leaves the project unset when there is no route project and no project list", () => {
		harness.projectsData = { projects: [] };

		const { result } = renderHook(() => useWorkspaceFixture());

		expect(result.current.session.activeProjectId).toBeUndefined();
	});

	it("remembers the active project for the `/` redirect", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha")] };

		renderHook(() => useWorkspaceFixture({ projectId: "project-a" }));

		expect(harness.rememberProject).toHaveBeenCalledWith("project-a");
	});

	it("re-scopes the chat session when the route project changes", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };

		const { rerender, result } = renderHook(
			({ projectId }: { projectId: string }) => useWorkspaceFixture({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);
		expect(result.current.session.activeProjectId).toBe("project-a");
		expect(harness.piChatCalls.at(-1)?.options.projectId).toBe("project-a");

		rerender({ projectId: "project-b" });

		expect(result.current.session.activeProjectId).toBe("project-b");
		// The chat session is re-scoped, which is what makes a project switch reset
		// the conversation rather than continue the previous project's session.
		expect(harness.piChatCalls.at(-1)?.options.projectId).toBe("project-b");
	});
});
