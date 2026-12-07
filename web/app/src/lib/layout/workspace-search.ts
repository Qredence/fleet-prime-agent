import { z } from "zod/v4";
import { RIGHT_PANEL_IDS, WORKSPACE_TABS } from "@/lib/layout/right-panel-ids";

/**
 * Workspace URL search params.
 *
 * Values are validated against the panel and tab registries. Unknown values are
 * dropped instead of failing the navigation so a stale or hand-edited link still
 * opens the workspace.
 */
export const workspaceSearchSchema = z.object({
	panel: z.enum(RIGHT_PANEL_IDS).optional().catch(undefined),
	tab: z.enum(WORKSPACE_TABS).optional().catch(undefined),
});
