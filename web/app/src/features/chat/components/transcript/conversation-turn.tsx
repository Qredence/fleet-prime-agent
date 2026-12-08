import { Skeleton } from "@/components/ui/skeleton";
import type {
	ChatReasoningPresentation,
	PrimeAgentArtifactRun,
	PrimeAgentSessionPresentation,
} from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage } from "@prime-agent/web-protocol/chat-types";
import { type ComponentProps, type ComponentType, lazy, memo, Suspense, useState } from "react";
import type { OpenUIArtifactCandidate } from "@/components/openui/html-artifact";
import { SessionGenerativeTextRenderer } from "@/features/chat/components/generative-text-renderer";
import {
	Message,
	MessageBubble,
	MessageBubbleContent,
	MessageContent,
} from "@/features/chat/components/transcript/message";
import { buildAssistantElements } from "@/features/chat/components/transcript/message-turns";
import { StreamingResponse } from "@/features/chat/components/transcript/streaming-response";
import { TurnStatus } from "@/features/chat/components/transcript/turn-status";
import { TRANSCRIPT_VIRTUALIZATION_THRESHOLD } from "@/features/chat/components/transcript/virtualized-turn-list";
import { UserMessage } from "@/features/chat/components/transcript/user-message";
import type { ConversationTurn } from "@/features/chat/lib/conversation-turns";
import type { CustomToolRendererProps } from "@/features/chat/lib/types";
import { cn } from "@/lib/utils";

const LazySessionToolRenderer = lazy(() =>
	import("@/features/tools/components/session-tool-renderer").then(({ SessionToolRenderer }) => ({
		default: SessionToolRenderer,
	})),
);

/**
 * Lazy-loaded wrapper for the session tool renderer with loading skeleton.
 *
 * @param props - Props forwarded to the SessionToolRenderer component
 * @returns Suspense-wrapped SessionToolRenderer with loading fallback
 */
function SessionToolRenderer(props: ComponentProps<typeof LazySessionToolRenderer>) {
	return (
		<Suspense fallback={<Skeleton className="h-7 rounded-md" role="status" aria-label="Loading tool" />}>
			<LazySessionToolRenderer {...props} />
		</Suspense>
	);
}

const LazySessionReasoningPanel = lazy(() =>
	import("@/features/chat/components/transcript/session-reasoning-panel").then(({ SessionReasoningPanel }) => ({
		default: SessionReasoningPanel,
	})),
);

/**
 * Lazy-loaded wrapper for the session reasoning panel with loading skeleton.
 * Defers loading until first conversation turn to keep the component out of
 * the welcome route eager bundle.
 *
 * @param props - Props forwarded to the SessionReasoningPanel component
 * @returns Suspense-wrapped SessionReasoningPanel with loading fallback
 */
function SessionReasoningPanel(props: ComponentProps<typeof LazySessionReasoningPanel>) {
	return (
		<Suspense fallback={<Skeleton className="mb-2 h-6 rounded-md" role="status" aria-label="Loading reasoning" />}>
			<LazySessionReasoningPanel {...props} />
		</Suspense>
	);
}

/**
 * Extracts and joins the text content from a chat message's text parts.
 *
 * @param message - The chat message whose text parts are extracted
 * @returns The joined text content, separated by blank lines
 */
function textFromMessage(message: ChatMessage) {
	return (message.parts ?? [])
		.flatMap((part) => {
			if (
				typeof part === "object" &&
				part !== null &&
				"type" in part &&
				part.type === "text" &&
				"text" in part &&
				typeof part.text === "string"
			) {
				return [part.text];
			}
			return [];
		})
		.join("\n\n");
}

/**
 * Type guard that extracts a record from an unknown value.
 *
 * @param value - The value to check
 * @returns The value cast as a record if it is a plain object, otherwise undefined
 */
