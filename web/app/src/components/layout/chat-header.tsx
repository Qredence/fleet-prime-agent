import { useNavigate } from "@tanstack/react-router";
import { AnimatedSidebarTrigger } from "@/components/layout/animated-sidebar";
import { AgentTabBar, type AgentTabItem } from "@/features/sessions/components/agent-tab-bar";

type UseChatWorkspaceHeaderOptions = {
	activeTabId: string;
	tabs: Array<AgentTabItem>;
	onCloseTab: (tabId: string) => void;
	onNewSession: () => void;
	onSelectTab: (tabId: string) => void;
};

/**
 * Builds the chat workspace header UI and its interaction handlers.
 */
export function useChatWorkspaceHeader({
	activeTabId,
	tabs,
	onCloseTab,
	onNewSession,
	onSelectTab,
}: UseChatWorkspaceHeaderOptions) {
	// Retain the `@tanstack/react-router` runtime edge on the route entry chunk so
	// Rolldown keeps shared root/route primitives (`button`, `toast`, `ui-preferences`)
	// in separate chunks instead of merging them into `index-*.js` (see check-bundle-budget.mjs).
	void useNavigate();

	return {
		left: (
			<AnimatedSidebarTrigger
				aria-label="Toggle conversations"
				className="!size-7 border border-border/70 bg-background shadow-sm"
			>
				<span
					aria-hidden="true"
					data-icon="inline-start"
					className="block h-3.5 w-4 rounded-[3px] border border-current before:block before:h-full before:w-1 before:border-r before:border-current"
				/>
			</AnimatedSidebarTrigger>
		),
		center: (
			<AgentTabBar
				tabs={tabs}
				value={activeTabId}
				onValueChange={onSelectTab}
				onClose={onCloseTab}
				onNewSession={onNewSession}
			/>
		),
	};
}
