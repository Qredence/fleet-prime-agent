import type {
	ChatSessionResponse,
	ChatStreamEvent,
	FleetAdapterCapabilities,
	PrimeAgentRlmChild,
} from "@prime-agent/web-protocol/chat-protocol";
import { ChatStreamEventDecodeSchema } from "@prime-agent/web-protocol/chat-protocol.zod";
import type { ChatMessage, ChatStatus } from "@prime-agent/web-protocol/chat-types";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
	createReconnectingEventSource,
	createSseCursorStore,
	type SseReconnectingController,
} from "@/features/chat/hooks/chat-sse";
import { useChatSessionStore } from "@/features/chat/hooks/use-chat-session-store";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { chatErrorFromStreamEvent, isUnknownSessionError, parseWithSchema } from "@/features/chat/lib/chat-fetch";
import { createOptimisticUserMessage, removeOptimisticUserMessage } from "@/features/chat/lib/chat-helpers";
import { EMPTY_QUEUE_STATE, type ChatStreamSnapshot } from "@/features/chat/lib/chat-stream-state";
import { initialChatState } from "@/features/chat/model/chat-session-reducer";

export type SubagentChatState = {
	status: ChatStatus;
	loading: boolean;
	messages: Array<ChatMessage>;
	presentation?: ChatSessionResponse["presentation"];
	error?: Error;
};

/**
 * Maps a child lifecycle status to its corresponding chat status.
 *
 * @param status - The child lifecycle status
 * @returns The chat status represented by `status`
 */
function childStatus(status: PrimeAgentRlmChild["status"]): ChatStatus {
	if (status === "running" || status === "recovering") return "streaming";
	if (status === "error" || status === "failed") return "error";
	return "ready";
}

function sessionSnapshot(response: ChatSessionResponse): ChatStreamSnapshot {
	return {
		messages: response.messages,
		presentation: response.presentation,
		queue: EMPTY_QUEUE_STATE,
		sessionMetadata: response.session,
	};
}

/**
 * Determines whether a value is a connected stream frame with a session identifier.
 *
 * @returns `true` if the value is a connected frame with a string session identifier, `false` otherwise.
 */
function isConnectedFrame(value: unknown): value is {
	type: "connected";
	sessionId: string;
	adapterCapabilities?: FleetAdapterCapabilities;
	streamGeneration?: string;
	cursorReset?: boolean;
	resumeAccepted?: boolean;
} {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as { type?: unknown }).type === "connected" &&
		typeof (value as { sessionId?: unknown }).sessionId === "string"
	);
}

/**
 * Loads and maintains a subagent chat session, including live stream updates.
 *
 * @param child - The subagent child whose chat session should be displayed.
 * @param parentSessionId - Identifier of the parent session containing the child.
 * @returns The current chat state and a function to reload the session.
 */
