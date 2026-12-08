import type { PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runWorkspaceAction } from "@/features/chat/lib/chat-error-notify";
import type { RightPanelData } from "@/components/layout/right-panel-data";
import type { RightPanel } from "@/lib/layout/canvas-utils";
import type { SessionView } from "@/components/layout/right-panel-registry";
import { ChatWorkspaceShell } from "@/components/layout/chat-workspace-shell";
import { AgentTabBar } from "@/features/sessions/components/agent-tab-bar";
import { EMPTY_CHAT_TRANSCRIPT_SUMMARY } from "@/features/sessions/lib/transcript-summary";
import { notify } from "@/lib/notify";

vi.mock("@/lib/notify", () => ({
	notify: {
		error: vi.fn(),
		message: vi.fn(),
		success: vi.fn(),
	},
}));

vi.mock("@/features/chat/components/agent-chat", () => ({
	AgentChat: () => <div data-testid="chat-panel" />,
}));

vi.mock("@/components/layout/chat-workspace-dialogs", () => ({
	ChatCommandPaletteOverlay: () => null,
	ChatWorkspaceOverlayDialogs: () => null,
	useChatWorkspaceDialogs: () => ({}),
}));

vi.mock("@/components/layout/right-panel-shell", () => ({
	RightPanelShell: ({ data }: { data: RightPanelData }) =>
		data.rightPanel ? <div data-fleet-panel-focus data-testid="side-panel" tabIndex={-1} /> : null,
}));

const { workspaceFixture } = vi.hoisted(() => ({
	workspaceFixture: vi.fn(),
}));

vi.mock("@/features/chat/hooks/use-workspace-session", () => ({
	useWorkspaceSession: () => ({ ...workspaceFixture().session, shell: workspaceFixture().panels }),
}));
vi.mock("@/features/chat/hooks/use-conversation", () => ({
	useConversation: () => ({
		...workspaceFixture().conversation,
		agentTabs: workspaceFixture().agentTabs,
		sessions: workspaceFixture().session.sessions,
		sessionMetadata: { sessionId: workspaceFixture().session.activeSessionId },
	}),
}));
vi.mock("@/features/chat/hooks/use-workspace-panels", () => ({
	useWorkspacePanels: () => ({
		...workspaceFixture().panels,
		actions: workspaceFixture().session,
		chrome: workspaceFixture().chrome,
		openArtifactInColumn: workspaceFixture().conversation.openArtifact,
	}),
}));
vi.mock("@/features/chat/hooks/use-composer-state", () => ({
	useComposerState: () => workspaceFixture().composer,
}));
vi.mock("@/features/chat/hooks/use-workspace-dialogs", () => ({
	useWorkspaceDialogs: () => workspaceFixture().dialogs,
}));

const emptyPresentation: PrimeAgentSessionPresentation = {
	revision: 0,
	userBash: [],
	rlmChildren: [],
	refinements: [],
	artifactRuns: [],
};

