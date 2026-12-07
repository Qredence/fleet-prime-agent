import type { PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import type { UploadedAttachment, WorkspaceAttachment } from "@prime-agent/web-protocol/fleet-contract";
import type { ChatMessage, ChatStatus } from "@prime-agent/web-protocol/chat-types";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getQueryClient } from "@/lib/query-client";
import type { WorkspacePanelId, WorkspaceTab } from "@/lib/layout/right-panel-ids";
import type { RightPanel } from "@/lib/layout/canvas-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Behavioural coverage for `useChatWorkspaceData`.
 *
 * This hook is the chat workspace's composition root: 653 lines that own project
 * scoping, the session lifecycle wiring, and the composer projection. The only
 * other coverage is `chat-workspace-shell.test.tsx`, which replaces the hook
 * with a stub, so none of the logic below was previously exercised.
 *
 * The collaborators are mocked because they own the network, the browser
 * storage, and the rendered chrome. Everything asserted here is either this
 * module's own derived state or the arguments it hands a collaborator — never a
 * collaborator's internals.
 */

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
	useChatSuggestions: () => harness.suggestions,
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

const { useChatWorkspaceData } = await import("@/features/chat/hooks/use-chat-workspace-data");

function assistantMessage(id: string, text: string): ChatMessage {
	return { id, parts: [{ text, type: "text" }], role: "assistant" };
}

function userMessage(id: string, text: string): ChatMessage {
	return { id, parts: [{ text, type: "text" }], role: "user" };
}

function project(projectId: string, name: string) {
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

describe("route-selected project", () => {
	it("uses the route project instead of the first project", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };

		const { result } = renderHook(() => useChatWorkspaceData({ projectId: "project-b" }));

		expect(result.current.session.activeProjectId).toBe("project-b");
		expect(harness.piChatCalls.at(-1)?.options.projectId).toBe("project-b");
	});

	it("falls back to the first project when the route has none yet", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.session.activeProjectId).toBe("project-a");
	});

	it("leaves the project unset when there is no route project and no project list", () => {
		harness.projectsData = { projects: [] };

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.session.activeProjectId).toBeUndefined();
	});

	it("remembers the active project for the `/` redirect", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha")] };

		renderHook(() => useChatWorkspaceData({ projectId: "project-a" }));

		expect(harness.rememberProject).toHaveBeenCalledWith("project-a");
	});

	it("re-scopes the chat session when the route project changes", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };

		const { rerender, result } = renderHook(
			({ projectId }: { projectId: string }) => useChatWorkspaceData({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);
		expect(result.current.session.activeProjectId).toBe("project-a");
		expect(harness.piChatCalls.at(-1)?.options.projectId).toBe("project-a");

		rerender({ projectId: "project-b" });

		expect(result.current.session.activeProjectId).toBe("project-b");
		// The chat session is re-scoped, which is what makes a project switch reset
		// the conversation rather than continue the previous project's session.
		expect(harness.piChatCalls.at(-1)?.options.projectId).toBe("project-b");
	});
});