export function useSubagentChat({
	client,
	enabled,
	child,
	loadSession,
	parentSessionId,
}: {
	client: ChatClient;
	enabled: boolean;
	child?: PrimeAgentRlmChild;
	loadSession: (parentSessionId: string, childId: string) => Promise<ChatSessionResponse>;
	parentSessionId?: string;
}): SubagentChatState & {
	refresh: () => void;
	sendMessage: (text: string) => Promise<void>;
	sending: boolean;
	stop: () => void;
} {
	const [reloadToken, setReloadToken] = useState(0);
	const { state, dispatch } = useChatSessionStore({});
	const [loading, setLoading] = useState(false);
	/** Keeps the SSE stream connected while a locally sent turn is in flight. */
	const [sendActive, setSendActive] = useState(false);
	const sendControllerRef = useRef<{
		controller: AbortController;
		parentSessionId: string;
		childId: string;
	} | null>(null);
	const childId = child?.id;
	const childStatusValue = child?.status;
	const childError = child?.error;
	const childThreadIdentity =
		enabled && parentSessionId && childId && childStatusValue ? `${parentSessionId}:${childId}` : null;
	const threadEpochRef = useRef(0);
	const previousThreadRef = useRef(childThreadIdentity);
	useLayoutEffect(() => {
		if (previousThreadRef.current !== childThreadIdentity) {
			previousThreadRef.current = childThreadIdentity;
			dispatch({ type: "session/hydrated", snapshot: initialChatState({}).stream, resetAssistant: true });
			dispatch({ type: "status", status: "ready" });
			dispatch({ type: "error", error: null });
		}
		return () => {
			// A send stays stoppable after switching threads, but its response
			// cannot update the new thread.
			threadEpochRef.current += 1;
		};
	}, [childThreadIdentity, dispatch]);

	const refresh = useCallback(() => setReloadToken((value) => value + 1), []);

	const sendMessage = async (text: string) => {
		const trimmed = text.trim();
		if (!trimmed || !childThreadIdentity || !parentSessionId || !childId) return;
		if (sendControllerRef.current) return;
		const controller = new AbortController();
		const threadEpoch = threadEpochRef.current;
		const isCurrentSend = () => !controller.signal.aborted && threadEpoch === threadEpochRef.current;
		sendControllerRef.current = { controller, parentSessionId, childId };
		setSendActive(true);
		const userMessage = createOptimisticUserMessage(trimmed);
		dispatch({ type: "messages/set", messages: (current) => [...current, userMessage] });
		dispatch({ type: "status", status: "streaming" });
		dispatch({ type: "error", error: null });
		setLoading(false);
		try {
			// The POST response carries only control frames (start/done/error);
			// live turn content arrives on the child SSE stream, which stays
			// connected while this send is in flight. Reconcile heals gaps.
			await client.streamMessage(
				{ sessionId: parentSessionId, childId, message: trimmed, streamingBehavior: "steer" },
				(event) => {
					if (!isCurrentSend()) return;
					if (event.type === "error") throw chatErrorFromStreamEvent(event);
					if (event.type === "start") {
						dispatch({ type: "status", status: "streaming" });
					}
				},
				controller.signal,
			);
			if (!isCurrentSend()) return;
			try {
				const response = await loadSession(parentSessionId, childId);
				if (!isCurrentSend()) return;
				dispatch({ type: "session/hydrated", snapshot: sessionSnapshot(response), resetAssistant: true });
				dispatch({ type: "status", status: "ready" });
				dispatch({ type: "error", error: null });
				setLoading(false);
			} catch {
				if (!isCurrentSend()) return;
				dispatch({ type: "status", status: "ready" });
				setLoading(false);
			}
		} catch (error) {
			if (!isCurrentSend()) return;
			dispatch({
				type: "messages/set",
				messages: (current) => removeOptimisticUserMessage(current, userMessage.id),
			});
			dispatch({ type: "status", status: "error" });
			dispatch({ type: "error", error: error instanceof Error ? error : new Error(String(error)) });
			setLoading(false);
		} finally {
			if (sendControllerRef.current?.controller === controller) {
				sendControllerRef.current = null;
				setSendActive(false);
			}
		}
	};

	const stop = () => {
		const activeSend = sendControllerRef.current;
		activeSend?.controller.abort();
		sendControllerRef.current = null;
		const sessionIdToAbort = activeSend?.parentSessionId ?? parentSessionId;
		const childIdToAbort = activeSend?.childId ?? childId;
		if (sessionIdToAbort && childIdToAbort) {
			void client.abortSession({ sessionId: sessionIdToAbort, childId: childIdToAbort }).catch(() => undefined);
		}
		setSendActive(false);
		refresh();
	};

	useEffect(() => {
		if (!enabled || !parentSessionId || !childId || !childStatusValue) {
			return;
		}

		let disposed = false;
		let subscription: SseReconnectingController | null = null;
		let reconnectClassificationInFlight = false;
		let currentStatus: ChatStatus = childStatus(childStatusValue);
		// Keyed on the child thread, not its active session: a session reset must
		// reuse (and clear) the same cursor instead of orphaning the old one.
		const cursorStore = createSseCursorStore({
			key: `pi:sse:cursor:subagent:${parentSessionId}:${childId}`,
			allowZeroLastEventId: true,
			removeWhenNoGeneration: true,
		});
		const threadEpoch = threadEpochRef.current;
		const isActive = () => !disposed && threadEpoch === threadEpochRef.current;

		const updateStatus = (status: ChatStatus, error: Error | null = null) => {
			if (!isActive()) return;
			currentStatus = status;
			dispatch({ type: "status", status });
			dispatch({ type: "error", error });
			setLoading(false);
		};

		const classifyAndReconnect = async (scheduleReconnect: () => void, closeStream: () => void) => {
			if (!isActive() || reconnectClassificationInFlight) return;
			reconnectClassificationInFlight = true;
			try {
				await loadSession(parentSessionId, childId);
				if (isActive()) scheduleReconnect();
			} catch (error) {
				if (!isActive()) return;
				if (isUnknownSessionError(error)) {
					closeStream();
					const message = error instanceof Error ? error : new Error(String(error));
					updateStatus("error", message);
					return;
				}
				scheduleReconnect();
			} finally {
				reconnectClassificationInFlight = false;
			}
		};

		const load = async () => {
			setLoading(true);
			dispatch({ type: "error", error: null });
			try {
				const response = await loadSession(parentSessionId, childId);
				if (!isActive()) return;
				dispatch({ type: "session/hydrated", snapshot: sessionSnapshot(response), resetAssistant: true });
				updateStatus(currentStatus);

				if (childStatusValue !== "running" && childStatusValue !== "recovering" && !sendActive) return;

				subscription = createReconnectingEventSource({
					canConnect: isActive,
					getUrl: () => {
						const { generation, lastEventId } = cursorStore.current();
						return client.openSubagentEvents(parentSessionId, childId, {
							...(generation ? { streamGeneration: generation } : {}),
							...(lastEventId > 0 ? { lastEventId } : {}),
						});
					},
					onMalformedJson: () => {
						subscription?.close();
						updateStatus(
							"error",
							new Error("The subagent stream received an invalid event. Reload the conversation to refresh it."),
						);
					},
					onMessage: (raw, sequence) => {
						if (!isActive()) return;
						if (sequence !== undefined) {
							cursorStore.persist(sequence);
						}

						if (isConnectedFrame(raw)) {
							const currentCursor = cursorStore.current();
							if (raw.streamGeneration && currentCursor.generation !== raw.streamGeneration) {
								cursorStore.reset(raw.streamGeneration);
							} else {
								if (raw.streamGeneration) cursorStore.setGeneration(raw.streamGeneration);
								if (raw.cursorReset) cursorStore.reset();
								else cursorStore.persist(cursorStore.current().lastEventId);
							}
							return;
						}

						let frame: ChatStreamEvent;
						try {
							frame = parseWithSchema(ChatStreamEventDecodeSchema, raw, "Subagent chat stream event");
						} catch (error) {
							subscription?.close();
							updateStatus("error", error instanceof Error ? error : new Error("Invalid subagent stream event"));
							return;
						}

						if (frame.type === "state" && frame.state.message === "resync-required") {
							cursorStore.reset();
							subscription?.close();
							refresh();
							return;
						}

						if (frame.type === "done" && frame.sessionReset) {
							cursorStore.reset();
							subscription?.close();
							refresh();
							return;
						}
						dispatch({ type: "stream/event", event: frame });
						if (frame.type === "error") {
							subscription?.close();
							updateStatus("error", chatErrorFromStreamEvent(frame));
							return;
						}
						if (frame.type === "done") {
							updateStatus("ready");
							return;
						}
						if (frame.type === "session_snapshot") {
							const snapshotError =
								frame.status === "error"
									? new Error(childError ?? "The subagent thread ended with an error.")
									: undefined;
							if (frame.terminal) {
								subscription?.close();
							}
							updateStatus(frame.status, snapshotError ?? null);
							return;
						}
						if (frame.type === "state") {
							const nextStatus =
								frame.state.name === "agent_start" || frame.state.name === "turn_start"
									? "streaming"
									: frame.state.name === "agent_end" || frame.state.name === "turn_end"
										? "ready"
										: currentStatus;
							updateStatus(nextStatus);
							return;
						}
						updateStatus(currentStatus);
					},
					onError: ({ scheduleReconnect, close }) => {
						void classifyAndReconnect(scheduleReconnect, close);
					},
				});

				subscription.connect();
			} catch (error) {
				if (!isActive()) return;
				updateStatus("error", error instanceof Error ? error : new Error(String(error)));
			}
		};

		void load();
		return () => {
			disposed = true;
			subscription?.close();
		};
	}, [
		childId,
		childError,
		childStatusValue,
		client,
		dispatch,
		enabled,
		loadSession,
		parentSessionId,
		refresh,
		reloadToken,
		sendActive,
	]);

	return {
		status: state.status,
		error: state.error ?? undefined,
		loading: Boolean(childThreadIdentity) && loading,
		messages: state.stream.messages,
		presentation: state.stream.presentation,
		refresh,
		sendMessage,
		sending: sendActive,
		stop,
	};
}