function createWorkspaceData(startNewSession: () => Promise<unknown>) {
	const composer = {
		chatMode: "agent" as const,
		clearUploadedAttachments: vi.fn(),
		clearWorkspaceAttachments: vi.fn(),
		effortPickerOpen: false,
		handleAttach: vi.fn(),
		handleLocalSlashSubmit: vi.fn(),
		handleSlashCommandSelect: vi.fn(),
		infoDescription: undefined,
		inputSuggestionItems: [],
		workspaceReferenceSuggestions: [],
		modelKey: undefined,
		modelPickerOpen: false,
		models: [],
		removeUploadedAttachment: vi.fn(),
		removeWorkspaceAttachment: vi.fn(),
		addWorkspaceAttachment: vi.fn(),
		restoreAttachments: vi.fn(),
		setChatMode: vi.fn(),
		setEffortPickerOpen: vi.fn(),
		setModelKey: vi.fn(),
		setModelPickerOpen: vi.fn(),
		setThinkingLevel: vi.fn(),
		slashCommands: [],
		thinkingLevel: "off",
		uploadedAttachments: [],
		workspaceAttachments: [],
		inlineCompletion: undefined,
		onComposerDraftChange: vi.fn(),
	};

	return {
		session: {
			activeSessionId: "session-1",
			activeProjectId: undefined,
			openPanelAction: vi.fn(),
			projects: [],
			projectSessions: [],
			sessions: [],
			browseProjectDirectories: vi.fn(),
			createProject: vi.fn(),
			deleteSession: vi.fn(),
			renameProject: vi.fn(),
			renameSession: vi.fn(),
			resumeSession: vi.fn(),
			selectProject: vi.fn(),
			startNewSession,
			startNewSessionInProject: vi.fn(),
			unregisterProject: vi.fn(),
		},
		conversation: {
			activityLabel: undefined,
			artifactRuns: [],
			deleteQueuedMessage: vi.fn(),
			editQueuedMessage: vi.fn(),
			error: null,
			messages: [],
			openArtifact: vi.fn(),
			openPanelAction: vi.fn(),
			persistOpenUIArtifact: vi.fn(),
			presentation: emptyPresentation,
			queue: { steering: [], followUp: [] },
			sendMessage: vi.fn(),
			status: "ready",
			stop: vi.fn(),
		},
		agentTabs: {
			activeTabId: "main",
			closeTab: vi.fn(),
			conversation: {
				status: "ready",
				loading: false,
				messages: [],
				presentation: emptyPresentation,
				refresh: vi.fn(),
				sendMessage: vi.fn(),
				sending: false,
				stop: vi.fn(),
			},
			openChildTab: vi.fn(),
			selectedChild: undefined,
			selectTab: vi.fn(),
			tabs: [{ id: "main", label: "Main agent", kind: "main" }],
		},
		composer,
		panels: {
			chatPanelData: {
				artifactRuns: [],
				chatMode: "agent",
				loadSession: vi.fn(),
				loadSubagentSession: vi.fn(),
				models: [],
				transcriptSummary: EMPTY_CHAT_TRANSCRIPT_SUMMARY,
				presentation: emptyPresentation,
				queue: { steering: [], followUp: [] },
				refreshResources: vi.fn(),
				resources: null,
				resourcesError: null as Error | null,
				resourcesRefreshing: false,
				resourcesLoading: false,
				reopenRightPanel: vi.fn(),
				rightPanel: null as RightPanel,
				selectedArtifacts: {},
				sessionId: "session-1",
				setRightPanel: vi.fn(),
				status: "ready",
			},
			handleResourceCanvasResizeStart: vi.fn(),
			handleResourceCanvasWidthChange: vi.fn(),
			sessionView: undefined as SessionView | undefined,
			resourceCanvasWidth: 360,
			rightPanel: null as RightPanel,
			setRightPanel: vi.fn(),
			settingsActions: {
				onThemePreferenceChange: vi.fn(),
				saveSettings: vi.fn(),
				settings: null,
				settingsError: null,
				settingsLoading: false,
				themePreference: "system",
			},
			workspacePanelData: {
				loadWorkspaceFile: vi.fn(),
				openWorkspacePath: vi.fn(),
				refreshWorkspace: vi.fn(),
				selectedWorkspacePath: null,
				setSelectedWorkspacePath: vi.fn(),
				workspaceError: null,
				workspaceLoading: false,
				workspaceTree: null,
			},
		},
		dialogs: {
			commandPaletteOpen: false,
			forkFromEntry: null,
			forkPickerEntries: null,
			setCommandPaletteOpen: vi.fn(),
			setForkPickerEntries: vi.fn(),
			setSettingsDialogOpen: vi.fn(),
			setSettingsInitialTab: vi.fn(),
			settingsDialogOpen: false,
			settingsInitialTab: undefined,
		},
		chrome: {
			handleThemePreferenceChange: vi.fn(),
			header: {
				left: <div />,
				center: (
					<AgentTabBar
						tabs={[{ id: "main", label: "Main agent", kind: "main" }]}
						value="main"
						onValueChange={vi.fn()}
						onNewSession={() => runWorkspaceAction(() => startNewSession())}
					/>
				),
				right: <div />,
			},
			themePreference: "system",
		},
	};
}

