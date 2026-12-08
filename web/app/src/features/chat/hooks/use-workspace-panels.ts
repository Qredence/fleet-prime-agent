import type { OpenPanelAction, ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runWorkspaceAction } from "@/features/chat/lib/chat-error-notify";
import { useChatWorkspaceActions } from "@/features/chat/hooks/use-chat-workspace-actions";
import { useWorkspaceTree } from "@/features/chat/hooks/chat-queries";
import type { useChatWorkspaceComposerState } from "@/features/chat/hooks/chat-input-bar-props";
import type { WorkspaceConversation } from "@/features/chat/hooks/use-conversation";
import type { WorkspaceSession } from "@/features/chat/hooks/use-workspace-session";
import { useThrottledWhileLive } from "@/features/chat/hooks/use-throttled-transcript-summary";
import { getResourceGroups } from "@/features/workspace/lib/resource-helpers";
import { loadWorkspaceFile } from "@/features/workspace/lib/workspace-file";
import { useChatWorkspaceHeader } from "@/components/layout/chat-header";
import { isChatColumnPanel, isSessionView, type SessionView } from "@/components/layout/right-panel-registry";
import type { RightPanelData, WorkspacePanelData } from "@/components/layout/right-panel-data";
import { useSessionTree } from "@/features/sessions/hooks/use-session-tree";
import type { RightPanel } from "@/lib/layout/canvas-utils";
import { isWorkspaceTab } from "@/lib/layout/right-panel-ids";
import { notify } from "@/lib/notify";

/** The composer-local state the panels read (chat mode) and whose setters the workspace actions clear. */
type WorkspaceComposerPanelState = Pick<
	ReturnType<typeof useChatWorkspaceComposerState>,
	"chatMode" | "setUploadedAttachments" | "setWorkspaceAttachments"
>;

export type WorkspacePanels = ReturnType<typeof useWorkspacePanels>;

/**
 * Owns workspace actions (sessions, projects, attachments) and everything the
 * URL mirrors: panel and chat-column tab routing, the session tree, the
 * right-panel and workspace panel data, and the workspace chrome.
 *
 * It consumes the session and conversation hooks and runs after both. The
 * URL is authoritative for panel, tab, and session selection; Back/Forward
 * and deep links are resumed exactly once through the route-sync effect.
 */