describe("session lifecycle", () => {
	it("passes the route selection into the chat session", () => {
		renderHook(() => useChatWorkspaceData({ projectId: "project-a", sessionId: "session-a" }));

		const options = harness.piChatCalls.at(-1)?.options;
		expect(options?.initialSessionMetadata).toEqual({ projectId: "project-a", sessionId: "session-a" });
		expect(typeof options?.persistSession).toBe("function");
	});

	it("resumes the route session only when it differs from the live session", async () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		const { rerender } = renderHook(
			({ sessionId }: { sessionId: string }) => useChatWorkspaceData({ projectId: "project-a", sessionId }),
			{ initialProps: { sessionId: "session-a" } },
		);
		expect(harness.resumeSessionForWorkspaceWithResult).not.toHaveBeenCalled();

		rerender({ sessionId: "session-b" });
		await waitFor(() =>
			expect(harness.resumeSessionForWorkspaceWithResult).toHaveBeenCalledWith({
				projectId: "project-a",
				sessionId: "session-b",
			}),
		);

		// Returning to a session that is already live (Back/Forward) never re-POSTs.
		harness.resumeSessionForWorkspaceWithResult.mockClear();
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		rerender({ sessionId: "session-a" });
		expect(harness.resumeSessionForWorkspaceWithResult).not.toHaveBeenCalled();
	});

	it("applies the presentation thinking level to the shell", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		renderHook(() => useChatWorkspaceData());

		expect(harness.setThinkingLevel).toHaveBeenCalledWith("high");
	});

	it("does not re-apply the same thinking level for the same session", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		const { rerender } = renderHook(() => useChatWorkspaceData());
		harness.setThinkingLevel.mockClear();
		rerender();
		rerender();

		expect(harness.setThinkingLevel).not.toHaveBeenCalled();
	});

	it("applies a changed thinking level", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		const { rerender } = renderHook(() => useChatWorkspaceData());
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "low",
		} as PrimeAgentSessionPresentation;
		rerender();

		expect(harness.setThinkingLevel).toHaveBeenLastCalledWith("low");
	});

	it("re-applies the same thinking level when the session changes", () => {
		harness.piChat.sessionMetadata = { sessionId: "session-a" };
		harness.piChat.presentation = {
			...harness.emptyPresentation,
			thinkingLevel: "high",
		} as PrimeAgentSessionPresentation;

		const { rerender } = renderHook(() => useChatWorkspaceData());
		harness.piChat.sessionMetadata = { sessionId: "session-b" };
		harness.setThinkingLevel.mockClear();
		rerender();

		expect(harness.setThinkingLevel).toHaveBeenCalledWith("high");
	});
});

describe("composer projection", () => {
	it("describes the queue ahead of the activity label", () => {
		harness.piChat.activityLabel = "Working";
		harness.piChat.queue = { followUp: [], steering: ["one steering message"] };

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.composer.infoDescription).toBe("1 steering message queued");
	});

	it("falls back to the activity label, then the plan label", () => {
		harness.piChat.activityLabel = "Working";
		const { result, rerender } = renderHook(() => useChatWorkspaceData());
		expect(result.current.composer.infoDescription).toBe("Working");

		harness.piChat.activityLabel = undefined;
		harness.piChat.planLabel = "Reviewing the plan";
		rerender();
		expect(result.current.composer.infoDescription).toBe("Reviewing the plan");
	});

	it("offers no input suggestions for an empty conversation", () => {
		harness.piChat.messages = [];

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.composer.inputSuggestionItems).toEqual([]);
	});

	it("withholds input suggestions while a turn is live", () => {
		harness.piChat.messages = [userMessage("m1", "hello"), assistantMessage("m2", "hi")];
		harness.piChat.status = "streaming";

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.composer.inputSuggestionItems).toEqual([]);
	});

	it("offers input suggestions once an assistant message has settled", () => {
		harness.piChat.messages = [userMessage("m1", "hello"), assistantMessage("m2", "hi")];
		harness.piChat.status = "ready";

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.composer.inputSuggestionItems).toEqual(harness.suggestions);
	});

	it("withholds input suggestions when the last message is from the user", () => {
		harness.piChat.messages = [assistantMessage("m1", "hi"), userMessage("m2", "again")];
		harness.piChat.status = "ready";

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.composer.inputSuggestionItems).toEqual([]);
	});

	it("prefers a recognised command over the history completion", () => {
		harness.composerIntent.command = { command: "compact", forValue: "make this shorter" };
		harness.completion.inlineCompletion = { forValue: "make this", mode: "append", text: " shorter" };

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.composer.inlineCompletion).toMatchObject({
			forValue: "make this shorter",
			mode: "replace",
			text: "/compact",
		});
	});

	it("falls back to the history completion when no command was recognised", () => {
		harness.composerIntent.command = undefined;
		harness.completion.inlineCompletion = { forValue: "ship", mode: "append", text: " it" };

		const { result } = renderHook(() => useChatWorkspaceData());

		expect(result.current.composer.inlineCompletion).toMatchObject({
			forValue: "ship",
			mode: "append",
			text: " it",
		});
	});

	it("dismisses both the command and the history completion it was coalesced over", () => {
		harness.composerIntent.command = { command: "compact", forValue: "make this shorter" };
		harness.completion.inlineCompletion = { forValue: "make this", mode: "append", text: " shorter" };

		const { result } = renderHook(() => useChatWorkspaceData());
		act(() => {
			result.current.composer.inlineCompletion?.onDismiss?.();
		});

		expect(harness.composerIntent.dismissCommand).toHaveBeenCalled();
		expect(harness.historyDismiss).toHaveBeenCalled();
	});

	it("dismisses only the command when no history completion was coalesced", () => {
		harness.composerIntent.command = { command: "compact", forValue: "make this shorter" };
		harness.completion.inlineCompletion = undefined;

		const { result } = renderHook(() => useChatWorkspaceData());
		act(() => {
			result.current.composer.inlineCompletion?.onDismiss?.();
		});

		expect(harness.composerIntent.dismissCommand).toHaveBeenCalled();
		expect(harness.historyDismiss).not.toHaveBeenCalled();
	});

	it("publishes a draft change to both the intent router and the completion provider", () => {
		const { result } = renderHook(() => useChatWorkspaceData());

		act(() => {
			result.current.composer.onComposerDraftChange("refactor the parser");
		});

		expect(harness.composerIntent.onDraftChange).toHaveBeenCalledWith("refactor the parser");
		expect(harness.completion.onDraftChange).toHaveBeenCalledWith("refactor the parser");
	});
});

