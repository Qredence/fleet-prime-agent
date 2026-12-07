import type { SessionTreeNode } from "@prime-agent/web-protocol/chat-protocol";
import type { ProjectId } from "@prime-agent/web-protocol";
import type { OpenPanelAction } from "@prime-agent/web-protocol/fleet-contract";
import type { ChatQuestionAnswer, ChatSessionInfo, ChatSessionMetadata } from "@prime-agent/web-protocol/chat-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { derivePrimeAgentArtifactRuns } from "@/features/artifacts/lib/prime-agent-artifacts";
import { chatClient } from "@/features/chat/lib/chat-client";
import { getQueryClient } from "@/lib/query-client";
import { notifyChatError, runWorkspaceAction } from "@/features/chat/lib/chat-error-notify";
import { queueLabel } from "@/features/chat/lib/chat-helpers";
import {
	sessionTreeOptions,
	useChatCommands,
	useChatModels,
	useChatProjects,
	useChatResources,
	useChatSettings,
	useWorkspaceTree,
} from "@/features/chat/hooks/chat-queries";
import { useChatWorkspaceComposerState } from "@/features/chat/hooks/chat-input-bar-props";
import { useComposerInlineCompletion } from "@/features/chat/hooks/composer-assistance";
import { useComposerIntentAvailability, useComposerIntentRouting } from "@/features/chat/hooks/composer-assistance";
import type { InlineCompletion } from "@/features/chat/hooks/inline-completion";
import type { SettingsSectionId } from "@/features/settings/lib/settings-sections";
import {
	canonicalCommandName,
	classifyRuntimeCommand,
	commandInsertsPrefix,
	commandSuggestions,
	isLocalRuntimeCommand,
	isLocalUiCommand,
	parseSlashInput,
	type LocalRuntimeCommand,
} from "@/features/chat/lib/runtime-commands";
import { buildWorkspaceReferenceSuggestions } from "@/features/chat/lib/workspace-suggestions";
import { useSkipPendingQuestion } from "@/features/chat/hooks/use-skip-pending-question";
import { useLastProjectHint } from "@/features/chat/hooks/use-last-project";
import { useChatSuggestions } from "@/features/chat/hooks/use-chat-view";
import { useChatWorkspaceActions } from "@/features/chat/hooks/use-chat-workspace-actions";
import { useWorkspaceRoute } from "@/features/chat/hooks/use-workspace-route";
import { usePiChat } from "@/features/chat/hooks/use-pi-chat";
import { useChatWorkspaceHeader } from "@/components/layout/chat-header";
import { useChatWorkspaceDialogs } from "@/components/layout/chat-workspace-dialogs";
import { isChatColumnPanel, isSessionView, type SessionView } from "@/components/layout/right-panel-registry";
import { useChatShellState } from "@/components/layout/use-chat-shell-state";
import { useSettingsActions } from "@/features/settings/components/use-settings-actions";
import {
	useThrottledTranscriptSummary,
	useThrottledWhileLive,
} from "@/features/chat/hooks/use-throttled-transcript-summary";
import type { RightPanelData, WorkspacePanelData } from "@/components/layout/right-panel-data";
import { useAgentTabs } from "@/features/sessions/hooks/use-agent-tabs";
import { useSessionTree } from "@/features/sessions/hooks/use-session-tree";
import type { RightPanel } from "@/lib/layout/canvas-utils";
import { isWorkspaceTab } from "@/lib/layout/right-panel-ids";
import { getResourceGroups } from "@/features/workspace/lib/resource-helpers";
import { loadWorkspaceFile } from "@/features/workspace/lib/workspace-file";
import { notify } from "@/lib/notify";

/** Route-owned selection. `/` passes no project until the startup redirect runs. */
export type ChatWorkspaceSelection = {
	projectId?: ProjectId;
	sessionId?: string;
};

/**
 * Provides coordinated state, data, and actions for the chat workspace, including projects, sessions, conversations, attachments, panels, dialogs, and settings.
 *
 * Project, session, panel, and tab selection come from the URL; this hook only
 * mirrors them into the data and conversation layers.
 */