describe("ChatWorkspaceShell new session chrome", () => {
	beforeEach(() => {
		vi.mocked(notify.error).mockClear();
		window.localStorage.clear();
	});

	it("starts a session from the header control and the sidebar New chat action", async () => {
		const startNewSession = vi.fn().mockResolvedValue({ sessionId: "session-2" });
		workspaceFixture.mockReturnValue(createWorkspaceData(startNewSession));

		render(<ChatWorkspaceShell />);

		expect(screen.getByRole("link", { name: "Skip to conversation" }).getAttribute("href")).toBe("#conversation");
		expect(document.getElementById("conversation")?.tagName).toBe("DIV");
		expect(screen.getAllByRole("main")).toHaveLength(1);

		const newChatButtons = screen.getAllByRole("button", { name: "New chat" });
		const headerNewChat = newChatButtons.find((button) => button.getAttribute("data-testid") === "new-chat-tab");
		const sidebarNewChat = newChatButtons.find((button) => button.getAttribute("data-testid") !== "new-chat-tab");
		expect(headerNewChat).toBeTruthy();
		expect(sidebarNewChat).toBeTruthy();

		fireEvent.click(headerNewChat!);
		await waitFor(() => expect(startNewSession).toHaveBeenCalledTimes(1));

		fireEvent.click(sidebarNewChat!);
		await waitFor(() => expect(startNewSession).toHaveBeenCalledTimes(2));
	});

	it("surfaces create failures from the header New chat control", async () => {
		const startNewSession = vi.fn().mockRejectedValue(new Error("Unable to create session"));
		workspaceFixture.mockReturnValue(createWorkspaceData(startNewSession));

		render(<ChatWorkspaceShell />);
		fireEvent.click(screen.getByTestId("new-chat-tab"));

		await waitFor(() => expect(notify.error).toHaveBeenCalledWith("Unable to create session"));
	});

	it("focuses the side panel first and falls back to the chat-column panel", () => {
		const data = createWorkspaceData(vi.fn());
		data.agentTabs.activeTabId = "session";
		data.panels.rightPanel = "workspace";
		data.panels.chatPanelData.rightPanel = "workspace";
		workspaceFixture.mockReturnValue(data);
		const { rerender } = render(<ChatWorkspaceShell />);

		fireEvent.keyDown(document, { code: "KeyP", ctrlKey: true, shiftKey: true });
		expect(document.activeElement).toBe(screen.getByTestId("side-panel"));

		data.panels.rightPanel = null;
		data.panels.chatPanelData.rightPanel = null;
		rerender(<ChatWorkspaceShell />);
		fireEvent.keyDown(document, { code: "KeyP", ctrlKey: true, shiftKey: true });
		expect(document.activeElement).toBe(screen.getByTestId("chat-column-session"));
	});

	it("shows Insights by default in the Session tab", async () => {
		const data = createWorkspaceData(vi.fn());
		data.agentTabs.activeTabId = "session";
		workspaceFixture.mockReturnValue(data);
		render(<ChatWorkspaceShell />);

		expect(screen.getByRole("tab", { name: "Insights" }).getAttribute("aria-selected")).toBe("true");
		expect(await screen.findByRole("region", { name: "Session insights" })).toBeTruthy();
	});

	it("offers a Skills retry after an error and disables it during a refresh", async () => {
		const data = createWorkspaceData(vi.fn());
		data.agentTabs.activeTabId = "session";
		data.panels.sessionView = "resources";
		data.panels.chatPanelData.resourcesError = new Error("Could not load skills");
		workspaceFixture.mockReturnValue(data);
		const { rerender } = render(<ChatWorkspaceShell />);

		expect(await screen.findByText("Unable to load resources")).toBeTruthy();
		const refresh = screen.getByRole("button", { name: "Refresh skills" });
		fireEvent.click(refresh);
		expect(data.panels.chatPanelData.refreshResources).toHaveBeenCalledOnce();

		data.panels.chatPanelData.resourcesRefreshing = true;
		rerender(<ChatWorkspaceShell />);
		expect(refresh.hasAttribute("disabled")).toBe(true);
	});
});