describe("panel actions", () => {
	it("refuses a panel action that targets another project", () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };
		const { result } = renderHook(() => useChatWorkspaceData({ projectId: "project-a" }));

		act(() => {
			result.current.conversation.openPanelAction({ panel: "workspace", projectId: "project-b" });
		});

		expect(harness.openPanelAction).not.toHaveBeenCalled();
		expect(harness.notifyError).toHaveBeenCalledWith("This panel action targets a different project.");
	});

	it("applies a panel action for the active project without switching", () => {
		const { result } = renderHook(() => useChatWorkspaceData({ projectId: "project-a" }));

		act(() => {
			result.current.conversation.openPanelAction({ panel: "workspace" });
		});

		expect(harness.openPanelAction).toHaveBeenCalledWith({ panel: "workspace" });
		expect(harness.selectProject).not.toHaveBeenCalled();
	});

	it("navigates to the target project before applying a sidebar panel action", async () => {
		harness.projectsData = { projects: [project("project-a", "Alpha"), project("project-b", "Beta")] };
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useChatWorkspaceData({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		await act(async () => {
			result.current.session.openPanelAction({ panel: "workspace", projectId: "project-b" });
			await Promise.resolve();
		});

		expect(harness.selectProject).toHaveBeenCalledWith("project-b");
		expect(harness.openPanelAction).not.toHaveBeenCalled();

		// The destination project and its session become live after navigation.
		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });
		await waitFor(() =>
			expect(harness.openPanelAction).toHaveBeenCalledWith({ panel: "workspace", projectId: "project-b" }),
		);
	});

	it.each([
		["artifacts", "artifacts"],
		["resources", "session"],
	] as const)("opens %s using the destination session's tab scope", async (panel, tab) => {
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useChatWorkspaceData({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		await act(async () => result.current.session.openPanelAction({ panel, projectId: "project-b" }));
		expect(harness.selectTab).not.toHaveBeenCalled();

		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });
		await waitFor(() =>
			expect(harness.selectScopedTab).toHaveBeenCalledExactlyOnceWith("project-b", "session-b", tab),
		);
		if (panel === "resources") {
			rerender({ projectId: "project-b" });
			expect(result.current.panels.sessionView).toBe("resources");
		}
	});

	it("supersedes a pending cross-project panel action", async () => {
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useChatWorkspaceData({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		await act(async () => {
			result.current.session.openPanelAction({ panel: "resources", projectId: "project-b" });
			await Promise.resolve();
		});
		expect(harness.selectTab).not.toHaveBeenCalled();

		await act(async () => {
			result.current.session.openPanelAction({ panel: "artifacts", projectId: "project-a" });
		});
		expect(harness.selectTab).toHaveBeenCalledWith("artifacts");

		// The dropped cross-project request must not apply after landing.
		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });
		expect(harness.selectTab).not.toHaveBeenCalledWith("session");
	});

	it("keeps the newest pending panel request for the destination project", async () => {
		const { result, rerender } = renderHook(
			({ projectId }: { projectId: string }) => useChatWorkspaceData({ projectId }),
			{ initialProps: { projectId: "project-a" } },
		);

		act(() => result.current.session.openPanelAction({ panel: "artifacts", projectId: "project-b" }));
		act(() => result.current.session.openPanelAction({ panel: "resources", projectId: "project-b" }));
		expect(harness.selectTab).not.toHaveBeenCalled();

		harness.piChat.sessionMetadata = { projectId: "project-b", sessionId: "session-b" };
		rerender({ projectId: "project-b" });

		await waitFor(() =>
			expect(harness.selectScopedTab).toHaveBeenCalledExactlyOnceWith("project-b", "session-b", "session"),
		);
	});

	it("returns to the main agent when the URL drops the panel it owned", () => {
		harness.activeTabId = "artifacts";
		harness.route.panel = "artifacts";
		harness.route.tab = "artifacts";
		const { rerender } = renderHook(() => useChatWorkspaceData());
		expect(harness.selectTab).not.toHaveBeenCalled();

		// A new session navigates with `resetSearch`, so the URL no longer
		// addresses a chat-column view and the column has to close.
		harness.route.panel = undefined;
		harness.route.tab = undefined;
		rerender();

		expect(harness.selectTab).toHaveBeenCalledExactlyOnceWith("main");
	});

	it("leaves a locally selected tab open while the URL is unchanged", () => {
		const { rerender } = renderHook(() => useChatWorkspaceData());

		// The tab is selected before the URL catches up; an unchanged search must
		// not pull the column back to the main chat.
		harness.activeTabId = "artifacts";
		rerender();

		expect(harness.selectTab).not.toHaveBeenCalled();
	});

	it("opens Main agent and reveals the selected tree message only when it is in the transcript", () => {
		harness.selectedTreeMessageId = "session-a-m1";
		const { result, rerender } = renderHook(() => useChatWorkspaceData());
		expect(result.current.panels.chatPanelData.viewSessionTreeMessage).toBeUndefined();

		harness.piChat.messages = [userMessage("session-a-m1", "Earlier question")];
		rerender();
		act(() => result.current.panels.chatPanelData.viewSessionTreeMessage?.());

		expect(harness.selectTab).toHaveBeenCalledExactlyOnceWith("main");
		expect(result.current.conversation.highlightedTranscriptMessageId).toBe("session-a-m1");
		expect(result.current.conversation.revealTranscriptMessage).toMatchObject({
			messageId: "session-a-m1",
			requestId: 1,
		});
		act(() => result.current.panels.chatPanelData.viewSessionTreeMessage?.());
		expect(result.current.conversation.revealTranscriptMessage).toMatchObject({
			messageId: "session-a-m1",
			requestId: 2,
		});
	});

	it("opens an artifact in the Artifacts chat tab instead of the side panel", () => {
		const { result } = renderHook(() => useChatWorkspaceData());

		act(() => {
			result.current.conversation.openArtifact("artifact-1");
		});

		expect(harness.openArtifact).toHaveBeenCalledWith("artifact-1", "artifacts");
		expect(harness.selectTab).toHaveBeenCalledWith("artifacts");
		expect(harness.setRightPanel).not.toHaveBeenCalled();
	});

	it("stops loading the workspace tree when the active tab leaves Session Skills", () => {
		harness.route.panel = "resources";
		harness.activeTabId = "session";
		const { rerender } = renderHook(() => useChatWorkspaceData());
		expect(harness.workspaceTreeOptions).toHaveBeenLastCalledWith(undefined, { enabled: true });

		harness.activeTabId = "main";
		rerender();
		expect(harness.workspaceTreeOptions).toHaveBeenLastCalledWith(undefined, { enabled: false });
	});

	it("opens the session tree in the Session chat tab instead of the side panel", () => {
		const { result, rerender } = renderHook(() => useChatWorkspaceData());

		act(() => {
			result.current.panels.setRightPanel("session-tree");
		});
		rerender();

		expect(harness.selectTab).toHaveBeenCalledWith("session");
		expect(result.current.panels.sessionView).toBe("session-tree");
		expect(harness.setRightPanel).not.toHaveBeenCalled();
	});

	it("returns to the main agent when the artifacts shortcut is pressed again", () => {
		harness.activeTabId = "artifacts";
		const { result } = renderHook(() => useChatWorkspaceData());

		act(() => {
			result.current.panels.toggleChatTab("artifacts");
		});

		expect(harness.selectTab).toHaveBeenCalledWith("main");
		expect(harness.setRightPanel).not.toHaveBeenCalled();
	});
});