function record(value: unknown): Record<string, unknown> | undefined {
	return typeof value === "object" && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

/**
 * Retrieves the most recent valid Fleet reasoning presentation from the chat messages.
 *
 * @param messages - The chat messages to inspect.
 * @returns The latest reasoning presentation, or `undefined` when none is available.
 */
function reasoningPresentationFromMessages(messages: Array<ChatMessage>): ChatReasoningPresentation | undefined {
	for (const message of [...messages].reverse()) {
		for (const part of [...(message.parts ?? [])].reverse()) {
			const source = record(part);
			if (source?.type !== "tool-FleetReasoning") continue;
			const presentation = record(source.input);
			if (
				typeof presentation?.runId !== "string" ||
				typeof presentation?.phase !== "string" ||
				!Array.isArray(presentation.steps) ||
				typeof presentation?.visibleSteps !== "number" ||
				typeof presentation?.streaming !== "boolean" ||
				typeof presentation?.startedAt !== "number" ||
				typeof presentation?.restingLabel !== "string"
			) {
				continue;
			}
			return presentation as unknown as ChatReasoningPresentation;
		}
	}
	return undefined;
}

function deduplicateAgentMessagePayloads(messages: Array<ChatMessage>) {
	const seen = new Set<string>();
	const readableTexts = messages.flatMap((message) =>
		(message.parts ?? []).flatMap((part) => {
			const source = record(part);
			return source?.type === "text" && typeof source.text === "string"
				? [source.text.replace(/\s+/g, " ").trim()]
				: [];
		}),
	);
	return messages.map((message) => ({
		...message,
		parts: (message.parts ?? []).flatMap((part) => {
			const source = record(part);
			if (source?.type !== "payload" || source.kind !== "agent_message") return [part];
			const stable = (value: unknown) => {
				try {
					return JSON.stringify(value) ?? "";
				} catch {
					return String(value);
				}
			};
			const key =
				typeof source.id === "string"
					? `id:${source.id}`
					: `content:${stable([source.title, source.text, source.payload])}`;
			if (seen.has(key)) return [];
			seen.add(key);
			const report = typeof source.text === "string" ? source.text.replace(/\s+/g, " ").trim() : "";
			const duplicatedReport = report.length > 20 && readableTexts.some((text) => text.includes(report));
			return duplicatedReport ? [{ ...source, title: "Details", text: undefined } as typeof part] : [part];
		}),
	}));
}

/**
 * Renders an assistant conversation turn with its content, tool activity, reasoning, and artifacts.
 *
 * @param messages - Assistant messages belonging to the turn
 * @param isLast - Whether this is the latest conversation turn
 * @param isStreaming - Whether the assistant is currently generating a response
 */
function AssistantMessage({
	messages,
	isLast,
	isStreaming,
	toolRenderers,
	onOpenUIAction,
	activityLabel,
	artifactRuns,
	onOpenArtifact,
	onOpenUIArtifactReady,
	animateIn,
}: {
	messages: Array<ChatMessage>;
	isLast: boolean;
	isStreaming: boolean;
	toolRenderers?: Record<string, ComponentType<CustomToolRendererProps>>;
	onOpenUIAction?: (message: string) => void;
	activityLabel?: string;
	artifactRuns?: Array<PrimeAgentArtifactRun>;
	onOpenArtifact?: (artifactId: string, target?: "artifacts" | "repl") => void;
	onOpenUIArtifactReady?: (candidate: OpenUIArtifactCandidate) => void | Promise<string | undefined>;
	animateIn: boolean;
}) {
	const turnStreaming = isLast && isStreaming;
	const artifacts = artifactRuns?.flatMap((run) => run.artifacts) ?? [];
	const artifactByToolCallId = new Map(
		artifacts.flatMap((artifact) =>
			artifact.sourceToolCallId ? [[artifact.sourceToolCallId, artifact] as const] : [],
		),
	);
	const elements = deduplicateAgentMessagePayloads(messages).flatMap((message, index) =>
		buildAssistantElements(message.parts ?? [], {
			messageId: message.id,
			isLast: isLast && index === messages.length - 1,
			isStreaming: turnStreaming,
			suppressTextWhenPlanWrite: true,
			ToolRendererComponent: SessionToolRenderer,
			TextRendererComponent: SessionGenerativeTextRenderer,
			toolRenderers,
			onOpenUIAction,
			onOpenUIArtifactReady,
			onOpenArtifact,
			artifactByToolCallId,
			onOpenToolArtifact: onOpenArtifact,
		}),
	);
	const copyText = messages
		.flatMap((message) => {
			const text = textFromMessage(message);
			return text ? [text] : [];
		})
		.join("\n\n");
	const reasoningPresentation = reasoningPresentationFromMessages(messages);
	const showReasoning =
		Boolean(reasoningPresentation) &&
		!messages.some((message) => message.parts.some((part) => part.type === "reasoning"));
	const showTurnStatus = isLast && !showReasoning && isLifecycleNotice(activityLabel);

	return (
		<Message from="assistant" animateIn={animateIn}>
			<MessageContent>
				<MessageBubble variant="ghost" layout={false}>
					<MessageBubbleContent>
						<div data-testid="turn-progress" className="flex flex-col gap-[var(--density-gap)]">
							{showReasoning && reasoningPresentation ? (
								<SessionReasoningPanel presentation={reasoningPresentation} />
							) : showTurnStatus ? (
								<TurnStatus label={activityLabel} />
							) : null}
						</div>
						<StreamingResponse
							status={turnStreaming ? "streaming" : "complete"}
							copyText={copyText || undefined}
							announce={false}
							contentClassName="flex flex-col gap-[var(--density-gap)]"
						>
							{elements}
						</StreamingResponse>
					</MessageBubbleContent>
				</MessageBubble>
			</MessageContent>
		</Message>
	);
}

type ConversationTurnViewProps = {
	turn: ConversationTurn;
	state: {
		isLast: boolean;
		isStreaming: boolean;
	};
	rendering: {
		toolRenderers?: Record<string, ComponentType<CustomToolRendererProps>>;
		onOpenUIAction?: (message: string) => void;
		onOpenUIArtifactReady?: (candidate: OpenUIArtifactCandidate) => void | Promise<string | undefined>;
		onOpenArtifact?: (artifactId: string, target?: "artifacts" | "repl") => void;
	};
	activity: {
		label?: string;
		presentation?: PrimeAgentSessionPresentation;
		artifactRuns?: Array<PrimeAgentArtifactRun>;
	};
	/** True when the parent list is windowing rows; skip content-visibility there. */
	windowed?: boolean;
	/** First-appearance entrance. Recycled virtualized rows should pass false. */
	animateIn?: boolean;
	highlightedMessageId?: string;
};

/**
 * Checks if two message arrays contain identical message references.
 *
 * @param previous - The previous message array
 * @param next - The next message array
 * @returns True if both arrays have the same length and identical message references
 */
function sameMessages(previous: Array<ChatMessage>, next: Array<ChatMessage>) {
	return previous.length === next.length && previous.every((message, index) => message === next[index]);
}

export const ConversationTurnView = memo(
	function ConversationTurnView({
		turn,
		state,
		rendering,
		activity,
		windowed = false,
		animateIn,
		highlightedMessageId,
	}: ConversationTurnViewProps) {
		const shouldAnimate = animateIn ?? !state.isStreaming;
		const isHighlighted =
			(highlightedMessageId &&
				(turn.user?.id === highlightedMessageId ||
					turn.assistants.some((message) => message.id === highlightedMessageId))) ||
			false;
		return (
			<div
				className={cn(
					"flex flex-col gap-[var(--density-gap)] rounded-lg transition-colors",
					!windowed && "[content-visibility:auto] [contain-intrinsic-size:auto_400px]",
					isHighlighted ? "bg-foreground/6 ring-1 ring-foreground/15" : undefined,
				)}
			>
				{turn.user ? (
					<Message from="user" animateIn={shouldAnimate}>
						<MessageContent>
							<UserMessage message={turn.user} />
						</MessageContent>
					</Message>
				) : null}
				{turn.assistants.length > 0 ? (
					<AssistantMessage
						messages={turn.assistants}
						isLast={state.isLast}
						isStreaming={state.isStreaming}
						toolRenderers={rendering.toolRenderers}
						onOpenUIAction={rendering.onOpenUIAction}
						onOpenUIArtifactReady={rendering.onOpenUIArtifactReady}
						onOpenArtifact={rendering.onOpenArtifact}
						activityLabel={activity.label}
						artifactRuns={activity.artifactRuns}
						animateIn={shouldAnimate}
					/>
				) : null}
			</div>
		);
	},
	(previous, next) =>
		previous.turn.user === next.turn.user &&
		sameMessages(previous.turn.assistants, next.turn.assistants) &&
		previous.state.isLast === next.state.isLast &&
		previous.state.isStreaming === next.state.isStreaming &&
		previous.rendering.toolRenderers === next.rendering.toolRenderers &&
		previous.rendering.onOpenUIAction === next.rendering.onOpenUIAction &&
		previous.rendering.onOpenUIArtifactReady === next.rendering.onOpenUIArtifactReady &&
		previous.rendering.onOpenArtifact === next.rendering.onOpenArtifact &&
		previous.activity.label === next.activity.label &&
		previous.activity.presentation === next.activity.presentation &&
		previous.activity.artifactRuns === next.activity.artifactRuns &&
		previous.windowed === next.windowed &&
		previous.animateIn === next.animateIn &&
		previous.highlightedMessageId === next.highlightedMessageId,
);

/**
 * Determines if an activity label indicates a lifecycle event rather than
 * content generation.
 *
 * @param label - The activity label to check
 * @returns True if the label matches a lifecycle event pattern
 */
function isLifecycleNotice(label: string | undefined) {
	if (!label) return false;
	return /queued|steered|retry|compact|reset|recover|refresh|sign in/i.test(label);
}

/**
 * Stable key for a conversation turn. Assistant-only turns have no user
 * message, so fall back to the first assistant message id before the index:
 * an index-only fallback shifts keys when a turn is prepended.
 *
 * @param turn - The conversation turn to key
 * @param turnIndex - Positional fallback used only when the turn has no message ids
 * @returns The stable key for the turn
 */
export function getConversationTurnKey(turn: ConversationTurn, turnIndex: number) {
	return turn.user?.id ?? turn.assistants[0]?.id ?? `assistant-turn-${turnIndex}`;
}

/**
 * Builds the per-turn render closure: tracks which turns are appearing for
 * the first time (for entrance animation) and supplies per-turn state slices
 * without re-creating the component identities.
 */
export function useConversationTurnRenderer({
	turns,
	isStreaming,
	toolRenderers,
	onOpenUIAction,
	onOpenUIArtifactReady,
	onOpenArtifact,
	activityLabel,
	presentation,
	artifactRuns,
	highlightedMessageId,
}: {
	turns: Array<ConversationTurn>;
	isStreaming: boolean;
	toolRenderers?: Record<string, ComponentType<CustomToolRendererProps>>;
	onOpenUIAction?: (message: string) => void;
	onOpenUIArtifactReady?: (candidate: OpenUIArtifactCandidate) => void | Promise<string | undefined>;
	onOpenArtifact?: (artifactId: string, target?: "artifacts" | "repl") => void;
	activityLabel?: string;
	presentation?: PrimeAgentSessionPresentation;
	artifactRuns?: Array<PrimeAgentArtifactRun>;
	highlightedMessageId?: string;
}) {
	const [turnAppearance, setTurnAppearance] = useState<{
		turns: Array<ConversationTurn>;
		seen: Set<string>;
		firstAppearances: Set<string>;
	}>(() => {
		const initialKeys = turns.map((turn, turnIndex) => getConversationTurnKey(turn, turnIndex));
		return {
			turns,
			seen: new Set(initialKeys),
			firstAppearances: new Set(initialKeys),
		};
	});
	if (turnAppearance.turns !== turns) {
		if (turns.length === 0) {
			setTurnAppearance({
				turns,
				seen: new Set(),
				firstAppearances: new Set(),
			});
		} else {
			const nextSeen = new Set(turnAppearance.seen);
			const nextFirstAppearances = new Set<string>();
			for (let turnIndex = 0; turnIndex < turns.length; turnIndex += 1) {
				const key = getConversationTurnKey(turns[turnIndex], turnIndex);
				if (!turnAppearance.seen.has(key)) {
					nextFirstAppearances.add(key);
					nextSeen.add(key);
				}
			}
			setTurnAppearance({
				turns,
				seen: nextSeen,
				firstAppearances: nextFirstAppearances,
			});
		}
	}
	const { firstAppearances } = turnAppearance;
	const rendering = { toolRenderers, onOpenUIAction, onOpenUIArtifactReady, onOpenArtifact };
	const stateForLast = { isLast: true, isStreaming };
	const stateForRest = { isLast: false, isStreaming: false };
	const activityForLast = { label: activityLabel, presentation, artifactRuns };
	const activityForRest = { label: undefined, presentation: undefined, artifactRuns: undefined };
	const windowed = turns.length >= TRANSCRIPT_VIRTUALIZATION_THRESHOLD;
	const renderTurn = (turn: ConversationTurn, turnIndex: number) => {
		const isLast = turnIndex === turns.length - 1;
		const key = getConversationTurnKey(turn, turnIndex);
		const firstAppearance = firstAppearances.has(key);
		return (
			<ConversationTurnView
				turn={turn}
				state={isLast ? stateForLast : stateForRest}
				rendering={rendering}
				activity={isLast ? activityForLast : activityForRest}
				windowed={windowed}
				animateIn={firstAppearance && !(isLast && isStreaming)}
				highlightedMessageId={highlightedMessageId}
			/>
		);
	};
	return renderTurn;
}
