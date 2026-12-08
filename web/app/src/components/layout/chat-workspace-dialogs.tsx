import { lazy, Suspense, useState } from "react";
import { runWorkspaceAction } from "@/features/chat/lib/chat-error-notify";
import type { SettingsSectionId } from "@/features/settings/lib/settings-sections";
import type { ForkPickerEntry } from "@/features/chat/components/fork-picker-dialog";
import type { WorkspaceConversation } from "@/features/chat/hooks/use-conversation";
import type { WorkspaceDialogs } from "@/features/chat/hooks/use-workspace-dialogs";
import type { WorkspacePanels } from "@/features/chat/hooks/use-workspace-panels";

/** The dialog state the composer and dialogs workspace hooks share. */
export type WorkspaceDialogState = ReturnType<typeof useChatWorkspaceDialogs>;

/**
 * Owns settings and fork-picker dialog state for the chat workspace.
 */
export function useChatWorkspaceDialogs() {
	const [settingsDialogOpen, setSettingsDialogOpenState] = useState(false);
	const [settingsDialogEverOpened, setSettingsDialogEverOpened] = useState(false);
	const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsSectionId | undefined>(undefined);
	const [forkPickerEntries, setForkPickerEntriesState] = useState<Array<ForkPickerEntry> | null>(null);
	const [forkPickerDialogEverOpened, setForkPickerDialogEverOpened] = useState(false);

	const setSettingsDialogOpen = (open: boolean) => {
		if (open) setSettingsDialogEverOpened(true);
		setSettingsDialogOpenState(open);
	};

	const setForkPickerEntries = (entries: Array<ForkPickerEntry> | null) => {
		if (entries !== null) setForkPickerDialogEverOpened(true);
		setForkPickerEntriesState(entries);
	};

	return {
		forkPickerDialogEverOpened,
		forkPickerEntries,
		setForkPickerEntries,
		setSettingsDialogOpen,
		setSettingsInitialTab,
		settingsDialogEverOpened,
		settingsDialogOpen,
		settingsInitialTab,
	};
}

const LazyChatCommandPalette = lazy(() =>
	import("@/components/layout/chat-command-palette").then(({ ChatCommandPalette }) => ({
		default: ChatCommandPalette,
	})),
);
const LazySettingsDialog = lazy(() =>
	import("@/features/settings/components/settings-dialog").then(({ SettingsDialog }) => ({
		default: SettingsDialog,
	})),
);
const LazyForkPickerDialog = lazy(() =>
	import("@/features/chat/components/fork-picker-dialog").then(({ ForkPickerDialog }) => ({
		default: ForkPickerDialog,
	})),
);

/**
 * Renders the command palette overlay when it is open.
 *
 * @returns The command palette overlay when open; otherwise an empty fragment.
 */

export function ChatCommandPaletteOverlay({
	chrome,
	conversation,
	dialogs,
	panels,
	actions,
}: {
	chrome: WorkspacePanels["chrome"];
	conversation: Pick<WorkspaceConversation, "sessions" | "status" | "stop">;
	dialogs: WorkspaceDialogs;
	panels: Pick<WorkspacePanels, "setRightPanel">;
	actions: Pick<WorkspacePanels["actions"], "startNewSession" | "resumeSession">;
}) {
	return (
		<>
			{dialogs.commandPaletteOpen ? (
				<Suspense fallback={null}>
					<LazyChatCommandPalette
						open
						onOpenChange={dialogs.setCommandPaletteOpen}
						onNewSession={() => runWorkspaceAction(() => actions.startNewSession())}
						onStop={conversation.stop}
						onResumeSession={(sessionToResume) =>
							void actions.resumeSession({ sessionId: sessionToResume.sessionId })
						}
						onSetRightPanel={panels.setRightPanel}
						onThemeChange={chrome.handleThemePreferenceChange}
						sessions={conversation.sessions}
						isStreaming={conversation.status === "streaming"}
						themePreference={chrome.themePreference}
					/>
				</Suspense>
			) : null}
		</>
	);
}

/**
 * Renders the workspace settings and fork picker dialogs.
 *
 * Both dialogs stay mounted and are driven via props so the dialog close
 * path (including focus restoration) runs instead of unmounting mid-close.
 *
 * @param dialogs - Dialog state and handlers for managing settings and fork picker interactions.
 */
export function ChatWorkspaceOverlayDialogs({ dialogs }: { dialogs: WorkspaceDialogs }) {
	const {
		forkFromEntry,
		forkPickerDialogEverOpened,
		forkPickerEntries,
		setForkPickerEntries,
		setSettingsDialogOpen,
		setSettingsInitialTab,
		settingsDialogEverOpened,
		settingsDialogOpen,
		settingsInitialTab,
	} = dialogs;
	const handleSettingsOpenChange = (open: boolean) => {
		setSettingsDialogOpen(open);
		if (!open) setSettingsInitialTab(undefined);
	};

	return (
		<>
			{settingsDialogEverOpened ? (
				<Suspense fallback={null}>
					<LazySettingsDialog
						actions={dialogs.settingsActions}
						resources={dialogs.settingsResources}
						open={settingsDialogOpen}
						onOpenChange={handleSettingsOpenChange}
						initialTab={settingsInitialTab}
					/>
				</Suspense>
			) : null}
			{forkPickerDialogEverOpened ? (
				<Suspense fallback={null}>
					<LazyForkPickerDialog
						entries={forkPickerEntries}
						onOpenChange={(open) => {
							if (!open) setForkPickerEntries(null);
						}}
						onPick={forkFromEntry}
					/>
				</Suspense>
			) : null}
		</>
	);
}
