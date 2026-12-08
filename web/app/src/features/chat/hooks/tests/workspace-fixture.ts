import type { PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import type { UploadedAttachment, WorkspaceAttachment } from "@prime-agent/web-protocol/fleet-contract";
import type { ChatMessage, ChatStatus } from "@prime-agent/web-protocol/chat-types";
import { getQueryClient } from "@/lib/query-client";
import type { WorkspacePanelId, WorkspaceTab } from "@/lib/layout/right-panel-ids";
import type { RightPanel } from "@/lib/layout/canvas-utils";
import { afterEach, beforeEach, vi } from "vitest";
import { useChatWorkspaceDialogs } from "@/components/layout/chat-workspace-dialogs";
import { useChatWorkspaceComposerState } from "@/features/chat/hooks/chat-input-bar-props";
import type { ChatWorkspaceSelection } from "@/features/chat/hooks/use-workspace-session";
import { useWorkspaceSession } from "@/features/chat/hooks/use-workspace-session";
import { useConversation } from "@/features/chat/hooks/use-conversation";
import { useWorkspacePanels } from "@/features/chat/hooks/use-workspace-panels";
import { useComposerState } from "@/features/chat/hooks/use-composer-state";
import { useWorkspaceDialogs } from "@/features/chat/hooks/use-workspace-dialogs";

// Shared doubles for the workspace suites. The fixture composes the real
// hooks in shell order and replaces only their boundary collaborators.

const harness = vi.hoisted(() => {
	const emptyPresentation = {
		revision: 0,
		userBash: [],
		rlmChildren: [],
		refinements: [],
		artifactRuns: [],
	};

	return {
		uploaded: [] as Array<UploadedAttachment>,
		workspace: [] as Array<WorkspaceAttachment>,
		commands: [] as Array<{ name: string; source: "builtin" | "prompt" | "skill" | "extension" }>,
		runChatCommand: vi.fn(async () => ({}) as Record<string, unknown>),
		getSessionTree: vi.fn(async (_sessionId: string) => ({ nodes: [] as Array<Record<string, unknown>> })),
		setForkPickerEntries: vi.fn(),
		restoreAttachments: vi.fn(),
		clearUploadedAttachments: vi.fn(),
		clearWorkspaceAttachments: vi.fn(),
		rememberProject: vi.fn(),
		resumeSessionForWorkspaceWithResult: vi.fn(async () => true),
		route: {
			panel: undefined as WorkspacePanelId | undefined,
			tab: undefined as WorkspaceTab | undefined,
			setWorkspaceLocation: vi.fn(),
			openProject: vi.fn(),
			openSession: vi.fn(),
			openHome: vi.fn(),
		},
		openPanelAction: vi.fn(),
		openArtifact: vi.fn(),
		setRightPanel: vi.fn(),
		selectTab: vi.fn(),
		selectScopedTab: vi.fn(),
		activeTabId: "main",
		workspaceTreeOptions: vi.fn(),
		selectedTreeMessageId: undefined as string | undefined,
		setThinkingLevel: vi.fn(),
		selectProject: vi.fn(async () => true),
		piChatCalls: [] as Array<{ modelSelection: unknown; options: Record<string, unknown> }>,
		projectsData: { projects: [] as Array<Record<string, unknown>> } as
			| { projects: Array<Record<string, unknown>> }
			| undefined,
		composerIntent: {
			onDraftChange: vi.fn(),
			takeCached: vi.fn(() => null),
			command: undefined as { forValue: string; command: string } | undefined,
			dismissCommand: vi.fn(),
		},
		completion: {
			onDraftChange: vi.fn(),
			inlineCompletion: undefined as
				| { forValue: string; text: string; mode: "append" | "replace"; onDismiss?: () => void }
				| undefined,
		},
		historyDismiss: vi.fn(),
		suggestions: [{ id: "suggestion-1", label: "Summarize this project" }],
		emptyPresentation,
		piChat: {
			activityLabel: undefined as string | undefined,
			answerQuestion: vi.fn(),
			appendLocalMessage: vi.fn(),
			deleteQueuedMessage: vi.fn(),
			editQueuedMessage: vi.fn(),
			deleteSession: vi.fn(),
			error: null as Error | null,
			getMessages: vi.fn(() => harness.piChat.messages),
			getSessionMetadata: vi.fn(() => ({})),
			messages: [] as Array<ChatMessage>,
			planLabel: undefined as string | undefined,
			persistOpenUIArtifact: vi.fn(),
			presentation: emptyPresentation as PrimeAgentSessionPresentation,
			queue: { steering: [] as Array<string>, followUp: [] as Array<string> },
			renameSession: vi.fn(),
			resumeSession: vi.fn(),
			sendMessage: vi.fn(async () => true),
			sessionMetadata: {} as { sessionId?: string; projectId?: string | null },
			sessions: [] as Array<Record<string, unknown>>,
			startNewSession: vi.fn(),
			switchProject: vi.fn(),
			status: "ready" as ChatStatus,
			stop: vi.fn(),
		},
		notifyError: vi.fn(),
	};
});

vi.mock("@/lib/notify", () => ({
	notify: { error: harness.notifyError, message: vi.fn(), success: vi.fn() },
}));

vi.mock("@/features/chat/hooks/chat-input-bar-props", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/features/chat/hooks/chat-input-bar-props")>();
	return {
		...actual,
		useChatWorkspaceComposerState: () => ({
			...actual.useChatWorkspaceComposerState(),
			uploadedAttachments: harness.uploaded,
			workspaceAttachments: harness.workspace,
		}),
	};
});

