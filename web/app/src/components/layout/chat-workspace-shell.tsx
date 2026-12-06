import type { ChatSessionInfo } from "@prime-agent/web-protocol/chat-protocol";
import { Activity, lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { ChatPanel } from "@/components/chat/agent-chat";
import { notifyChatError, runWorkspaceAction } from "@/lib/chat/chat-error-notify";
import { useChatInputBarProps } from "@/hooks/chat/chat-input-bar-props";
import { PlanDecisionContext } from "@/hooks/chat/use-pi-chat-plan-decisions";
import { useChatWorkspaceData } from "@/hooks/chat/use-chat-workspace-data";
import { AnimatedSidebarInset, ChatApp } from "@/components/layout/animated-sidebar";
import { ChatCommandPaletteOverlay, ChatWorkspaceOverlayDialogs } from "@/components/layout/chat-workspace-dialogs";
import { focusChatComposer, usePanelKeybindings } from "@/components/layout/panel-keybindings";
import { DashboardRequestContext } from "@/components/dashboards/dashboard-request-context";
import { RightPanelHeaderLauncher } from "@/components/layout/right-panel-launcher";
import { isSessionView, RightPanelContent, SESSION_VIEW_TABS } from "@/components/layout/right-panel-registry";
import { RightPanelShell } from "@/components/layout/right-panel-shell";
import { TabStrip } from "@/components/layout/tab-strip";
import { UiErrorBoundary } from "@/components/layout/ui-error-boundary";
import type { OpenUIArtifactCandidate } from "@/components/openui/html-artifact";
import { OpenUISessionContext } from "@/components/openui/openui-session-context";
import { agentTabPanelId, agentTabTriggerId } from "@/components/sessions/agent-tab-bar";
import { SessionSidebar } from "@/components/sessions/session-sidebar";
import { Button } from "@/components/ui/button";
import { notify } from "@/lib/notify";

const LazySubagentChatPanel = lazy(() =>
	import("@/components/chat/subagents/subagent-chat-panel").then(({ SubagentChatPanel }) => ({
		default: SubagentChatPanel,
	})),
);
const LazySessionActivityPanel = lazy(() =>
	import("@/components/sessions/session-activity-panel").then(({ SessionActivityPanel }) => ({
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
 */
export function ChatWorkspaceShell() {
	const { session, conversation, composer, panels, dialogs, chrome, agentTabs } = useChatWorkspaceData();
	const { activeTabId, selectTab } = agentTabs;
	const toggleCommandPalette = useCallback(() => {
		dialogs.setCommandPaletteOpen((open) => !open);
	}, [dialogs]);
	const focusComposerOnMain = useRef(false);
	const focusMainChat = useCallback(() => {
		if (activeTabId === "artifacts" || activeTabId === "session") {
			focusComposerOnMain.current = true;
			selectTab("main");
			return;
		}
		focusChatComposer();
	}, [activeTabId, selectTab]);
	useLayoutEffect(() => {
		if (activeTabId !== "main" || !focusComposerOnMain.current) return;
		focusComposerOnMain.current = false;
		focusChatComposer();
	}, [activeTabId]);
	const closeRightPanel = useCallback(() => {
		panels.setRightPanel(null);
		window.requestAnimationFrame(() => focusChatComposer());
	}, [panels]);
	usePanelKeybindings({
		enabled: !dialogs.settingsDialogOpen,
		onCommandPaletteToggle: toggleCommandPalette,
		onClosePanel: closeRightPanel,
		onFocusChat: focusMainChat,
		onToggleChatTab: panels.toggleChatTab,
		rightPanel: panels.rightPanel,
		setRightPanel: panels.setRightPanel,
	});
	const activeProjectName = session.projects.find((project) => project.projectId === session.activeProjectId)?.name;
	const handleSend = useCallback(
		(text: string, altKey?: boolean) => {
			const uploaded = [...composer.uploadedAttachments];
			const workspace = [...composer.workspaceAttachments];
			const attachments = [...workspace, ...uploaded];
			composer.clearUploadedAttachments();
			composer.clearWorkspaceAttachments();
			void (async () => {
				try {
					const sent = await conversation.sendMessage({
						text,
						altKey,
						mode: composer.chatMode,
						openUI: true,
						attachments,
					});
					if (!sent) composer.restoreAttachments(uploaded, workspace);
				} catch (error) {
					composer.restoreAttachments(uploaded, workspace);
					notifyChatError(error);
				}
			})();
		},
		[conversation, composer],
	);
	const handleOpenUIAction = useCallback(
		(message: string) => {
			void conversation.sendMessage({ text: message, altKey: false, mode: composer.chatMode, openUI: true });
		},
		[conversation, composer],
	);
	const handleOpenUIArtifactReady = useCallback(
		async (candidate: OpenUIArtifactCandidate) => {
			try {
				return await conversation.persistOpenUIArtifact(candidate);
			} catch (error) {
				notify.error(`Artifact persistence failed: ${error instanceof Error ? error.message : String(error)}`);
				return undefined;
			}
		},
		[conversation],
	);

	const sidebarData = useMemo(
		() => ({
			sessions: session.sessions,
			projects: session.projects,
			projectSessions: session.projectSessions,
			activeProjectId: session.activeProjectId,
			activeSessionId: session.activeSessionId,
		}),
		[session.sessions, session.projects, session.projectSessions, session.activeProjectId, session.activeSessionId],
	);
	const onNewSession = useCallback(() => runWorkspaceAction(() => session.startNewSession()), [session]);
	const onResumeSession = useCallback(
		(sessionToResume: ChatSessionInfo) => {
			void session.resumeSession({ sessionId: sessionToResume.sessionId });
		},
		[session],
	);
	const onRenameSession = useCallback(
		(sessionId: string, title: string) => {
			void session.renameSession(sessionId, title);
		},
		[session],
	);
	const onDeleteSession = useCallback(
		(sessionId: string) => {
			void session.deleteSession(sessionId);
		},
		[session],
	);
	const onOpenSettings = useCallback(() => {
		dialogs.setSettingsDialogOpen(true);
	}, [dialogs]);
	const sessionActions = useMemo(
		() => ({
			onNewSession,
			onNewSessionInProject: session.startNewSessionInProject,
			onResumeSession,
			onRenameSession,
			onDeleteSession,
		}),
		[onNewSession, session.startNewSessionInProject, onResumeSession, onRenameSession, onDeleteSession],
	);
	const projectActions = useMemo(
		() => ({
			onProjectSelect: session.selectProject,
			onCreateProject: session.createProject,
			onRenameProject: session.renameProject,
			onUnregisterProject: session.unregisterProject,
		}),
		[session.selectProject, session.createProject, session.renameProject, session.unregisterProject],
	);
	const navigationActions = useMemo(
		() => ({
			onOpenPanelAction: session.openPanelAction,
			onBrowseDirectories: session.browseProjectDirectories,
			onOpenSettings,
		}),
		[session.openPanelAction, session.browseProjectDirectories, onOpenSettings],
	);

	const inputBar = useChatInputBarProps(composer, session.activeSessionId);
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
		<ChatPanel
			messages={conversation.messages}
			highlightedMessageId={conversation.highlightedTranscriptMessageId ?? undefined}
			revealMessage={conversation.revealTranscriptMessage}
			status={conversation.status}
			error={conversation.error ?? undefined}
			workspaceName={activeProjectName}
			activityLabel={conversation.activityLabel}
			presentation={conversation.presentation}
			artifactRuns={conversation.artifactRuns}
			queue={conversation.queue}
			onDeleteQueuedMessage={conversation.deleteQueuedMessage}
			onEditQueuedMessage={conversation.editQueuedMessage}
			onOpenArtifact={conversation.openArtifact}
			onOpenUIArtifactReady={handleOpenUIArtifactReady}
			inputSuggestionItems={composer.inputSuggestionItems}
			inputBar={inputBar}
			onSend={handleSend}
			onOpenUIAction={handleOpenUIAction}
			onStop={conversation.stop}
		/>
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
					onOpenArtifact={conversation.openArtifact}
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
					parentSessionId={session.activeSessionId}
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
				session={session}
			/>
			<DashboardRequestContext
				value={{
					artifactRuns: panels.chatPanelData.artifactRuns,
					presentation: conversation.presentation,
					openArtifact: conversation.openArtifact,
					setRightPanel: panels.setRightPanel,
				}}
			>
				<PlanDecisionContext value={conversation.answerQuestion}>
					<OpenUISessionContext
						value={{
							sessionId: session.activeSessionId,
							projectId: session.activeProjectId,
							onOpenPanelAction: conversation.openPanelAction,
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
													<Activity
														key={session.conversationKey}
														mode={showMainChat ? "visible" : "hidden"}
													>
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
											handleResourceCanvasResizeStart={panels.handleResourceCanvasResizeStart}
											onClose={closeRightPanel}
											onResourceCanvasWidthChange={panels.handleResourceCanvasWidthChange}
											resourceCanvasWidth={panels.resourceCanvasWidth}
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