export function useChatWorkspaceData({
	projectId: routeProjectId,
	sessionId: routeSessionId,
}: ChatWorkspaceSelection = {}) {
	const route = useWorkspaceRoute();
	const { rememberProject } = useLastProjectHint();
	const {
		forkPickerDialogEverOpened,
		forkPickerEntries,
		setForkPickerEntries,
		setSettingsDialogOpen,
		setSettingsInitialTab,
		settingsDialogEverOpened,
		settingsDialogOpen,
		settingsInitialTab,
	} = useChatWorkspaceDialogs();
	const {
		chatMode,
		effortPickerOpen,
		modelPickerOpen,
		setChatMode,
		setEffortPickerOpen,
		setModelPickerOpen,
		setUploadedAttachments,
		setWorkspaceAttachments,
		uploadedAttachments,
		workspaceAttachments,
	} = useChatWorkspaceComposerState();
	const { data: projectsData } = useChatProjects();
	const activeProjectId = routeProjectId ?? projectsData?.projects[0]?.projectId;
	const { data: modelsData } = useChatModels(activeProjectId);
	const routedSessionView = isSessionView(route.panel) ? route.panel : undefined;
	// Reading the URL is not enough while the session column is closed, so the
	// last view the user chose stays selected for the next time it opens.
	const [lastSessionView, setLastSessionView] = useState<SessionView>("session-insights");
	const sessionView: SessionView = routedSessionView ?? lastSessionView;
	const routedRightPanel: RightPanel =
		route.panel && !isSessionView(route.panel) && route.panel !== "artifacts" ? route.panel : null;
	const {
		commandPaletteOpen,
		handleResourceCanvasResizeStart,
		handleResourceCanvasWidthChange,
		handleThemePreferenceChange,
		modelKey,
		modelSelection,
		models,
		openArtifact,
		openPanelAction,
		reopenRightPanel,
		resourceCanvasWidth,
		rightPanel,
		selectedArtifacts,
		selectedWorkspacePath,
		setCommandPaletteOpen,
		setModelKey,
		setRightPanel,
		setSelectedWorkspacePath,
		setThinkingLevel,
		themePreference,
		thinkingLevel,
	} = useChatShellState(modelsData, {
		rightPanel: routedRightPanel,
		onRightPanelChange: (panel) => {
			if (panel === "artifacts") {
				route.setWorkspaceLocation({ panel: "artifacts", tab: "artifacts" });
				return;
			}
			if (isSessionView(panel)) {
				route.setWorkspaceLocation({ panel, tab: "session" });
				return;
			}
			route.setWorkspaceLocation({ panel: panel ?? undefined, tab: route.tab });
		},
	});
	const sidebarPanelRequest = useRef(0);
	const pendingSidebarPanelRef = useRef<{ action: OpenPanelAction; request: number } | null>(null);

	useEffect(() => {
		if (activeProjectId) rememberProject(activeProjectId);
	}, [activeProjectId, rememberProject]);

	const persistProjectHint = useCallback(
		(metadata: ChatSessionMetadata) => rememberProject(metadata.projectId),
		[rememberProject],
	);

	const {
		activityLabel,
		answerQuestion,
		appendLocalMessage,
		deleteQueuedMessage,
		editQueuedMessage,
		deleteSession,
		error,
		getMessages,
		getSessionMetadata,
		messages,
		planLabel,
		persistOpenUIArtifact,
		presentation,
		queue,
		renameSession,
		resumeSession,
		sendMessage,
		sessionMetadata,
		sessions,
		startNewSession,
		status,
		stop,
	} = usePiChat(modelSelection, {
		// Rebuilt per render: the hook keeps it in a ref and reads it once at
		// bootstrap, so its identity is not worth holding stable.
		initialSessionMetadata: { projectId: routeProjectId, sessionId: routeSessionId },
		projectId: activeProjectId,
		persistSession: persistProjectHint,
	});

	const {
		data: resourcesData,
		isLoading: resourcesLoading,
		isFetching: resourcesRefreshing,
		error: resourcesError,
		refetch: refetchResources,
	} = useChatResources(activeProjectId, sessionMetadata.sessionId ?? undefined);
	const { data: commandsData } = useChatCommands(activeProjectId, sessionMetadata.sessionId ?? undefined);
	const { data: settingsData, isLoading: settingsLoading, error: settingsError } = useChatSettings(activeProjectId);
	const loadSubagentSession = useCallback(
		(parentSessionId: string, childId: string) => chatClient.loadSubagentSession(parentSessionId, childId),
		[],
	);
	const agentTabs = useAgentTabs({
		activeProjectId,
		loadSubagentSession,
		presentation,
		rootSessionId: sessionMetadata.sessionId,
	});
	const { activeTabId, selectTab } = agentTabs;
	const shouldLoadWorkspaceTree =
		rightPanel === "workspace" ||
		rightPanel === "resources" ||
		(activeTabId === "session" && sessionView === "resources");
	const {
		data: workspaceData,
		isLoading: workspaceLoading,
		error: workspaceError,
		refetch: refetchWorkspace,
	} = useWorkspaceTree(activeProjectId, { enabled: shouldLoadWorkspaceTree });

	const resources = resourcesData ?? null;
	const workspaceTree = workspaceData ?? null;

	const artifactRuns = useMemo(
		() => derivePrimeAgentArtifactRuns(messages, presentation, status),
		[messages, presentation, status],
	);
	const appliedPresentationThinkingKeyRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!presentation.thinkingLevel) return;
		const key = `${sessionMetadata.sessionId}:${presentation.thinkingLevel}`;
		if (appliedPresentationThinkingKeyRef.current === key) return;
		appliedPresentationThinkingKeyRef.current = key;
		setThinkingLevel(presentation.thinkingLevel);
	}, [presentation.thinkingLevel, sessionMetadata.sessionId, setThinkingLevel]);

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
		deleteSession,
		getSessionMetadata,
		navigate: route,
		resumeSession,
		sessions,
		setSelectedWorkspacePath,
		setUploadedAttachments,
		setWorkspaceAttachments,
		startNewSession,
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

	const infoDescription = queueLabel(queue) ?? activityLabel ?? planLabel;
	const skipPendingQuestion = useCallback(
		async ({ toolCallId, answer }: { toolCallId: string; answer: ChatQuestionAnswer }) => {
			const result = await answerQuestion({ toolCallId, answer });
			if (!result.ok) throw new Error(result.message ?? "Unable to skip the unsupported questionnaire.");
		},
		[answerQuestion],
	);
	const handleQuestionSkipError = useCallback(
		(error: unknown) => {
			stop();
			notifyChatError(error);
		},
		[stop],
	);
	useSkipPendingQuestion(messages, status, skipPendingQuestion, handleQuestionSkipError);
	const suggestions = useChatSuggestions({
		messages,
		resources,
		workspaceTree,
	});
	const shouldShowInputSuggestions = useMemo(() => {
		if (messages.length === 0) return false;
		if (status === "streaming" || status === "submitted") return false;

		const lastMessage = messages[messages.length - 1];
		if (lastMessage.role !== "assistant") return false;
		return true;
	}, [messages, status]);
	const inputSuggestionItems = useMemo(
		() => (shouldShowInputSuggestions ? suggestions : []),
		[shouldShowInputSuggestions, suggestions],
	);
	const slashCommands = useMemo(() => commandSuggestions(commandsData), [commandsData]);
	const workspaceReferenceSuggestions = useMemo(
		() => buildWorkspaceReferenceSuggestions(workspaceTree),
		[workspaceTree],
	);
	const openSettings = useCallback(
		(tab?: SettingsSectionId) => {
			setSettingsInitialTab(tab);
			setSettingsDialogOpen(true);
		},
		[setSettingsDialogOpen, setSettingsInitialTab],
	);
	const runRuntimeCommand = useCallback(
		(command: string, args: string) => {
			const name = canonicalCommandName(command);
			const runLocalCommand = (localName: LocalRuntimeCommand, localArgs: string) => {
				switch (localName) {
					case "settings":
						openSettings();
						return true;
					case "model":
						setModelPickerOpen(true);
						return true;
					case "effort":
						setEffortPickerOpen(true);
						return true;
					case "new":
						runWorkspaceAction(() => startNewSession());
						return true;
					case "openui":
						if (localArgs) {
							const uploaded = [...uploadedAttachments];
							const workspace = [...workspaceAttachments];
							clearUploadedAttachments();
							clearWorkspaceAttachments();
							runWorkspaceAction(async () => {
								try {
									const sent = await sendMessage({
										text: localArgs,
										mode: chatMode,
										openUI: true,
										openUIArtifact: true,
										attachments: [...workspace, ...uploaded],
									});
									if (!sent) restoreAttachments(uploaded, workspace);
								} catch (error) {
									restoreAttachments(uploaded, workspace);
									throw error;
								}
							});
						}
						return true;
					case "copy": {
						// Read through the store getter, not the render-scoped array:
						// `messages` in the deps would rebuild this callback (and the
						// composer's input-bar object) on every streamed token.
						const reply = [...getMessages()]
							.reverse()
							.find((message) => message.role === "assistant" && message.source !== "local");
						const text =
							reply?.parts
								.filter((part) => part.type === "text")
								.map((part) => part.text)
								.join("\n") ?? "";
						if (text) runWorkspaceAction(() => navigator.clipboard.writeText(text));
						return true;
					}
					default: {
						const exhaustive: never = localName;
						return exhaustive;
					}
				}
			};
			const runServerCommand = (serverName: string, serverArgs: string) => {
				const sessionId = getSessionMetadata().sessionId;
				if (!sessionId) return false;
				if (serverName === "fork" && !serverArgs) {
					runWorkspaceAction(async () => {
						const tree = await getQueryClient().fetchQuery({ ...sessionTreeOptions(sessionId), staleTime: 0 });
						if (getSessionMetadata().sessionId !== sessionId) return;
						const entries: Array<{ id: string; preview: string }> = [];
						const visit = (nodes: Array<SessionTreeNode>) => {
							for (const node of nodes) {
								if (node.kind === "message" && node.role === "user")
									entries.push({ id: node.id, preview: node.preview });
								visit(node.children);
							}
						};
						visit(tree.nodes);
						if (entries.length) setForkPickerEntries(entries);
						else appendLocalMessage("No fork points available.");
					});
					return true;
				}
				void chatClient
					.runChatCommand({ sessionId, command: serverName, args: serverArgs })
					.then(async (payload) => {
						if (getSessionMetadata().sessionId !== sessionId) return;
						if (serverName === "fork" && typeof payload.newSessionId === "string") {
							setForkPickerEntries(null);
							await resumeSession({ ...getSessionMetadata(), sessionId: payload.newSessionId });
							return;
						}
						const message = typeof payload.message === "string" ? payload.message : `/${serverName} completed.`;
						appendLocalMessage(message);
					})
					.catch((error: unknown) => notifyChatError(error));
				return true;
			};

			const kind = classifyRuntimeCommand(command, commandsData);
			switch (kind) {
				case "turn":
					return false;
				case "tui":
					return true;
				case "local":
					return isLocalRuntimeCommand(name) ? runLocalCommand(name, args) : false;
				case "server":
					return runServerCommand(name, args);
				default: {
					const exhaustive: never = kind;
					return exhaustive;
				}
			}
		},
		[
			appendLocalMessage,
			chatMode,
			commandsData,
			getMessages,
			clearUploadedAttachments,
			clearWorkspaceAttachments,
			restoreAttachments,
			uploadedAttachments,
			workspaceAttachments,
			resumeSession,
			setForkPickerEntries,
			getSessionMetadata,
			openSettings,
			sendMessage,
			setEffortPickerOpen,
			setModelPickerOpen,
			startNewSession,
		],
	);
	const composerIntentAvailability = useComposerIntentAvailability();
	const {
		onDraftChange: onComposerDraftChange,
		takeCached: takeCachedIntent,
		command: offeredCommand,
		dismissCommand,
	} = useComposerIntentRouting(composerIntentAvailability.available);
	// History completions are local and need no opt-in; they never leave the
	// machine. A recognised command is coalesced over history in the host — the
	// history hook stays append-only.
	const { onDraftChange: onCompletionDraftChange, inlineCompletion: historyCompletion } = useComposerInlineCompletion({
		available: true,
		sessionId: sessionMetadata.sessionId,
	});

	const inlineCompletion = useMemo((): InlineCompletion | undefined => {
		if (offeredCommand) {
			return {
				forValue: offeredCommand.forValue,
				text: `/${offeredCommand.command}`,
				mode: "replace",
				onDismiss: () => {
					dismissCommand();
					historyCompletion?.onDismiss?.();
				},
			};
		}
		return historyCompletion;
	}, [dismissCommand, historyCompletion, offeredCommand]);

	// Both consumers share the composer's single debounced draft publication.
	const handleComposerDraftChange = useCallback(
		(text: string) => {
			onComposerDraftChange(text);
			onCompletionDraftChange(text);
		},
		[onComposerDraftChange, onCompletionDraftChange],
	);

	const handleLocalSlashSubmit = useCallback(
		(message: string) => {
			const parsed = parseSlashInput(message);
			if (parsed) return runRuntimeCommand(parsed.command, parsed.args);
			const intent = takeCachedIntent(message);
			if (!intent?.command || !isLocalUiCommand(intent.command)) return false;
			return runRuntimeCommand(intent.command, "");
		},
		[runRuntimeCommand, takeCachedIntent],
	);
	const handleSlashCommandSelect = useCallback(
		(item: { id: string; metadata?: Record<string, string | undefined>; value?: string }) => {
			if (commandInsertsPrefix(item)) return false;
			return runRuntimeCommand(item.id, "");
		},
		[runRuntimeCommand],
	);
	const forkFromEntry = (entryId: string) => {
		runRuntimeCommand("fork", entryId);
	};

	const loadProjectWorkspaceFile = useCallback(
		(path: string, signal?: AbortSignal) => loadWorkspaceFile(path, activeProjectId, signal),
		[activeProjectId],
	);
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
		[route, selectColumnTab, selectTab, setLastSessionView, setRightPanel],
	);
	const setSessionView = useCallback(
		(view: SessionView) => {
			selectTab("session");
			setLastSessionView(view);
			route.setWorkspaceLocation({ panel: view, tab: "session" });
		},
		[route, selectTab, setLastSessionView],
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
		[openPanelAction, routePanel],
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
	const openSession = useCallback(
		(sessionToOpen: Pick<ChatSessionInfo, "projectId" | "sessionId">) => {
			const destinationProjectId = sessionToOpen.projectId ?? activeProjectId;
			if (!destinationProjectId) return;
			route.openSession(destinationProjectId, sessionToOpen.sessionId);
		},
		[activeProjectId, route],
	);
	const openArtifactInColumn = useCallback(
		(artifactId: string, target: Parameters<typeof openArtifact>[1] = "artifacts") => {
			openArtifact(artifactId, target);
			if (target === "artifacts") routePanel("artifacts");
		},
		[openArtifact, routePanel],
	);
	const sessionTree = useSessionTree({
		sessionMetadata: {
			sessionId: sessionMetadata.sessionId,
			projectId: sessionMetadata.projectId ?? activeProjectId,
		},
		status,
		resumeSession: resumeSessionForWorkspaceWithResult,
		rightPanel: agentTabs.activeTabId === "session" && sessionView === "session-tree" ? "session-tree" : rightPanel,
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

	const settingsActions = useSettingsActions({
		activeProjectId,
		composerIntent: composerIntentAvailability,
		handleThemePreferenceChange,
		models,
		setModelKey,
		settings: settingsData ?? null,
		settingsDialogOpen: settingsDialogOpen || settingsDialogEverOpened,
		settingsError,
		settingsLoading,
		themePreference,
	});

	const transcriptSummary = useThrottledTranscriptSummary(messages, status, sessionMetadata.sessionId ?? "");
	const artifactBadge = useMemo(() => {
		const openUIArtifacts = artifactRuns
			.flatMap((run) => run.artifacts)
			.filter((artifact) => artifact.kind === "openui-html").length;
		const total = transcriptSummary.openUIBlocks.length + openUIArtifacts;
		return total > 0 ? total : undefined;
	}, [artifactRuns, transcriptSummary]);
	const resourceBadge = useMemo(() => {
		const total = getResourceGroups(resources, workspaceTree).reduce((count, group) => count + group.items.length, 0);
		return total > 0 ? total : undefined;
	}, [resources, workspaceTree]);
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

	const chatPanelData: RightPanelData = {
		activityLabel,
		artifactRuns: useThrottledWhileLive(artifactRuns, status, sessionMetadata.sessionId ?? ""),
		chatMode,
		loadSubagentSession,
		onOpenSubagentTab: agentTabs.openChildTab,
		selectedModelKey: modelKey,
		planLabel,
		presentation,
		queue,
		refreshResources: refetchResources,
		resources,
		resourcesError,
		resourcesLoading,
		resourcesRefreshing,
		reopenRightPanel,
		rightPanel,
		selectedArtifacts,
		openArtifact: openArtifactInColumn,
		sessionId: sessionMetadata.sessionId,
		setRightPanel: routePanel,
		status,
		thinkingLevel,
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
		transcriptSummary,
	};
	const workspacePanelData: WorkspacePanelData = {
		loadWorkspaceFile: loadProjectWorkspaceFile,
		refreshWorkspace: refetchWorkspace,
		selectedWorkspacePath,
		setSelectedWorkspacePath,
		workspaceError,
		workspaceLoading,
		workspaceTree,
	};
	return {
		session: {
			activeSessionId: routeSessionId ?? sessionMetadata.sessionId,
			conversationKey: JSON.stringify([sessionMetadata.projectId, sessionMetadata.sessionId]),
			activeProjectId,
			openPanelAction: openSidebarPanelAction,
			projects: projectsData?.projects ?? [],
			projectSessions: sessions,
			sessions,
			browseProjectDirectories,
			createProject,
			deleteSession: deleteSessionForWorkspace,
			renameProject,
			renameSession,
			resumeSession: resumeSessionForWorkspace,
			openSession,
			selectProject: selectSidebarProject,
			startNewSession: startNewSessionForWorkspace,
			startNewSessionInProject,
			unregisterProject,
		},
		conversation: {
			activityLabel,
			answerQuestion,
			artifactRuns,
			deleteQueuedMessage,
			editQueuedMessage,
			error,
			highlightedTranscriptMessageId: sessionTree.highlightedTranscriptMessageId,
			revealTranscriptMessage:
				transcriptReveal?.sessionId === sessionMetadata.sessionId &&
				transcriptReveal?.messageId === selectedTreeMessageId
					? transcriptReveal
					: undefined,
			messages,
			openArtifact: openArtifactInColumn,
			openPanelAction: openProjectPanelAction,
			persistOpenUIArtifact,
			presentation,
			queue,
			sendMessage,
			status,
			stop,
		},
		agentTabs,
		composer: {
			chatMode,
			clearUploadedAttachments,
			clearWorkspaceAttachments,
			effortPickerOpen,
			handleAttach,
			handleLocalSlashSubmit,
			handleSlashCommandSelect,
			infoDescription,
			inputSuggestionItems,
			inlineCompletion,
			onComposerDraftChange: handleComposerDraftChange,
			workspaceReferenceSuggestions,
			modelKey,
			modelPickerOpen,
			models,
			removeUploadedAttachment,
			removeWorkspaceAttachment,
			addWorkspaceAttachment,
			restoreAttachments,
			setChatMode,
			setEffortPickerOpen,
			setModelKey,
			setModelPickerOpen,
			setThinkingLevel,
			slashCommands,
			thinkingLevel,
			uploadedAttachments,
			workspaceAttachments,
		},
		panels: {
			chatPanelData,
			handleResourceCanvasResizeStart,
			handleResourceCanvasWidthChange,
			resourceCanvasWidth,
			rightPanel,
			selectColumnTab,
			sessionView,
			setSessionView,
			setRightPanel: routePanel,
			toggleChatTab,
			workspacePanelData,
		},
		dialogs: {
			settingsActions,
			settingsResources: { models, resources, resourcesLoading, resourcesError, refreshResources: refetchResources },
			commandPaletteOpen,
			forkFromEntry,
			forkPickerDialogEverOpened,
			forkPickerEntries,
			setCommandPaletteOpen,
			setForkPickerEntries,
			setSettingsDialogOpen,
			setSettingsInitialTab,
			settingsDialogEverOpened,
			settingsDialogOpen,
			settingsInitialTab,
		},
		chrome: {
			handleThemePreferenceChange,
			header,
			themePreference,
		},
	};
}
