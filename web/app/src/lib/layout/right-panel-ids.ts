import { RightPanelIdSchema } from "@prime-agent/web-protocol/fleet-contract";

/**
 * Panel ids accepted in the workspace URL.
 *
 * Derived from `RightPanelIdSchema` so the protocol schema stays the single
 * source of truth; `right-panel-ids.test.ts` asserts the derived list covers
 * every `RIGHT_PANEL_REGISTRY` key, so adding a panel without a URL entry
 * fails a check instead of silently dropping the search param.
 */
export const RIGHT_PANEL_IDS = RightPanelIdSchema.options;

/** Agent-column tabs that can be addressed in the URL. Subagent tabs are scoped and transient. */
export const WORKSPACE_TABS = ["main", "activity", "artifacts", "session"] as const;

export type WorkspacePanelId = (typeof RIGHT_PANEL_IDS)[number];
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

export function isWorkspaceTab(value: unknown): value is WorkspaceTab {
	return typeof value === "string" && (WORKSPACE_TABS as ReadonlyArray<string>).includes(value);
}