describe("slash command routing", () => {
	it("leaves prompt commands as turns even when a builtin shares the name", () => {
		harness.commands = [
			{ name: "new", source: "builtin" },
			{ name: "new", source: "prompt" },
		];
		const { result } = renderHook(() => useChatWorkspaceData());
		expect(result.current.composer.handleLocalSlashSubmit("/new")).toBe(false);
		expect(result.current.composer.handleSlashCommandSelect({ id: "new" })).toBe(false);
		expect(harness.piChat.startNewSession).not.toHaveBeenCalled();
	});
	it.each([
		"/skill:review changes",
		"/extension-action now",
		"/usr/bin/foo is missing",
		"/unknown",
		"please /skill:review this",
		"see /usr/bin/foo",
	])("leaves unsupported slash input as a turn: %s", (input) => {
		const { result } = renderHook(() => useChatWorkspaceData());
		expect(result.current.composer.handleLocalSlashSubmit(input)).toBe(false);
		expect(harness.runChatCommand).not.toHaveBeenCalled();
	});
	it("leaves selected skill and extension commands as turns", () => {
		harness.commands = [
			{ name: "skill:review", source: "skill" },
			{ name: "extension-action", source: "extension" },
		];
		const { result } = renderHook(() => useChatWorkspaceData());
		for (const id of ["skill:review", "extension-action"]) {
			expect(result.current.composer.handleSlashCommandSelect({ id })).toBe(false);
		}
		expect(harness.runChatCommand).not.toHaveBeenCalled();
	});
	it.each([
		"session",
		"name",
		"context",
		"system-prompt",
		"export",
		"reload",
		"tree",
		"fork",
		"clone",
		"rename",
		"usage",
	])("preserves the server command route for %s", async (command) => {
		const { result } = renderHook(() => useChatWorkspaceData());
		await act(async () => {
			expect(result.current.composer.handleLocalSlashSubmit(`/${command} argument`)).toBe(true);
		});
		expect(harness.runChatCommand).toHaveBeenCalledWith({
			sessionId: "session-a",
			command: command === "rename" ? "name" : command === "usage" ? "context" : command,
			args: "argument",
		});
	});
	it("resumes a fork created with an explicit entry id", async () => {
		harness.runChatCommand.mockResolvedValueOnce({ newSessionId: "forked" });
		const { result } = renderHook(() => useChatWorkspaceData());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/fork entry");
		});
		expect(harness.piChat.resumeSession).toHaveBeenCalledWith({ sessionId: "forked" });
	});
	it("reports an empty fork candidate list", async () => {
		const { result } = renderHook(() => useChatWorkspaceData());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/fork");
		});
		expect(harness.piChat.appendLocalMessage).toHaveBeenCalledWith("No fork points available.");
		expect(harness.setForkPickerEntries).not.toHaveBeenCalled();
	});

	it("reports new-session failures", async () => {
		harness.piChat.startNewSession.mockRejectedValueOnce(new Error("create failed"));
		const { result } = renderHook(() => useChatWorkspaceData());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/new");
		});
		expect(harness.notifyError).toHaveBeenCalledWith("create failed");
	});
	it("restores openui attachments after failed submission", async () => {
		harness.uploaded = [
			{
				kind: "upload",
				attachmentId: "00000000-0000-4000-8000-000000000001",
				name: "file.txt",
				mimeType: "text/plain",
				size: 4,
			},
		];
		harness.workspace = [{ kind: "workspace", relativePath: "README.md", name: "README.md" }];
		harness.piChat.sendMessage.mockResolvedValueOnce(false);
		const { result } = renderHook(() => useChatWorkspaceData());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/openui draw a chart");
		});
		expect(harness.clearUploadedAttachments).toHaveBeenCalled();
		expect(harness.clearWorkspaceAttachments).toHaveBeenCalled();
		expect(harness.piChat.sendMessage).toHaveBeenCalledWith(
			expect.objectContaining({ text: "draw a chart", attachments: [...harness.workspace, ...harness.uploaded] }),
		);
		expect(harness.restoreAttachments).toHaveBeenCalledWith(harness.uploaded, harness.workspace);
	});
	it("copies assistant text locally", async () => {
		const writeText = vi.fn(async () => {});
		vi.stubGlobal("navigator", { clipboard: { writeText } });
		harness.piChat.messages = [
			assistantMessage("older", "old reply"),
			assistantMessage("a", "reply"),
			userMessage("u", "question"),
			{ ...assistantMessage("local", "context report"), source: "local" },
		];
		const { result } = renderHook(() => useChatWorkspaceData());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/copy");
		});
		expect(writeText).toHaveBeenCalledWith("reply");
		expect(harness.runChatCommand).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
	it("does not publish context in a different session", async () => {
		let resolve!: (payload: Record<string, unknown>) => void;
		harness.runChatCommand.mockImplementationOnce(
			() =>
				new Promise((done) => {
					resolve = done;
				}),
		);
		const { result } = renderHook(() => useChatWorkspaceData());
		act(() => {
			result.current.composer.handleLocalSlashSubmit("/context");
		});
		harness.piChat.getSessionMetadata.mockReturnValue({ sessionId: "session-b" });
		await act(async () => {
			resolve({ message: "context" });
		});
		expect(harness.piChat.appendLocalMessage).not.toHaveBeenCalled();
	});
	it("opens fork candidates and resumes a successful fork", async () => {
		harness.getSessionTree.mockResolvedValueOnce({
			nodes: [{ id: "entry", kind: "message", role: "user", preview: "question", children: [] }],
		});
		const { result } = renderHook(() => useChatWorkspaceData());
		await act(async () => {
			result.current.composer.handleLocalSlashSubmit("/fork");
		});
		expect(harness.setForkPickerEntries).toHaveBeenCalledWith([{ id: "entry", preview: "question" }]);
		harness.runChatCommand.mockResolvedValueOnce({ newSessionId: "forked" });
		await act(async () => {
			result.current.dialogs.forkFromEntry("entry");
		});
		expect(harness.piChat.resumeSession).toHaveBeenCalledWith({ sessionId: "forked" });
	});
});
