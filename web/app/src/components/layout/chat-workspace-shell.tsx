import type { ChatSessionInfo } from "@prime-agent/web-protocol/chat-protocol";
import { Activity, lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { AgentChat } from "@/features/chat/components/agent-chat";
import { ChatPanelProviders } from "@/features/chat/components/chat-context";
import type { ChatActionsSlice, ChatRuntimeSlice, ChatTranscriptSlice } from "@/features/chat/components/chat-context";
import { notifyChatError, runWorkspaceAction } from "@/features/chat/lib/chat-error-notify";
import { useChatInputBarProps, useChatWorkspaceComposerState } from "@/features/chat/hooks/chat-input-bar-props";
import { PlanDecisionContext } from "@/features/chat/hooks/use-pi-chat-plan-decisions";
import { useWorkspaceSession, type ChatWorkspaceSelection } from "@/features/chat/hooks/use-workspace-session";
import { useConversation } from "@/features/chat/hooks/use-conversation";
import { useComposerState } from "@/features/chat/hooks/use-composer-state";
import { useWorkspacePanels } from "@/features/chat/hooks/use-workspace-panels";
import { useWorkspaceDialogs } from "@/features/chat/hooks/use-workspace-dialogs";
import { AnimatedSidebarInset, ChatApp } from "@/components/layout/animated-sidebar";
import {
	ChatCommandPaletteOverlay,
	ChatWorkspaceOverlayDialogs,
	useChatWorkspaceDialogs,
} from "@/components/layout/chat-workspace-dialogs";
import { focusChatComposer, usePanelKeybindings } from "@/components/layout/panel-keybindings";
import { DashboardRequestContext } from "@/features/dashboards/components/dashboard-request-context";
import { RightPanelHeaderLauncher } from "@/components/layout/right-panel-launcher";
import { isSessionView, RightPanelContent, SESSION_VIEW_TABS } from "@/components/layout/right-panel-registry";
import { RightPanelShell } from "@/components/layout/right-panel-shell";
import { TabStrip } from "@/components/layout/tab-strip";
import { UiErrorBoundary } from "@/components/layout/ui-error-boundary";
import type { OpenUIArtifactCandidate } from "@/components/openui/html-artifact";
import { OpenUISessionContext } from "@/components/openui/openui-session-context";
import { agentTabPanelId, agentTabTriggerId } from "@/features/sessions/components/agent-tab-bar";
import { SessionSidebar } from "@/features/sessions/components/session-sidebar";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/notify";

const LazySubagentChatPanel = lazy(() =>
	import("@/features/chat/components/subagents/subagent-chat-panel").then(({ SubagentChatPanel }) => ({
		default: SubagentChatPanel,
	})),
);
const LazySessionActivityPanel = lazy(() =>
	import("@/features/sessions/components/session-activity-panel").then(({ SessionActivityPanel }) => ({
		default: SessionActivityPanel,
	})),
);

function ChatColumnPanel({ children, testId }: { children: ReactNode; testId: string }) {
	return (
		<div
			className="flex min-h-0 flex-1 flex-col overflow-hidden px-[var(--density-pad-x)] py-4 outline-none"
			data-fleet-column-panel-focus={testId}
			data-testid={testId}
			tabIndex={-1}
		>
			{children}
		</div>
	);
}

/**
 * Renders the chat workspace with session navigation, the active conversation, panels, dialogs, and workspace actions.
 *
 * The route supplies project and session selection; the shell never invents a
 * selection of its own.
 */
export function ChatWorkspaceShell({ projectId, sessionId }: ChatWorkspaceSelection = {}) {
	const session = useWorkspaceSession({ projectId });
	const conversation = useConversation({ session, projectId, sessionId });
	const { agentTabs, sessionMetadata, sessions } = conversation;
	const activeSessionId = sessionId ?? sessionMetadata.sessionId;
	const conversationKey = JSON.stringify([sessionMetadata.projectId, sessionMetadata.sessionId]);
	const composerState = useChatWorkspaceComposerState();
	const dialogState = useChatWorkspaceDialogs();
	const panels = useWorkspacePanels({ session, conversation, composerState, projectId, sessionId });
	const composer = useComposerState({ session, conversation, composerState, panels, dialogState });
	const dialogs = useWorkspaceDialogs({ session, conversation, composer, dialogState });
	const { actions: workspaceActions, chrome } = panels;
	const { activeTabId } = agentTabs;
	const chatColumnIsOpen = activeTabId === "artifacts" || activeTabId === "session";
	const toggleCommandPalette = () => {
		dialogs.setCommandPaletteOpen((open) => !open);
	};
	const focusComposerOnMain = useRef(false);
	const returnToMainColumn = () => {
		// The tab lives in the URL, so the URL-aware setter is the only way back;
		// selecting the tab directly would be undone by the route mirror.
		panels.selectColumnTab("main");
	};
	const focusMainChat = () => {
		if (chatColumnIsOpen) {
			focusComposerOnMain.current = true;
			returnToMainColumn();
			return;
		}
		focusChatComposer();
	};
	useLayoutEffect(() => {
		if (activeTabId !== "main" || !focusComposerOnMain.current) return;
		focusComposerOnMain.current = false;
		focusChatComposer();
	}, [activeTabId]);
	const focusColumnOnOpen = useRef(false);
	useLayoutEffect(() => {
		// A shortcut that opens a chat-column view unmounts the composer with the
		// main chat, so keyboard users would otherwise be left without a focus
		// target; clicking a tab keeps focus on the tab and skips this.
		if (!focusColumnOnOpen.current) return;
		focusColumnOnOpen.current = false;
		if (activeTabId !== "artifacts" && activeTabId !== "session") return;
		const testId = activeTabId === "artifacts" ? "chat-column-artifacts" : "chat-column-session";
		document
			.querySelector<HTMLElement>(`[data-fleet-column-panel-focus="${testId}"]`)
			?.focus({ preventScroll: true });
	}, [activeTabId]);
	const toggleChatTab = (target: "artifacts" | "resources") => {
		const closing =
			target === "artifacts"
				? activeTabId === "artifacts"
				: activeTabId === "session" && panels.sessionView === "resources";
		if (closing) focusComposerOnMain.current = true;
		else focusColumnOnOpen.current = true;
		panels.toggleChatTab(target);
	};
	const closeRightPanel = () => {
		// A side panel closes alone: Escape must not discard an open artifacts
		// or session column with it. Only when no side panel is open does the
		// chat column itself close, returning to the composer.
		if (panels.rightPanel) {
			panels.setRightPanel(null);
			window.requestAnimationFrame(() => focusChatComposer());
			return;
		}
		if (chatColumnIsOpen) {
			focusComposerOnMain.current = true;
			returnToMainColumn();
		}
		window.requestAnimationFrame(() => focusChatComposer());
	};
	usePanelKeybindings({
		enabled: !dialogs.settingsDialogOpen,
		onCommandPaletteToggle: toggleCommandPalette,
		onClosePanel: closeRightPanel,
		onFocusChat: focusMainChat,
		onToggleChatTab: toggleChatTab,
		// An open chat column is closable too: Escape returns to the composer.
		rightPanel:
			panels.rightPanel ??
			(chatColumnIsOpen ? (activeTabId === "artifacts" ? "artifacts" : panels.sessionView) : null),
		setRightPanel: panels.setRightPanel,
	});
	const {
		chatMode,
		clearUploadedAttachments,
		clearWorkspaceAttachments,
		restoreAttachments,
		uploadedAttachments,
		workspaceAttachments,
	} = composer;
	const { deleteQueuedMessage, editQueuedMessage, persistOpenUIArtifact, sendMessage, stop } = conversation;
	const openArtifact = panels.openArtifactInColumn;
	// These callbacks close over only stable leaves (state values and
	// useCallback identities from the workspace hooks), so the memoized action
	// slice below keeps one identity across streamed tokens.
	const handleOpenUIAction = useCallback(
		(message: string) => {
			void sendMessage({ text: message, altKey: false, mode: chatMode, openUI: true });
		},
		[chatMode, sendMessage],
	);

	const sidebarData = {
		sessions,
		projects: session.projects,
		projectSessions: sessions,
		activeProjectId: session.activeProjectId,
		activeSessionId,
	};
	const onNewSession = () => runWorkspaceAction(() => workspaceActions.startNewSession());
	const onResumeSession = (sessionToResume: ChatSessionInfo) => {
		session.openSession(sessionToResume);
	};
	const onRenameSession = (sessionId: string, title: string) => {
		void conversation.renameSession(sessionId, title);
	};
	const onDeleteSession = (sessionId: string) => {
		void workspaceActions.deleteSession(sessionId);
	};
	const onOpenSettings = () => {
		dialogs.setSettingsDialogOpen(true);
	};
	const sessionActions = {
		onNewSession,
		onNewSessionInProject: workspaceActions.startNewSessionInProject,
		onResumeSession,
		onRenameSession,
		onDeleteSession,
	};
	const projectActions = {
		onProjectSelect: workspaceActions.selectProject,
		onCreateProject: workspaceActions.createProject,
		onRenameProject: workspaceActions.renameProject,
		onUnregisterProject: workspaceActions.unregisterProject,
	};
	const navigationActions = {
		onOpenPanelAction: panels.openSidebarPanelAction,
		onBrowseDirectories: workspaceActions.browseProjectDirectories,
		onOpenSettings,
	};

	const inputBar = useChatInputBarProps(composer, activeSessionId);
	// The three chat panel slices: the transcript changes per streamed token,
	// the runtime between turns, and the actions only on real composer or
	// session changes — so the composer and queue stay idle while a reply
	// streams.
	const chatTranscript = useMemo<ChatTranscriptSlice>(
		() => ({
			messages: conversation.messages,
			highlightedMessageId: panels.highlightedTranscriptMessageId ?? undefined,
			revealMessage: panels.revealTranscriptMessage,
			presentation: conversation.presentation,
			artifactRuns: conversation.artifactRuns,
		}),
		[
			conversation.artifactRuns,
			panels.highlightedTranscriptMessageId,
			conversation.messages,
			conversation.presentation,
			panels.revealTranscriptMessage,
		],
	);
	const chatRuntime = useMemo<ChatRuntimeSlice>(
		() => ({
			status: conversation.status,
			error: conversation.error ?? undefined,
			activityLabel: conversation.activityLabel,
			queue: conversation.queue,
			suggestions: composer.inputSuggestionItems,
		}),
		[
			composer.inputSuggestionItems,
			conversation.activityLabel,
			conversation.error,
			conversation.queue,
			conversation.status,
		],
	);
	const chatActions = useMemo<ChatActionsSlice>(() => {
		// Both chat-only callbacks live inside the memo so the slice keeps one
		// identity: it changes only when one of its inputs really changes, never
		// per streamed token.
		const sendFromComposer = (message: { content: string; altKey?: boolean }) => {
			const uploaded = [...uploadedAttachments];
			const workspace = [...workspaceAttachments];
			const attachments = [...workspace, ...uploaded];
			clearUploadedAttachments();
			clearWorkspaceAttachments();
			void (async () => {
				try {
					const sent = await sendMessage({
						text: message.content,
						altKey: message.altKey,
						mode: chatMode,
						openUI: true,
						attachments,
					});
					if (!sent) restoreAttachments(uploaded, workspace);
				} catch (error) {
					restoreAttachments(uploaded, workspace);
					notifyChatError(error);
				}
			})();
		};
		const onOpenUIArtifactReady = async (candidate: OpenUIArtifactCandidate) => {
			try {
				return await persistOpenUIArtifact(candidate);
			} catch (error) {
				notify.error(`Artifact persistence failed: ${error instanceof Error ? error.message : String(error)}`);
				return undefined;
			}
		};
		return {
			inputBar,
			onSend: sendFromComposer,
			onStop: stop,
			onOpenUIAction: handleOpenUIAction,
			onOpenArtifact: openArtifact,
			onOpenUIArtifactReady,
			onDeleteQueuedMessage: deleteQueuedMessage,
			onEditQueuedMessage: editQueuedMessage,
		};
	}, [
		chatMode,
		clearUploadedAttachments,
		clearWorkspaceAttachments,
		deleteQueuedMessage,
		editQueuedMessage,
		handleOpenUIAction,
		inputBar,
		openArtifact,
		persistOpenUIArtifact,
		restoreAttachments,
		sendMessage,
		stop,
		uploadedAttachments,
		workspaceAttachments,
	]);
	const sessionView = panels.sessionView ?? "session-insights";
	const columnPanelData = panels.chatPanelData;
	const columnWorkspace = panels.workspacePanelData;
	const showColumnPanel = agentTabs.activeTabId === "artifacts" || agentTabs.activeTabId === "session";
	const showMainChat =
		!showColumnPanel &&
		agentTabs.activeTabId !== "activity" &&
		(agentTabs.activeTabId === "main" || !agentTabs.selectedChild);
	const keepMainChat = showMainChat || showColumnPanel;
	const mainChat = (
		<div className="contents" data-fleet-chat-focus>
			<UiErrorBoundary>
				<ChatPanelProviders transcript={chatTranscript} runtime={chatRuntime} actions={chatActions}>
					<AgentChat />
				</ChatPanelProviders>
			</UiErrorBoundary>
		</div>
	);
	const activeConversationPanel =
		agentTabs.activeTabId === "artifacts" ? (
			<ChatColumnPanel testId="chat-column-artifacts">
				<RightPanelContent
					panel="artifacts"
					data={columnPanelData}
					workspace={columnWorkspace}
					onOpenUIAction={handleOpenUIAction}
				/>
			</ChatColumnPanel>
		) : agentTabs.activeTabId === "session" ? (
			<ChatColumnPanel testId="chat-column-session">
				<TabStrip
					ariaLabel="Session views"
					className="mb-3 w-fit shrink-0"
					onValueChange={(next) => {
						if (isSessionView(next)) panels.setSessionView(next);
					}}
					tabs={SESSION_VIEW_TABS}
					value={sessionView}
					width="fit"
				/>
				<div className="min-h-0 flex-1 overflow-y-auto">
					{sessionView === "resources" ? (
						<Button
							type="button"
							variant="outline"
							size="compact"
							disabled={columnPanelData.resourcesLoading || columnPanelData.resourcesRefreshing}
							onClick={columnPanelData.refreshResources}
						>
							Refresh skills
						</Button>
					) : null}
					<RightPanelContent
						panel={sessionView}
						data={columnPanelData}
						workspace={columnWorkspace}
						onOpenUIAction={handleOpenUIAction}
					/>
				</div>
			</ChatColumnPanel>
		) : agentTabs.activeTabId === "activity" ? (
			<Suspense
				fallback={
					<div className="flex min-h-32 flex-1 items-center justify-center text-xs text-foreground/45">
						Loading session activity…
					</div>
				}
			>
				<LazySessionActivityPanel
					artifactRuns={conversation.artifactRuns}
					childAgents={conversation.presentation.rlmChildren}
					messages={conversation.messages}
					onOpenArtifact={openArtifact}
					onSelectChild={agentTabs.openChildTab}
					streaming={conversation.status === "streaming" || conversation.status === "submitted"}
				/>
			</Suspense>
		) : showMainChat ? null : (
			<Suspense
				fallback={
					<div className="flex min-h-32 flex-1 items-center justify-center text-xs text-foreground/45">
						Loading subagent thread…
					</div>
				}
			>
				<LazySubagentChatPanel
					child={agentTabs.selectedChild!}
					parentSessionId={activeSessionId}
					state={agentTabs.conversation}
				/>
			</Suspense>
		);
	return (
		<>
			<ChatCommandPaletteOverlay
				chrome={chrome}
				conversation={conversation}
				dialogs={dialogs}
				panels={panels}
				actions={workspaceActions}
			/>
			<DashboardRequestContext
				value={{
					artifactRuns: panels.chatPanelData.artifactRuns,
					presentation: conversation.presentation,
					openArtifact,
					setRightPanel: panels.setRightPanel,
				}}
			>
				<PlanDecisionContext value={conversation.answerQuestion}>
					<OpenUISessionContext
						value={{
							sessionId: activeSessionId,
							projectId: session.activeProjectId,
							onOpenPanelAction: panels.openProjectPanelAction,
						}}
					>
						<ChatApp className="relative h-svh min-h-0 rounded-none border-0">
							<a
								href="#conversation"
								className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[var(--z-toast,100)] focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:text-foreground focus:ring-2 focus:ring-ring"
							>
								Skip to conversation
							</a>
							<SessionSidebar
								data={sidebarData}
								sessionActions={sessionActions}
								projectActions={projectActions}
								navigationActions={navigationActions}
							/>
							<AnimatedSidebarInset className="h-svh min-h-0 overflow-hidden">
								<div className="flex h-svh min-w-0 overflow-hidden" data-testid="chat-shell">
									<div
										className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
										data-testid="chat-column"
									>
										<header
											className="relative z-10 grid h-[var(--chat-header-height)] min-h-[var(--chat-header-height)] shrink-0 grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2 overflow-visible border-b border-border/70 px-[var(--density-pad-x)] py-1 min-[960px]:grid-cols-[auto_minmax(0,1fr)_auto]"
											data-testid="chat-header"
										>
											<div className="min-w-0 justify-self-start">{chrome.header.left}</div>
											<div className="flex min-w-0 items-center justify-start gap-1 overflow-visible justify-self-stretch">
												{chrome.header.center}
											</div>
											{/* Below the panel breakpoint the right slot holds the panel launcher, so it
											    gets a definite share of the row: an auto column would size to the
											    launcher's tabs, never let it switch to its dropdown, and push the
											    center tabs' New chat button over it. */}
											<div className="min-w-0 justify-self-stretch min-[960px]:justify-self-end">
												<RightPanelHeaderLauncher
													compact
													data={panels.chatPanelData}
													workspace={panels.workspacePanelData.workspaceTree}
												/>
											</div>
										</header>
										<div id="conversation" className="flex min-h-0 flex-1 flex-col overflow-hidden">
											<div
												aria-labelledby={agentTabTriggerId(agentTabs.activeTabId)}
												className="flex min-h-0 min-w-0 flex-1 flex-col"
												data-testid="agent-tab-panel"
												id={agentTabPanelId(agentTabs.activeTabId)}
												role="tabpanel"
											>
												{keepMainChat ? (
													<Activity key={conversationKey} mode={showMainChat ? "visible" : "hidden"}>
														{mainChat}
													</Activity>
												) : null}
												{activeConversationPanel}
											</div>
										</div>
									</div>
									<UiErrorBoundary>
										<RightPanelShell
											data={panels.chatPanelData}
											workspace={panels.workspacePanelData}
											onOpenUIAction={handleOpenUIAction}
											suspendMobile={dialogs.settingsDialogOpen}
											handleResourceCanvasResizeStart={session.shell.handleResourceCanvasResizeStart}
											onClose={closeRightPanel}
											onResourceCanvasWidthChange={session.shell.handleResourceCanvasWidthChange}
											resourceCanvasWidth={session.shell.resourceCanvasWidth}
										/>
									</UiErrorBoundary>
								</div>
							</AnimatedSidebarInset>
						</ChatApp>
					</OpenUISessionContext>
				</PlanDecisionContext>
				<ChatWorkspaceOverlayDialogs dialogs={dialogs} />
			</DashboardRequestContext>
		</>
	);
}
