import type { PrimeAgentArtifactRun, PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage, ChatStatus } from "@prime-agent/web-protocol/chat-types";
import type { ComponentType, ReactNode } from "react";
import { createContext, useContext } from "react";
import type { OpenUIArtifactCandidate } from "@/components/openui/html-artifact";
import type { InputBarProps } from "@/features/chat/components/composer/input-bar";
import type { QueueLane } from "@/features/chat/components/composer/message-queue";
import type { CustomToolRendererProps, InputSuggestions } from "@/features/chat/lib/types";

/**
 * The composer input-bar configuration. `onSend`, `onStop`, `status`, and
 * `suggestions` are excluded: they arrive through the runtime and actions
 * slices instead of the memoized input-bar object.
 */
export type ChatInputBarProps = Omit<InputBarProps, "onSend" | "onStop" | "status" | "suggestions">;

/**
 * The per-token transcript slice. Its value changes on every streamed frame,
 * so only components that render the transcript should subscribe.
 */
export type ChatTranscriptSlice = {
	messages: Array<ChatMessage>;
	highlightedMessageId?: string;
	revealMessage?: { messageId: string; requestId: number };
	presentation?: PrimeAgentSessionPresentation;
	artifactRuns?: Array<PrimeAgentArtifactRun>;
};

/**
 * The runtime slice: chat status, errors, activity labels, queue state, and
 * suggestions. These change between turns, not per token.
 */
export type ChatRuntimeSlice = {
	status: ChatStatus;
	error?: Error;
	activityLabel?: string;
	queue?: { steering: readonly string[]; followUp: readonly string[] };
	suggestions?: InputSuggestions;
};

/**
 * The actions slice: stable callbacks and composer configuration. None of
 * these change while a reply streams, so subscribers stay idle per token.
 */
export type ChatActionsSlice = {
	toolRenderers?: Record<string, ComponentType<CustomToolRendererProps>>;
	inputBar: ChatInputBarProps;
	onSend: InputBarProps["onSend"];
	onStop: () => void;
	onOpenUIAction: (message: string) => void;
	onOpenArtifact?: (artifactId: string, target?: "artifacts" | "repl") => void;
	onOpenUIArtifactReady?: (candidate: OpenUIArtifactCandidate) => void | Promise<string | undefined>;
	onDeleteQueuedMessage?: (lane: QueueLane, index: number, text: string) => void | Promise<unknown>;
	onEditQueuedMessage?: (
		lane: QueueLane,
		index: number,
		expectedText: string,
		nextText: string,
	) => void | Promise<unknown>;
};

const ChatTranscriptContext = createContext<ChatTranscriptSlice | null>(null);
const ChatRuntimeContext = createContext<ChatRuntimeSlice | null>(null);
const ChatActionsContext = createContext<ChatActionsSlice | null>(null);

/**
 * Reads the per-token transcript slice.
 *
 * @returns The transcript messages and per-session reveal/highlight state
 */
export function useChatTranscript(): ChatTranscriptSlice {
	const value = useContext(ChatTranscriptContext);
	if (!value) throw new Error("useChatTranscript must be used within ChatPanelProviders");
	return value;
}

/**
 * Reads the runtime slice (status, error, labels, queue, suggestions).
 *
 * @returns The between-turns chat runtime state
 */
export function useChatRuntime(): ChatRuntimeSlice {
	const value = useContext(ChatRuntimeContext);
	if (!value) throw new Error("useChatRuntime must be used within ChatPanelProviders");
	return value;
}

/**
 * Reads the stable actions slice (callbacks and composer configuration).
 *
 * @returns The send/stop/interaction callbacks and input-bar configuration
 */
export function useChatActions(): ChatActionsSlice {
	const value = useContext(ChatActionsContext);
	if (!value) throw new Error("useChatActions must be used within ChatPanelProviders");
	return value;
}

/**
 * Mounts the three chat panel slices as contexts so deep components
 * subscribe to exactly the state they need: the transcript re-renders per
 * token, the runtime between turns, and the actions never.
 */
export function ChatPanelProviders({
	transcript,
	runtime,
	actions,
	children,
}: {
	transcript: ChatTranscriptSlice;
	runtime: ChatRuntimeSlice;
	actions: ChatActionsSlice;
	children: ReactNode;
}) {
	return (
		<ChatTranscriptContext value={transcript}>
			<ChatRuntimeContext value={runtime}>
				<ChatActionsContext value={actions}>{children}</ChatActionsContext>
			</ChatRuntimeContext>
		</ChatTranscriptContext>
	);
}
