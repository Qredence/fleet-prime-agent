import type { RightPanelId } from "@prime-agent/web-protocol/fleet-contract";

/**
 * Panel ids accepted in the workspace URL.
 *
 * Mirrors `RightPanelIdSchema` and the keys of `RIGHT_PANEL_REGISTRY`;
 * `right-panel-ids.test.ts` asserts all three lists stay equal, so adding a
 * panel without a URL entry fails a check instead of silently dropping the
 * search param.
 */
export const RIGHT_PANEL_IDS = [
	"resources",
	"workspace",
	"artifacts",
	"repl",
	"subagents",
	"session-insights",
	"session-tree",
	"dashboards",
] as const satisfies ReadonlyArray<RightPanelId>;

/** Agent-column tabs that can be addressed in the URL. Subagent tabs are scoped and transient. */
export const WORKSPACE_TABS = ["main", "activity", "artifacts", "session"] as const;

export type WorkspacePanelId = (typeof RIGHT_PANEL_IDS)[number];
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

export function isWorkspacePanelId(value: unknown): value is WorkspacePanelId {
	return typeof value === "string" && (RIGHT_PANEL_IDS as ReadonlyArray<string>).includes(value);
}

export function isWorkspaceTab(value: unknown): value is WorkspaceTab {
	return typeof value === "string" && (WORKSPACE_TABS as ReadonlyArray<string>).includes(value);
}