vi.mock("@/features/chat/hooks/use-workspace-route", () => ({
	useWorkspaceRoute: () => harness.route,
}));

vi.mock("@/features/chat/hooks/use-last-project", () => ({
	useLastProjectHint: () => ({ rememberProject: harness.rememberProject }),
}));

vi.mock("@/features/chat/hooks/chat-queries", () => ({
	sessionTreeOptions: (sessionId: string) => ({
		queryKey: ["session-tree", sessionId],
		queryFn: () => harness.getSessionTree(sessionId),
	}),
	useChatCommands: () => ({ data: { commands: harness.commands } }),
	useChatMcpConnections: () => ({ data: undefined, isLoading: false }),
	useChatModelCatalog: () => ({ data: undefined }),
	useChatModels: () => ({ data: undefined }),
	useChatProjects: () => ({ data: harness.projectsData, refetch: vi.fn() }),
	useChatProviders: () => ({ data: undefined, isLoading: false }),
	useChatResources: () => ({ data: undefined, error: undefined, isLoading: false, refetch: vi.fn() }),
	useChatSettings: () => ({ data: undefined, error: undefined, isLoading: false }),
	useDiscoverChatModels: () => ({ mutateAsync: vi.fn() }),
	useMcpOAuth: () => ({ mutateAsync: vi.fn() }),
	useRemoveChatProvider: () => ({ isPending: false, mutateAsync: vi.fn() }),
	useRemoveMcpConnection: () => ({ isPending: false, mutateAsync: vi.fn() }),
	useUpdateChatProvider: () => ({ isPending: false, mutateAsync: vi.fn() }),
	useUpdateChatSettings: () => ({ isPending: false, mutateAsync: vi.fn() }),
	useUpdateMcpConnection: () => ({ isPending: false, mutateAsync: vi.fn() }),
	useWorkspaceTree: (projectId: string | undefined, options: { enabled: boolean }) => {
		harness.workspaceTreeOptions(projectId, options);
		return { data: undefined, error: undefined, isLoading: false, refetch: vi.fn() };
	},
}));

vi.mock("@/features/chat/hooks/use-pi-chat", () => ({
	usePiChat: (modelSelection: unknown, options: Record<string, unknown>) => {
		harness.piChatCalls.push({ modelSelection, options });
		return harness.piChat;
	},
}));

