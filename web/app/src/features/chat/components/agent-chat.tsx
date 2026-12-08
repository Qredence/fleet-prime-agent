import { type ComponentProps, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ChatWelcome } from "@/features/chat/components/chat-welcome";
import { useChatActions, useChatRuntime, useChatTranscript } from "@/features/chat/components/chat-context";
import { MemoChatComposerHost } from "@/features/chat/components/composer/chat-composer-host";
import { PromptSuggestions } from "@/features/chat/components/prompt-suggestions";
import { groupMessages } from "@/features/chat/lib/conversation-turns";
import { MessageScroller } from "@/features/chat/components/transcript/message-scroller";
import {
	getConversationTurnKey,
	useConversationTurnRenderer,
} from "@/features/chat/components/transcript/conversation-turn";
import { VirtualizedTurnList } from "@/features/chat/components/transcript/virtualized-turn-list";
import { ChatErrorAlert } from "@/features/chat/components/chat-error-alert";
import type { InputSuggestions } from "@/features/chat/lib/types";
import { useUiPreferences } from "@/lib/ui-preferences";
import { cn } from "@/lib/utils";

const LazyMessageQueue = lazy(() =>
	import("@/features/chat/components/composer/message-queue").then(({ MessageQueue }) => ({
		default: MessageQueue,
	})),
);

/**
 * Lazy-loaded wrapper for the Fleet message queue. Defers loading until first
 * conversation turn to keep the component out of the welcome route eager bundle.
 *
 * @param props - Props forwarded to the MessageQueue component
 * @returns Suspense-wrapped MessageQueue with no loading fallback
 */
function MessageQueue(props: ComponentProps<typeof LazyMessageQueue>) {
	return (
		<Suspense fallback={null}>
			<LazyMessageQueue {...props} />
		</Suspense>
	);
}

/**
 * Resolves suggestions from either an array or an object containing suggestion items.
 *
 * @param suggestions - The suggestions to normalize.
 * @returns The available suggestions as an array.
 */
function resolveSuggestions(suggestions: InputSuggestions | undefined) {
	if (Array.isArray(suggestions)) return suggestions;
	return suggestions?.items ?? [];
}

function useChatSuggestionSelection(suggestionTexts: Array<string>) {
	const suggestionCycle = suggestionTexts.join("\u0000");
	const [selectedSuggestion, setSelectedSuggestion] = useState<string | null>(null);
	const [prevSuggestionCycle, setPrevSuggestionCycle] = useState(suggestionCycle);
	if (prevSuggestionCycle !== suggestionCycle) {
		setPrevSuggestionCycle(suggestionCycle);
		setSelectedSuggestion(null);
	}
	return { selectedSuggestion, setSelectedSuggestion };
}

/**
 * Renders the Fleet Prime Agent chat interface with conversation turns,
 * activity, suggestions, errors, and message input.
 *
 * All state arrives through the three chat panel slices (see
 * `chat-context.tsx`): the transcript slice re-renders per streamed token,
 * the runtime slice between turns, and the actions slice never while a reply
 * streams. The workspace shell mounts the providers.
 *
 * @returns The Fleet Prime Agent chat interface.
 */
export function AgentChat() {
	const transcript = useChatTranscript();
	const runtime = useChatRuntime();
	const actions = useChatActions();
	const { messages, highlightedMessageId, revealMessage, presentation, artifactRuns } = transcript;
	const { status, error, activityLabel, queue, suggestions } = runtime;
	const draftSetterRef = useRef<((value: string) => void) | null>(null);
	const viewportRef = useRef<HTMLElement | null>(null);
	const composerOverlayRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const overlay = composerOverlayRef.current;
		if (!overlay) return;
		const update = () =>
			overlay.parentElement?.style.setProperty(
				"--composer-overlay-height",
				`${overlay.getBoundingClientRect().height}px`,
			);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(overlay);
		return () => observer.disconnect();
	}, []);
	const { transcript: transcriptPreference } = useUiPreferences();
	const setDraft = (value: string) => draftSetterRef.current?.(value);
	const turns = useMemo(() => groupMessages(messages), [messages]);
	const suggestionItems = resolveSuggestions(suggestions);
	const suggestionTexts = suggestionItems.flatMap((item) => (item.disabled ? [] : [item.value ?? item.label]));
	const { selectedSuggestion, setSelectedSuggestion } = useChatSuggestionSelection(suggestionTexts);
	const isStreaming = status === "streaming" || status === "submitted";
	const revealMessageId = revealMessage?.messageId;
	const revealTurnIndex = revealMessageId
		? turns.findIndex(
				(turn) =>
					turn.user?.id === revealMessageId || turn.assistants.some((message) => message.id === revealMessageId),
			)
		: -1;
	const renderTurn = useConversationTurnRenderer({
		turns,
		isStreaming,
		toolRenderers: actions.toolRenderers,
		onOpenUIAction: actions.onOpenUIAction,
		onOpenUIArtifactReady: actions.onOpenUIArtifactReady,
		onOpenArtifact: actions.onOpenArtifact,
		activityLabel,
		presentation,
		artifactRuns,
		highlightedMessageId,
	});
	const isEmpty = turns.length === 0 && !error;
	const showSuggestions = turns.length > 0 && suggestionTexts.length > 0 && !isStreaming && !error;
	const showQueue = Boolean(queue && (queue.steering.length > 0 || queue.followUp.length > 0));
	const composerNode = <MemoChatComposerHost isEmpty={isEmpty} draftSetterRef={draftSetterRef} />;

	return (
		<div className="agent-chat relative flex h-full min-h-0 flex-col bg-transparent">
			<MessageScroller
				className="flex-1"
				busy={isStreaming}
				followOutput={transcriptPreference === "follow"}
				startAtEnd={revealTurnIndex === -1}
				viewportRef={viewportRef}
				smooth={!isStreaming}
				contentClassName={cn(
					"chat-column flex flex-col gap-[var(--density-gap)] pb-[calc(var(--composer-overlay-height,120px)+1.5rem)]",
					isEmpty ? "min-h-full items-center justify-center pt-8" : "pt-6",
				)}
			>
				{isEmpty ? (
					<ChatWelcome disabled={isStreaming} onSelect={(item) => setDraft(item.value ?? item.label)} />
				) : null}
				<VirtualizedTurnList
					estimateSize={400}
					getItemKey={getConversationTurnKey}
					itemGap={20}
					items={turns}
					revealIndex={revealTurnIndex}
					revealRequestId={revealMessage?.requestId}
					renderItem={renderTurn}
					viewportRef={viewportRef}
				/>
				{error ? <ChatErrorAlert error={error} /> : null}
				{showSuggestions ? (
					<PromptSuggestions
						suggestions={suggestionTexts}
						selectedSuggestion={selectedSuggestion}
						cycle={turns.length}
						onSuggestion={(suggestion) => {
							setSelectedSuggestion(suggestion);
							setDraft(suggestion);
						}}
						className="px-0"
					/>
				) : null}
			</MessageScroller>
			<div
				ref={composerOverlayRef}
				className="pointer-events-none absolute inset-x-0 bottom-0 z-10 [&>*]:pointer-events-auto"
			>
				{composerNode}
				{showQueue && queue ? (
					<MessageQueue
						queue={queue}
						onDelete={actions.onDeleteQueuedMessage}
						onEdit={actions.onEditQueuedMessage}
					/>
				) : null}
			</div>
		</div>
	);
}
