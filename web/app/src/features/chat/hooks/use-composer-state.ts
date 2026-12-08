import { useCallback, useMemo } from "react";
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
import { getQueryClient } from "@/lib/query-client";
import { notifyChatError, runWorkspaceAction } from "@/features/chat/lib/chat-error-notify";
import { chatClient } from "@/features/chat/lib/chat-client";
import { sessionTreeOptions } from "@/features/chat/hooks/chat-queries";
import {
	useComposerInlineCompletion,
	useComposerIntentAvailability,
	useComposerIntentRouting,
} from "@/features/chat/hooks/composer-assistance";
import type { InlineCompletion } from "@/features/chat/hooks/inline-completion";
import type { WorkspaceConversation } from "@/features/chat/hooks/use-conversation";
import type { WorkspacePanels } from "@/features/chat/hooks/use-workspace-panels";
import type { useChatWorkspaceComposerState } from "@/features/chat/hooks/chat-input-bar-props";
import type { WorkspaceSession } from "@/features/chat/hooks/use-workspace-session";
import { buildContextSuggestions } from "@/features/chat/hooks/use-chat-view";
import type { WorkspaceDialogState } from "@/components/layout/chat-workspace-dialogs";
import type { SessionTreeNode } from "@prime-agent/web-protocol/chat-protocol";
import type { SuggestionItem } from "@/features/chat/lib/types";

const EMPTY_INPUT_SUGGESTIONS: Array<SuggestionItem> = [];

export type WorkspaceComposer = ReturnType<typeof useComposerState>;

/**
 * Owns the composer surface: slash-command and intent routing, inline
 * completions, input suggestions, and the attachment actions wired into the
 * input bar. The raw mode/picker/attachment state comes from
 * `useChatWorkspaceComposerState`, so it stays owned in one place.
 *
 * Runs after the panels hook because runtime commands and the input bar
 * consume the workspace actions and the workspace tree.
 */
export function useComposerState({
	session,
	conversation,
	composerState,
	panels,
	dialogState,
}: {
	session: WorkspaceSession;
	conversation: WorkspaceConversation;
	composerState: ReturnType<typeof useChatWorkspaceComposerState>;
	panels: WorkspacePanels;
	dialogState: WorkspaceDialogState;
}) {
	const {
		chatMode,
		effortPickerOpen,
		modelPickerOpen,
		setChatMode,
		setEffortPickerOpen,
		setModelPickerOpen,
		uploadedAttachments,
		workspaceAttachments,
	} = composerState;
	const { setForkPickerEntries, setSettingsDialogOpen, setSettingsInitialTab } = dialogState;
	const commandsData = conversation.commandsData;
	const { clearUploadedAttachments, clearWorkspaceAttachments, restoreAttachments } = panels.attachments;
	const { appendLocalMessage, getMessages, getSessionMetadata, resumeSession, sendMessage, startNewSession } =
		conversation;

	const shouldShowInputSuggestions =
		conversation.messages.at(-1)?.role === "assistant" &&
		conversation.status !== "streaming" &&
		conversation.status !== "submitted";
	// Built inside the memo so a streaming token (which changes `messages`
	// every frame) cannot hand the runtime slice a fresh suggestions identity
	// per token: the composer would re-render on every frame instead of
	// staying idle while the reply streams.
	const inputSuggestionItems = useMemo(
		() =>
			shouldShowInputSuggestions
				? buildContextSuggestions({
						messages: conversation.messages,
						resources: conversation.resources,
						workspaceTree: panels.workspacePanelData.workspaceTree,
					})
				: EMPTY_INPUT_SUGGESTIONS,
		[
			shouldShowInputSuggestions,
			conversation.messages,
			conversation.resources,
			panels.workspacePanelData.workspaceTree,
		],
	);
	const slashCommands = useMemo(() => commandSuggestions(commandsData), [commandsData]);
	const workspaceReferenceSuggestions = useMemo(
		() => buildWorkspaceReferenceSuggestions(panels.workspacePanelData.workspaceTree),
		[panels.workspacePanelData.workspaceTree],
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
			clearUploadedAttachments,
			clearWorkspaceAttachments,
			commandsData,
			getMessages,
			getSessionMetadata,
			openSettings,
			resumeSession,
			restoreAttachments,
			sendMessage,
			setEffortPickerOpen,
			setForkPickerEntries,
			setModelPickerOpen,
			startNewSession,
			uploadedAttachments,
			workspaceAttachments,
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
		sessionId: conversation.sessionMetadata.sessionId,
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

	const forkFromEntry = (entryId: string) => runRuntimeCommand("fork", entryId);

	return {
		addWorkspaceAttachment: panels.attachments.addWorkspaceAttachment,
		chatMode,
		clearUploadedAttachments,
		clearWorkspaceAttachments,
		composerIntentAvailability,
		effortPickerOpen,
		handleAttach: panels.attachments.handleAttach,
		handleLocalSlashSubmit,
		handleSlashCommandSelect,
		infoDescription: conversation.infoDescription,
		inputSuggestionItems,
		inlineCompletion,
		modelKey: session.shell.modelKey,
		modelPickerOpen,
		models: session.shell.models,
		onComposerDraftChange: handleComposerDraftChange,
		removeUploadedAttachment: panels.attachments.removeUploadedAttachment,
		removeWorkspaceAttachment: panels.attachments.removeWorkspaceAttachment,
		restoreAttachments,
		forkFromEntry,
		setChatMode,
		setEffortPickerOpen,
		setModelKey: session.shell.setModelKey,
		setModelPickerOpen,
		setThinkingLevel: session.shell.setThinkingLevel,
		slashCommands,
		thinkingLevel: session.shell.thinkingLevel,
		uploadedAttachments,
		workspaceAttachments,
		workspaceReferenceSuggestions,
	};
}
