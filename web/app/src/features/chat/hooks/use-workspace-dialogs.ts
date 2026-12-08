import { useChatSettings } from "@/features/chat/hooks/chat-queries";
import type { WorkspaceComposer } from "@/features/chat/hooks/use-composer-state";
import type { WorkspaceConversation } from "@/features/chat/hooks/use-conversation";
import type { WorkspaceDialogState } from "@/components/layout/chat-workspace-dialogs";
import type { WorkspaceSession } from "@/features/chat/hooks/use-workspace-session";
import { useSettingsActions } from "@/features/settings/components/use-settings-actions";

export type WorkspaceDialogs = ReturnType<typeof useWorkspaceDialogs>;

/**
 * Builds the workspace dialog surface: settings actions over the settings
 * query, the settings resources projection, and the fork-picker entry point
 * routed through the composer's runtime commands.
 *
 * Runs last: it consumes the session, conversation, and composer hooks.
 */
export function useWorkspaceDialogs({
	session,
	conversation,
	composer,
	dialogState,
}: {
	session: WorkspaceSession;
	conversation: WorkspaceConversation;
	composer: WorkspaceComposer;
	dialogState: WorkspaceDialogState;
}) {
	const {
		data: settingsData,
		isLoading: settingsLoading,
		error: settingsError,
	} = useChatSettings(session.activeProjectId);

	const settingsActions = useSettingsActions({
		activeProjectId: session.activeProjectId,
		composerIntent: composer.composerIntentAvailability,
		handleThemePreferenceChange: session.shell.handleThemePreferenceChange,
		models: session.shell.models,
		setModelKey: session.shell.setModelKey,
		settings: settingsData ?? null,
		settingsDialogOpen: dialogState.settingsDialogOpen || dialogState.settingsDialogEverOpened,
		settingsError,
		settingsLoading,
		themePreference: session.shell.themePreference,
	});

	return {
		...dialogState,
		commandPaletteOpen: session.shell.commandPaletteOpen,
		forkFromEntry: composer.forkFromEntry,
		setCommandPaletteOpen: session.shell.setCommandPaletteOpen,
		settingsActions,
		settingsResources: {
			models: session.shell.models,
			resources: conversation.resources,
			resourcesLoading: conversation.resourcesLoading,
			resourcesError: conversation.resourcesError,
			refreshResources: conversation.refetchResources,
		},
	};
}
