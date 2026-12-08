import type { PrimeAgentRlmChild, PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import type { ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import { useEffect, useReducer } from "react";
import { type ChatClient, chatClient } from "@/features/chat/lib/chat-client";
import { normalizeSessionLabel } from "@/features/chat/lib/chat-helpers";
import { isWorkspaceTab } from "@/lib/layout/right-panel-ids";
import { orderedRlmChildren } from "@/features/chat/lib/subagent-utils";
import { useSubagentChat } from "@/features/chat/hooks/use-subagent-chat";
import type { AgentTabItem } from "@/features/sessions/components/agent-tab-bar";
import {
	INITIAL_AGENT_TAB_SCOPE_STATE,
	reduceAgentTabScope,
	visibleAgentTabScope,
} from "@/features/sessions/lib/agent-tab-state";

/**
 * Derives a display label for a subagent child.
 *
 * @param child - The subagent child whose session name or fallback label is used
 * @returns The normalized child label, or `Subagent` when no label is available
 */
function childLabel(child: PrimeAgentRlmChild): string {
	return normalizeSessionLabel(child.sessionName?.trim() || child.label) || "Subagent";
}

/**
 * Manages the main-agent and subagent tabs for an agent session.
 *
 * @param activeProjectId - The project whose agent tabs are managed
 * @param loadSubagentSession - Loads a subagent conversation
 * @param presentation - Session data used to build the subagent tabs
 * @param rootSessionId - The root session associated with the tabs
 * @param client - The chat client used to load subagent conversations
 * @returns The active tab, tab controls, available tabs, selected subagent, and its conversation state
 */
export function useAgentTabs({
	activeProjectId,
	loadSubagentSession,
	presentation,
	rootSessionId,
	client = chatClient,
}: {
	activeProjectId?: ProjectId;
	loadSubagentSession: ChatClient["loadSubagentSession"];
	presentation: PrimeAgentSessionPresentation;
	rootSessionId?: string;
	client?: ChatClient;
}) {
	const scopeKey = `${activeProjectId ?? ""}:${rootSessionId ?? ""}`;
	const [tabScope, dispatchTabScope] = useReducer(reduceAgentTabScope, INITIAL_AGENT_TAB_SCOPE_STATE);
	useEffect(() => {
		dispatchTabScope({ type: "scope", scopeKey });
	}, [scopeKey]);
	const { dismissedChildIds, selectedTabId } = visibleAgentTabScope(tabScope, scopeKey);
	const orderedChildren = orderedRlmChildren(presentation.rlmChildren, presentation.rlmTree);

	const tabs: Array<AgentTabItem> = [
		{ id: "main", label: "Main agent", kind: "main" },
		{ id: "activity", label: "Activity", kind: "activity" },
		{ id: "artifacts", label: "Artifacts", kind: "artifacts" },
		{ id: "session", label: "Session", kind: "session" },
		...orderedChildren
			.filter((child) => !dismissedChildIds.has(child.id))
			.map((child) => ({
				id: child.id,
				label: childLabel(child),
				kind: "subagent" as const,
				status: child.status,
			})),
	];

	const activeTabId = tabs.some((tab) => tab.id === selectedTabId) ? selectedTabId : "main";
	const selectedChild = orderedChildren.find((child) => child.id === activeTabId);

	const selectTab = (tabId: string) => {
		// Fixed agent-column tabs are exactly the URL-addressable workspace tabs;
		// one list so adding a tab cannot desynchronize the two checks.
		const fixed = isWorkspaceTab(tabId);
		if (!fixed && !orderedChildren.some((child) => child.id === tabId)) return;
		if (!fixed) {
			dispatchTabScope({ type: "restore", scopeKey, tabId });
		}
		dispatchTabScope({ type: "select", scopeKey, tabId });
	};

	const closeTab = (tabId: string) => {
		if (tabId === "main" || !orderedChildren.some((child) => child.id === tabId)) return;
		dispatchTabScope({ type: "dismiss", scopeKey, tabId });
	};

	const openChildTab = (childId: string) => selectTab(childId);
	const childConversation = useSubagentChat({
		client,
		child: selectedChild,
		enabled: activeTabId !== "main" && !!selectedChild,
		loadSession: loadSubagentSession,
		parentSessionId: rootSessionId,
	});

	return {
		activeTabId,
		closeTab,
		conversation: childConversation,
		openChildTab,
		selectedChild,
		selectTab,
		tabs,
	};
}
