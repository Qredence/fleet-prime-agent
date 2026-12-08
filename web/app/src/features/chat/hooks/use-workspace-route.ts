import type { ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import { useNavigate, useSearch } from "@tanstack/react-router";
import type { WorkspacePanelId, WorkspaceTab } from "@/lib/layout/right-panel-ids";

type NavigateOptions = {
	replace?: boolean;
	/** Drop `panel`/`tab` so the destination opens on the main chat column. */
	resetSearch?: boolean;
};

export type WorkspaceRouteApi = {
	/** Panel (or chat-column view) from the URL. */
	panel: WorkspacePanelId | undefined;
	/** Fixed agent-column tab from the URL. */
	tab: WorkspaceTab | undefined;
	/** Rewrites `panel`/`tab` in place without adding a history entry. */
	setWorkspaceLocation: (next: { panel?: WorkspacePanelId; tab?: WorkspaceTab }) => void;
	openProject: (projectId: ProjectId, options?: NavigateOptions) => void;
	openSession: (projectId: ProjectId, sessionId: string, options?: NavigateOptions) => void;
	openHome: (options?: NavigateOptions) => void;
};

/**
 * The workspace URL is the source of truth for project, session, panel, and
 * tab selection. This adapter keeps navigation and search rewriting in one
 * place so hooks and components never build URLs by hand.
 *
 * The returned object is rebuilt on every render; its consumers are already
 * re-created each render through `selectTab`, and the React Compiler covers the
 * rest, so there is nothing here worth memoizing by hand.
 */
export function useWorkspaceRoute(): WorkspaceRouteApi {
	const navigate = useNavigate();
	const search = useSearch({ strict: false });

	return {
		panel: search.panel,
		tab: search.tab,
		setWorkspaceLocation(next) {
			const panel = "panel" in next ? next.panel : search.panel;
			const tab = "tab" in next ? next.tab : search.tab;
			if (panel === search.panel && tab === search.tab) return;
			const nextSearch: { panel?: WorkspacePanelId; tab?: WorkspaceTab } = {};
			if (panel) nextSearch.panel = panel;
			if (tab) nextSearch.tab = tab;
			void navigate({ to: ".", search: nextSearch, replace: true, resetScroll: false });
		},
		openProject(projectId, options) {
			void navigate({
				to: "/p/$projectId",
				params: { projectId },
				search: true,
				replace: options?.replace ?? false,
			});
		},
		openSession(projectId, sessionId, options) {
			void navigate({
				to: "/p/$projectId/s/$sessionId",
				params: { projectId, sessionId },
				search: options?.resetSearch ? {} : true,
				replace: options?.replace ?? false,
			});
		},
		openHome(options) {
			void navigate({ to: "/", search: true, replace: options?.replace ?? false });
		},
	};
}