vi.mock("@/features/chat/hooks/use-chat-workspace-actions", () => ({
	useChatWorkspaceActions: () => ({
		addWorkspaceAttachment: vi.fn(),
		browseProjectDirectories: vi.fn(),
		clearUploadedAttachments: harness.clearUploadedAttachments,
		clearWorkspaceAttachments: harness.clearWorkspaceAttachments,
		createProject: vi.fn(),
		deleteSessionForWorkspace: vi.fn(),
		handleAttach: vi.fn(),
		removeUploadedAttachment: vi.fn(),
		removeWorkspaceAttachment: vi.fn(),
		renameProject: vi.fn(),
		restoreAttachments: harness.restoreAttachments,
		resumeSessionForWorkspace: vi.fn(),
		resumeSessionForWorkspaceWithResult: harness.resumeSessionForWorkspaceWithResult,
		selectProject: harness.selectProject,
		startNewSessionForWorkspace: vi.fn(),
		startNewSessionInProject: vi.fn(),
		unregisterProject: vi.fn(),
	}),
}));

vi.mock("@/features/chat/hooks/use-chat-view", () => ({
	buildContextSuggestions: () => harness.suggestions,
}));

vi.mock("@/features/chat/hooks/use-skip-pending-question", () => ({
	useSkipPendingQuestion: vi.fn(),
}));

vi.mock("@/features/chat/hooks/composer-assistance", () => ({
	useComposerInlineCompletion: () => ({
		inlineCompletion:
			harness.completion.inlineCompletion === undefined
				? undefined
				: { ...harness.completion.inlineCompletion, onDismiss: harness.historyDismiss },
		onDraftChange: harness.completion.onDraftChange,
	}),
	useComposerIntentAvailability: () => ({
		available: true,
		enabled: true,
		keySource: "settings",
		refresh: vi.fn(),
		status: "ready",
	}),
	useComposerIntentRouting: () => harness.composerIntent,
}));

vi.mock("@/features/workspace/lib/workspace-file", () => ({
	loadWorkspaceFile: vi.fn(),
}));

vi.mock("@/features/chat/lib/chat-client", () => ({
	chatClient: {
		loadSession: vi.fn(),
		loadSubagentSession: vi.fn(),
		runChatCommand: harness.runChatCommand,
		getSessionTree: harness.getSessionTree,
	},
}));

vi.mock("@/components/layout/use-chat-shell-state", () => ({
	useChatShellState: (
		_modelsData: unknown,
		options: { rightPanel: RightPanel; onRightPanelChange: (panel: RightPanel) => void },
	) => ({
		commandPaletteOpen: false,
		handleResourceCanvasResizeStart: vi.fn(),
		handleResourceCanvasWidthChange: vi.fn(),
		handleThemePreferenceChange: vi.fn(),
		modelKey: undefined,
		modelSelection: undefined,
		models: [],
		openArtifact: harness.openArtifact,
		openPanelAction: harness.openPanelAction,
		openWorkspacePath: vi.fn(),
		reopenRightPanel: vi.fn(),
		resourceCanvasWidth: 420,
		rightPanel: options.rightPanel,
		selectedArtifacts: {},
		selectedWorkspacePath: null,
		setCommandPaletteOpen: vi.fn(),
		setModelKey: vi.fn(),
		setRightPanel: (panel: RightPanel) => {
			harness.setRightPanel(panel);
			options.onRightPanelChange(panel);
		},
		setSelectedWorkspacePath: vi.fn(),
		// The real hook returns a `useCallback` whose identity changes when the
		// model list reloads. Returning a fresh wrapper on every render reproduces
		// that, which is what makes the thinking-level dedupe observable.
		setThinkingLevel: (level: Parameters<typeof harness.setThinkingLevel>[0]) => harness.setThinkingLevel(level),
		themePreference: "system",
		thinkingLevel: undefined,
	}),
}));

vi.mock("@/features/settings/components/use-settings-actions", () => ({ useSettingsActions: () => ({}) }));

vi.mock("@/components/layout/chat-header", () => ({
	useChatWorkspaceHeader: () => ({ center: null, left: null, right: null }),
}));