export function useWorkspacePanels({
	session,
	conversation,
	composerState,
	projectId: routeProjectId,
	sessionId: routeSessionId,
}: {
	session: WorkspaceSession;
	conversation: WorkspaceConversation;
	composerState: WorkspaceComposerPanelState;
	projectId?: ProjectId;
	sessionId?: string;
}) {
	const { activeProjectId, route, shell } = session;
	const { setRightPanel, openPanelAction, openArtifact } = shell;
	const { agentTabs, getSessionMetadata, messages, presentation, sessionMetadata, status } = conversation;
	const { activeTabId, selectTab } = agentTabs;
	const routedSessionView = isSessionView(route.panel) ? route.panel : undefined;
	// Reading the URL is not enough while the session column is closed, so the
	// last view the user chose stays selected for the next time it opens.
	const [lastSessionView, setLastSessionView] = useState<SessionView>("session-insights");
	const sessionView: SessionView = routedSessionView ?? lastSessionView;

	const {
		addWorkspaceAttachment,
		browseProjectDirectories,
		clearUploadedAttachments,
		clearWorkspaceAttachments,
		createProject,
		deleteSessionForWorkspace,
		handleAttach,
		removeUploadedAttachment,
		removeWorkspaceAttachment,
		renameProject,
		restoreAttachments,
		resumeSessionForWorkspace,
		resumeSessionForWorkspaceWithResult,
		selectProject,
		startNewSessionForWorkspace,
		startNewSessionInProject,
		unregisterProject,
	} = useChatWorkspaceActions({
		activeProjectId,
		deleteSession: conversation.deleteSession,
		getSessionMetadata,
		navigate: route,
		resumeSession: conversation.resumeSession,
		sessions: conversation.sessions,
		setSelectedWorkspacePath: shell.setSelectedWorkspacePath,
		setUploadedAttachments: composerState.setUploadedAttachments,
		setWorkspaceAttachments: composerState.setWorkspaceAttachments,
		startNewSession: conversation.startNewSession,
	});

	// The URL is authoritative. When Back/Forward or a deep link selects a
	// different session, resume exactly once; a route that already matches the
	// live session is never re-POSTed.
	const routeSyncRef = useRef<string | undefined>(routeSessionId);
	useEffect(() => {
		if (!routeProjectId || !routeSessionId) return;
		if (routeSessionId === sessionMetadata.sessionId) {
			routeSyncRef.current = routeSessionId;
			return;
		}
		if (routeSyncRef.current === routeSessionId) return;
		routeSyncRef.current = routeSessionId;
		void resumeSessionForWorkspaceWithResult({ sessionId: routeSessionId, projectId: routeProjectId });
	}, [routeProjectId, routeSessionId, resumeSessionForWorkspaceWithResult, sessionMetadata.sessionId]);

	const selectColumnTab = useCallback(
		(tabId: string) => {
			selectTab(tabId);
			let panel = route.panel;
			if (tabId === "artifacts") panel = "artifacts";
			else if (tabId === "session") panel = sessionView;
			else if (panel && isChatColumnPanel(panel)) panel = undefined;
			route.setWorkspaceLocation({ panel, tab: isWorkspaceTab(tabId) ? tabId : undefined });
		},
		[route, selectTab, sessionView],
	);
	const routePanel = useCallback(
		(panel: RightPanel) => {
			if (panel === "artifacts") {
				selectColumnTab("artifacts");
				return;
			}
			if (isSessionView(panel)) {
				selectTab("session");
				setLastSessionView(panel);
				route.setWorkspaceLocation({ panel, tab: "session" });
				return;
			}
			setRightPanel(panel);
		},
		[route, selectColumnTab, selectTab, setRightPanel],
	);
	const setSessionView = useCallback(
		(view: SessionView) => {
			selectTab("session");
			setLastSessionView(view);
			route.setWorkspaceLocation({ panel: view, tab: "session" });
		},
		[route, selectTab],
	);
	const toggleChatTab = useCallback(
		(target: "artifacts" | "resources") => {
			if (target === "artifacts") {
				if (activeTabId === "artifacts") {
					selectColumnTab("main");
					return;
				}
				routePanel("artifacts");
				return;
			}
			if (activeTabId === "session" && sessionView === "resources") {
				selectColumnTab("main");
				return;
			}
			routePanel("resources");
		},
		[activeTabId, routePanel, selectColumnTab, sessionView],
	);
	// Back/Forward and `resetSearch` navigations change the panel or tab without
	// going through the chrome handlers above; mirror the URL into the agent-tab
	// scope once, including dropping back to the main column when the URL itself
	// stops addressing a chat-column view (a new session, for example).
	const routedSearchRef = useRef<{ panel?: string; tab?: string }>({});
	useEffect(() => {
		const previousSearch = routedSearchRef.current;
		const searchChanged = previousSearch.panel !== route.panel || previousSearch.tab !== route.tab;
		routedSearchRef.current = { panel: route.panel, tab: route.tab };
		const routedTab = route.tab;
		if (routedTab) {
			if (routedTab !== activeTabId) selectTab(routedTab);
			return;
		}
		if (route.panel === "artifacts") {
			if (activeTabId !== "artifacts") selectTab("artifacts");
			return;
		}
		if (isSessionView(route.panel ?? null)) {
			if (activeTabId !== "session") selectTab("session");
			return;
		}
		// A tab selected in this render has not reached the URL yet; only a real
		// URL change may pull the column back to the main chat.
		if (searchChanged && isWorkspaceTab(activeTabId) && activeTabId !== "main") selectTab("main");
	}, [activeTabId, route.panel, route.tab, selectTab]);
	const dispatchPanelAction = useCallback(
		(action: Parameters<typeof openPanelAction>[0]) => {
			const panel = action.panel === "artifacts" && action.relativePath ? "workspace" : action.panel;
			if (panel === "artifacts" || isSessionView(panel)) {
				routePanel(panel);
				if (action.focus) {
					const target = panel === "artifacts" ? "chat-column-artifacts" : "chat-column-session";
					window.requestAnimationFrame(() => {
						document
							.querySelector<HTMLElement>(`[data-fleet-column-panel-focus="${target}"]`)
							?.focus({ preventScroll: true });
					});
				}
				return;
			}
			openPanelAction(action);
		},
		[routePanel, openPanelAction],
	);
	const openProjectPanelAction = useCallback(
		(action: Parameters<typeof openPanelAction>[0]) => {
			if (action.projectId && action.projectId !== activeProjectId) {
				notify.error("This panel action targets a different project.");
				return;
			}
			dispatchPanelAction(action);
		},
		[activeProjectId, dispatchPanelAction],
	);
	const sidebarPanelRequest = useRef(0);
	const pendingSidebarPanelRef = useRef<{ action: OpenPanelAction; request: number } | null>(null);
	const openSidebarPanelAction = useCallback(
		(action: Parameters<typeof openPanelAction>[0]) => {
			const request = ++sidebarPanelRequest.current;
			pendingSidebarPanelRef.current = null;
			if (!action.projectId || action.projectId === activeProjectId) {
				dispatchPanelAction(action);
				return;
			}
			// Navigating changes the project; apply the panel action once the new
			// project (and its session) is live instead of racing the switch.
			pendingSidebarPanelRef.current = { action, request };
			void selectProject(action.projectId);
		},
		[activeProjectId, dispatchPanelAction, selectProject],
	);
	useEffect(() => {
		const pending = pendingSidebarPanelRef.current;
		if (!pending || pending.request !== sidebarPanelRequest.current) return;
		if (activeProjectId !== pending.action.projectId || !sessionMetadata.sessionId) return;
		const frame = window.requestAnimationFrame(() => {
			if (pending.request !== sidebarPanelRequest.current) return;
			sidebarPanelRequest.current++;
			pendingSidebarPanelRef.current = null;
			dispatchPanelAction(pending.action);
		});
		return () => window.cancelAnimationFrame(frame);
	}, [activeProjectId, dispatchPanelAction, sessionMetadata.sessionId]);
	const selectSidebarProject = useCallback(
		async (projectId: ProjectId) => {
			sidebarPanelRequest.current++;
			pendingSidebarPanelRef.current = null;
			await selectProject(projectId);
		},
		[selectProject],
	);
	const openArtifactInColumn = useCallback(
		(artifactId: string, target: Parameters<typeof openArtifact>[1] = "artifacts") => {
			openArtifact(artifactId, target);
			if (target === "artifacts") routePanel("artifacts");
		},
		[routePanel, openArtifact],
	);
	const sessionTree = useSessionTree({
		sessionMetadata: {
			sessionId: sessionMetadata.sessionId,
			projectId: sessionMetadata.projectId ?? activeProjectId,
		},
		status,
		resumeSession: resumeSessionForWorkspaceWithResult,
		rightPanel: activeTabId === "session" && sessionView === "session-tree" ? "session-tree" : shell.rightPanel,
	});
	const [transcriptReveal, setTranscriptReveal] = useState<{
		sessionId: string | undefined;
		messageId: string;
		requestId: number;
	}>();
	const selectedTreeMessageId = sessionTree.highlightedTranscriptMessageId;
	const canViewTreeMessage =
		!!selectedTreeMessageId &&
		messages.some(
			(message) => message.id === selectedTreeMessageId && (message.role === "user" || message.role === "assistant"),
		);
	const viewSessionTreeMessage = () => {
		if (!selectedTreeMessageId || !canViewTreeMessage) return;
		setTranscriptReveal((previous) => ({
			sessionId: sessionMetadata.sessionId,
			messageId: selectedTreeMessageId,
			requestId: (previous?.requestId ?? 0) + 1,
		}));
		selectColumnTab("main");
	};

	const shouldLoadWorkspaceTree =
		shell.rightPanel === "workspace" ||
		shell.rightPanel === "resources" ||
		(activeTabId === "session" && sessionView === "resources");
	const {
		data: workspaceData,
		isLoading: workspaceLoading,
		error: workspaceError,
		refetch: refetchWorkspace,
	} = useWorkspaceTree(activeProjectId, { enabled: shouldLoadWorkspaceTree });
	const workspaceTree = workspaceData ?? null;

	const artifactBadge = useMemo(() => {
		const openUIArtifacts = conversation.artifactRuns
			.flatMap((run) => run.artifacts)
			.filter((artifact) => artifact.kind === "openui-html").length;
		const total = conversation.transcriptSummary.openUIBlocks.length + openUIArtifacts;
		return total > 0 ? total : undefined;
	}, [conversation.artifactRuns, conversation.transcriptSummary]);
	const resourceBadge = useMemo(() => {
		const total = getResourceGroups(conversation.resources, workspaceTree).reduce(
			(count, group) => count + group.items.length,
			0,
		);
		return total > 0 ? total : undefined;
	}, [conversation.resources, workspaceTree]);
	const headerTabs = useMemo(
		() =>
			agentTabs.tabs.map((tab) => {
				if (tab.kind === "artifacts") return artifactBadge === undefined ? tab : { ...tab, badge: artifactBadge };
				if (tab.kind === "session") return resourceBadge === undefined ? tab : { ...tab, badge: resourceBadge };
				return tab;
			}),
		[agentTabs.tabs, artifactBadge, resourceBadge],
	);
	const header = useChatWorkspaceHeader({
		activeTabId: agentTabs.activeTabId,
		tabs: headerTabs,
		onCloseTab: agentTabs.closeTab,
		onNewSession: () => runWorkspaceAction(() => startNewSessionForWorkspace()),
		onSelectTab: selectColumnTab,
	});

	const loadProjectWorkspaceFile = useCallback(
		(path: string, signal?: AbortSignal) => loadWorkspaceFile(path, activeProjectId, signal),
		[activeProjectId],
	);

	const chatPanelData: RightPanelData = {
		activityLabel: conversation.activityLabel,
		artifactRuns: useThrottledWhileLive(conversation.artifactRuns, status, sessionMetadata.sessionId ?? ""),
		chatMode: composerState.chatMode,
		loadSubagentSession: conversation.loadSubagentSession,
		onOpenSubagentTab: agentTabs.openChildTab,
		selectedModelKey: shell.modelKey,
		planLabel: conversation.planLabel,
		presentation,
		queue: conversation.queue,
		refreshResources: conversation.refetchResources,
		resources: conversation.resources,
		resourcesError: conversation.resourcesError,
		resourcesLoading: conversation.resourcesLoading,
		resourcesRefreshing: conversation.resourcesRefreshing,
		reopenRightPanel: shell.reopenRightPanel,
		rightPanel: shell.rightPanel,
		selectedArtifacts: shell.selectedArtifacts,
		openArtifact: openArtifactInColumn,
		sessionId: sessionMetadata.sessionId,
		setRightPanel: routePanel,
		status,
		thinkingLevel: shell.thinkingLevel,
		sessionTreeSnapshot: sessionTree.sessionTreeSnapshot,
		sessionTreeLoading: sessionTree.sessionTreeLoading,
		sessionTreeRefreshing: sessionTree.sessionTreeRefreshing,
		sessionTreeError: sessionTree.sessionTreeError,
		selectedSessionTreeEntryId: sessionTree.selectedSessionTreeEntryId,
		isSessionTreeStreaming: sessionTree.isSessionTreeStreaming,
		refreshSessionTree: () => {
			void sessionTree.refreshSessionTree().catch(() => undefined);
		},
		selectSessionTreeEntry: sessionTree.selectSessionTreeEntry,
		viewSessionTreeMessage: canViewTreeMessage ? viewSessionTreeMessage : undefined,
		rewindSessionTree: sessionTree.rewindSessionTree,
		transcriptSummary: conversation.transcriptSummary,
	};
	const workspacePanelData: WorkspacePanelData = {
		loadWorkspaceFile: loadProjectWorkspaceFile,
		refreshWorkspace: refetchWorkspace,
		selectedWorkspacePath: shell.selectedWorkspacePath,
		setSelectedWorkspacePath: shell.setSelectedWorkspacePath,
		workspaceError,
		workspaceLoading,
		workspaceTree,
	};
	return {
		actions: {
			browseProjectDirectories,
			createProject,
			deleteSession: deleteSessionForWorkspace,
			renameProject,
			resumeSession: resumeSessionForWorkspace,
			selectProject: selectSidebarProject,
			startNewSession: startNewSessionForWorkspace,
			startNewSessionInProject,
			unregisterProject,
		},
		attachments: {
			addWorkspaceAttachment,
			clearUploadedAttachments,
			clearWorkspaceAttachments,
			handleAttach,
			removeUploadedAttachment,
			removeWorkspaceAttachment,
			restoreAttachments,
		},
		chatPanelData,
		chrome: {
			handleThemePreferenceChange: shell.handleThemePreferenceChange,
			header,
			themePreference: shell.themePreference,
		},
		highlightedTranscriptMessageId: sessionTree.highlightedTranscriptMessageId,
		openArtifactInColumn,
		openProjectPanelAction,
		openSidebarPanelAction,
		revealTranscriptMessage:
			transcriptReveal?.sessionId === sessionMetadata.sessionId &&
			transcriptReveal?.messageId === selectedTreeMessageId
				? transcriptReveal
				: undefined,
		rightPanel: shell.rightPanel,
		selectColumnTab,
		sessionView,
		setRightPanel: routePanel,
		setSessionView,
		toggleChatTab,
		workspacePanelData,
	};
}