vi.mock("@/components/layout/chat-workspace-dialogs", () => ({
	useChatWorkspaceDialogs: () => ({
		forkPickerEntries: null,
		setForkPickerEntries: harness.setForkPickerEntries,
		setSettingsDialogOpen: vi.fn(),
		setSettingsInitialTab: vi.fn(),
		settingsDialogOpen: false,
		settingsInitialTab: undefined,
	}),
}));

vi.mock("@/features/sessions/hooks/use-agent-tabs", () => ({
	useAgentTabs: ({ activeProjectId, rootSessionId }: { activeProjectId?: string; rootSessionId?: string }) => ({
		activeTabId: harness.activeTabId,
		closeTab: vi.fn(),
		conversation: { marker: "child" },
		openChildTab: vi.fn(),
		selectedChild: undefined,
		selectTab: (tab: string) => {
			// Mirror the real hook: the selected tab becomes the active tab, so
			// the URL mirror does not re-select a tab that is already open.
			harness.activeTabId = tab;
			harness.selectTab(tab);
			harness.selectScopedTab(activeProjectId, rootSessionId, tab);
		},
		tabs: [],
	}),
}));

vi.mock("@/features/sessions/hooks/use-session-tree", () => ({
	useSessionTree: () => ({
		highlightedTranscriptMessageId: harness.selectedTreeMessageId,
		isSessionTreeStreaming: false,
		refreshSessionTree: vi.fn(),
		rewindSessionTree: vi.fn(),
		selectSessionTreeEntry: vi.fn(),
		selectedSessionTreeEntryId: undefined,
		sessionTreeError: undefined,
		sessionTreeLoading: false,
		sessionTreeSnapshot: undefined,
	}),
}));

export { harness };

export function useWorkspaceFixture({ projectId, sessionId }: ChatWorkspaceSelection = {}) {
	const session = useWorkspaceSession({ projectId });
	const conversation = useConversation({ session, projectId, sessionId });
	const composerState = useChatWorkspaceComposerState();
	const dialogState = useChatWorkspaceDialogs();
	const panels = useWorkspacePanels({ session, conversation, composerState, projectId, sessionId });
	const composer = useComposerState({ session, conversation, composerState, panels, dialogState });
	const dialogs = useWorkspaceDialogs({ session, conversation, composer, dialogState });
	return { session, panels, composer, dialogs };
}

export function assistantMessage(id: string, text: string): ChatMessage {
	return { id, parts: [{ text, type: "text" }], role: "assistant" };
}

export function userMessage(id: string, text: string): ChatMessage {
	return { id, parts: [{ text, type: "text" }], role: "user" };
}

export function project(projectId: string, name: string) {
	return {
		createdAt: "2026-01-01T00:00:00.000Z",
		name,
		pathLabel: `/work/${name}`,
		projectId,
		sessionCount: 0,
		status: "active",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
}

function resetHarness() {
	harness.commands = [];
	harness.uploaded = [];
	harness.workspace = [];
	harness.piChat.getSessionMetadata.mockReturnValue({ sessionId: "session-a" });
	harness.projectsData = { projects: [] };
	harness.piChatCalls = [];
	harness.route.panel = undefined;
	harness.route.tab = undefined;
	harness.route.setWorkspaceLocation.mockImplementation((next: { panel?: WorkspacePanelId; tab?: WorkspaceTab }) => {
		if ("panel" in next) harness.route.panel = next.panel;
		if ("tab" in next) harness.route.tab = next.tab;
	});
	harness.piChat = {
		...harness.piChat,
		activityLabel: undefined,
		messages: [],
		planLabel: undefined,
		presentation: harness.emptyPresentation as PrimeAgentSessionPresentation,
		queue: { steering: [], followUp: [] },
		sessionMetadata: {},
		status: "ready",
	};
	harness.composerIntent.command = undefined;
	harness.completion.inlineCompletion = undefined;
	harness.activeTabId = "main";
	harness.selectedTreeMessageId = undefined;
	vi.clearAllMocks();
}

beforeEach(resetHarness);
afterEach(() => {
	getQueryClient().clear();
	vi.clearAllMocks();
});
