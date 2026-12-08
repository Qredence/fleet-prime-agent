import type { ChatStreamEvent, FleetAdapterCapabilities } from "@prime-agent/web-protocol/chat-protocol";
import { ChatStreamEventCursorSchema, ChatStreamEventDecodeSchema } from "@prime-agent/web-protocol/chat-protocol.zod";
import type { MutableRefObject } from "react";
import { useEffect, useRef } from "react";
import { createReconnectingEventSource, createSseCursorStore } from "@/features/chat/hooks/chat-sse";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { buildChatEventsUrl } from "@/features/chat/lib/chat-runtime-url";
import {
	EMPTY_QUEUE_STATE,
	normalizeSessionMetadata,
	type ChatStreamRecoveryState,
} from "@/features/chat/lib/chat-stream-state";
import { hydratePlanPresentationMessages } from "@/features/chat/lib/plan-presentation";
import type { ChatDispatch, ChatState } from "@/features/chat/model/chat-session-reducer";

type SessionEventsOptions = {
	client: ChatClient;
	dispatch: ChatDispatch;
	recoveryRef?: MutableRefObject<ChatStreamRecoveryState>;
	sessionId?: string;
	stateRef: MutableRefObject<ChatState>;
};

/**
 * Manages the visible chat session's SSE connection, event resume cursor, state synchronization, reconnection, and cleanup.
 *
 * Frames commit through the chat store: `stream/event` applies against the
 * committed snapshot, and resync hydration replaces it while keeping the
 * in-flight assistant bubble.
 *
 * @param options - Session event handling dependencies and the store handle.
 */
export function usePiChatSessionEvents({ client, dispatch, recoveryRef, sessionId, stateRef }: SessionEventsOptions) {
	const internalRecoveryRef = useRef<ChatStreamRecoveryState>({ active: false, needsSnapshot: false });
	const activeRecoveryRef = recoveryRef ?? internalRecoveryRef;
	useEffect(() => {
		if (!sessionId || typeof window === "undefined") return;
		if (!activeRecoveryRef.current.active && activeRecoveryRef.current.sessionId !== sessionId) {
			activeRecoveryRef.current.sessionId = sessionId;
			activeRecoveryRef.current.cursor = undefined;
			activeRecoveryRef.current.needsSnapshot = false;
		}

		const cursorStore = createSseCursorStore({
			key: `pi:sse:last-event-id:${sessionId}`,
			allowLegacyInteger: true,
		});
		const initialCursor = cursorStore.current();
		if (!activeRecoveryRef.current.cursor && initialCursor.generation) {
			activeRecoveryRef.current.cursor = {
				generation: initialCursor.generation,
				sequence: initialCursor.lastEventId,
			};
		}

		let reconnectNoticeShown = false;
		let lastAppliedRlmSeq = 0;
		let closedByEffect = false;
		let pendingResync: { sequence?: number; generation?: string } | undefined;
		let resyncTimer: ReturnType<typeof setTimeout> | undefined;
		const retryResync = () => {
			resyncTimer = setTimeout(() => {
				void loadResync();
			}, 2_000);
		};
		const loadResync = async () => {
			const pending = pendingResync;
			if (!pending || closedByEffect) return;
			try {
				const generation = cursorStore.current().generation;
				const result = await client.loadSession({ sessionId });
				if (
					closedByEffect ||
					stateRef.current.stream.sessionMetadata.sessionId !== sessionId ||
					pendingResync !== pending
				)
					return;
				if (
					cursorStore.current().generation !== generation ||
					stateRef.current.status === "streaming" ||
					stateRef.current.status === "submitted"
				) {
					retryResync();
					return;
				}
				// Hydration replaces the visible snapshot but keeps the in-flight
				// assistant bubble, so a resync landing mid-turn keeps streaming
				// into the same bubble the stream already opened.
				dispatch({
					type: "session/hydrated",
					snapshot: {
						...stateRef.current.stream,
						messages: hydratePlanPresentationMessages(result.messages, result.planPresentations),
						presentation: result.presentation,
						queue: EMPTY_QUEUE_STATE,
						sessionMetadata: normalizeSessionMetadata(result.session),
					},
				});
				if (pending.sequence !== undefined && cursorStore.current().generation === pending.generation) {
					cursorStore.persist(pending.sequence, pending.generation);
					if (pending.generation)
						activeRecoveryRef.current.cursor = { generation: pending.generation, sequence: pending.sequence };
				}
				pendingResync = undefined;
				// Replay frames received while the canonical snapshot was loading.
				subscription.reconnectNow();
			} catch {
				if (!closedByEffect && pendingResync === pending) retryResync();
			}
		};

		const clearReconnectNotice = () => {
			if (!reconnectNoticeShown) return;
			reconnectNoticeShown = false;
			if (stateRef.current.status !== "streaming" && stateRef.current.status !== "submitted") {
				dispatch({ type: "snapshot/merge", patch: { activityLabel: undefined } });
			}
		};

		const handleEvent = (parsed: unknown, seq: number | undefined) => {
			if (typeof parsed === "object" && parsed !== null && "type" in parsed && parsed.type === "connected") {
				const connected = parsed as {
					adapterCapabilities?: FleetAdapterCapabilities;
					cursorReset?: boolean;
					streamGeneration?: string;
				};
				dispatch({
					type: "snapshot/merge",
					patch: { adapterCapabilities: connected.adapterCapabilities },
				});
				if (typeof connected.streamGeneration === "string" && connected.streamGeneration.length > 0) {
					if (
						activeRecoveryRef.current.active &&
						activeRecoveryRef.current.cursor &&
						activeRecoveryRef.current.cursor.generation !== connected.streamGeneration
					) {
						activeRecoveryRef.current.needsSnapshot = true;
					} else if (
						!activeRecoveryRef.current.cursor ||
						activeRecoveryRef.current.cursor.generation !== connected.streamGeneration
					) {
						activeRecoveryRef.current.cursor = {
							generation: connected.streamGeneration,
							sequence: connected.cursorReset ? 0 : cursorStore.current().lastEventId,
						};
					}
					cursorStore.setGeneration(connected.streamGeneration);
				}
				if (connected.cursorReset) {
					lastAppliedRlmSeq = 0;
					if (activeRecoveryRef.current.active) activeRecoveryRef.current.needsSnapshot = true;
					else {
						cursorStore.reset();
						const generation = cursorStore.current().generation;
						if (generation) {
							activeRecoveryRef.current.cursor = { generation, sequence: 0 };
						}
					}
				}
				if (activeRecoveryRef.current.active && !activeRecoveryRef.current.needsSnapshot) {
					dispatch({ type: "snapshot/merge", patch: { activityLabel: undefined } });
				}
				return;
			}
			if (pendingResync) return;
			const validation = ChatStreamEventDecodeSchema.safeParse(parsed);
			if (!validation.success) {
				const recovery = activeRecoveryRef.current;
				if (
					recovery.active &&
					recovery.sessionId === sessionId &&
					!recovery.needsSnapshot &&
					typeof parsed === "object" &&
					parsed !== null &&
					"type" in parsed &&
					(parsed.type === "reasoning" || parsed.type === "reasoning_text")
				) {
					const cursorResult = ChatStreamEventCursorSchema.safeParse(
						"eventCursor" in parsed ? parsed.eventCursor : null,
					);
					const appliedCursor = recovery.cursor;
					const cursor = cursorResult.success ? cursorResult.data : undefined;
					if (
						cursor &&
						appliedCursor?.generation === cursor.generation &&
						cursor.sequence === appliedCursor.sequence + 1
					) {
						// Reasoning has its own transcript channel. Drop this malformed
						// reasoning frame, but keep the replay boundary so valid text and
						// tool events later in the same run remain visible.
						recovery.cursor = cursor;
						cursorStore.persist(cursor.sequence, cursor.generation);
					} else if (
						cursor &&
						appliedCursor?.generation === cursor.generation &&
						cursor.sequence <= appliedCursor.sequence
					) {
						return;
					} else {
						recovery.needsSnapshot = true;
					}
				} else if (recovery.active) {
					recovery.needsSnapshot = true;
				}
				return;
			}
			const frame: ChatStreamEvent = validation.data;
			if (activeRecoveryRef.current.active && activeRecoveryRef.current.sessionId === sessionId) {
				const cursor = frame.eventCursor;
				if (!cursor || !activeRecoveryRef.current.applyEvent || activeRecoveryRef.current.needsSnapshot) {
					activeRecoveryRef.current.needsSnapshot = true;
					return;
				}
				const appliedCursor = activeRecoveryRef.current.cursor;
				if (appliedCursor && appliedCursor.generation !== cursor.generation) {
					activeRecoveryRef.current.needsSnapshot = true;
					return;
				}
				if (appliedCursor && cursor.sequence <= appliedCursor.sequence) return;
				if (appliedCursor && cursor.sequence !== appliedCursor.sequence + 1) {
					activeRecoveryRef.current.needsSnapshot = true;
					return;
				}
				try {
					activeRecoveryRef.current.applyEvent?.(frame);
					activeRecoveryRef.current.cursor = cursor;
					cursorStore.persist(cursor.sequence, cursor.generation);
					if (reconnectNoticeShown) {
						reconnectNoticeShown = false;
						dispatch({ type: "snapshot/merge", patch: { activityLabel: undefined } });
					}
				} catch {
					activeRecoveryRef.current.needsSnapshot = true;
				}
				return;
			}
			const ownsTurn = stateRef.current.status === "streaming" || stateRef.current.status === "submitted";
			const questionDuringTurn = frame.type === "tool" && frame.part.type === "tool-Question";
			const visibleWhileStreaming = frame.type === "presentation" || frame.type === "rlm" || questionDuringTurn;
			if (ownsTurn && !visibleWhileStreaming) return;
			if (frame.type === "rlm" && seq !== undefined) {
				if (seq <= lastAppliedRlmSeq) return;
				lastAppliedRlmSeq = seq;
			}
			if (frame.type === "state" && frame.state.name === "agent_settled") {
				dispatch({ type: "snapshot/merge", patch: { activityLabel: undefined } });
				if (ownsTurn && frame.state.message !== "resync-required") return;
				if (!pendingResync) {
					pendingResync = { sequence: seq, generation: cursorStore.current().generation };
					void loadResync();
				}
				return;
			}

			dispatch({ type: "stream/event", event: frame });
		};

		const subscription = createReconnectingEventSource({
			getUrl: () => {
				const recoveryCursor = activeRecoveryRef.current.active ? activeRecoveryRef.current.cursor : undefined;
				const stored = cursorStore.current();
				const resume = {
					streamGeneration: recoveryCursor?.generation ?? stored.generation,
					lastEventId: recoveryCursor?.sequence ?? stored.lastEventId,
				};
				return client.openSessionEvents?.(sessionId, resume) ?? buildChatEventsUrl({ sessionId, ...resume });
			},
			onOpen: clearReconnectNotice,
			onMalformedJson: () => {
				if (activeRecoveryRef.current.active) activeRecoveryRef.current.needsSnapshot = true;
			},
			onMessage: (parsed, seq) => {
				clearReconnectNotice();
				handleEvent(parsed, seq);
				if (
					!pendingResync &&
					!activeRecoveryRef.current.active &&
					stateRef.current.status !== "streaming" &&
					stateRef.current.status !== "submitted" &&
					seq !== undefined
				) {
					cursorStore.persist(seq);
					const generation = cursorStore.current().generation;
					if (generation) {
						activeRecoveryRef.current.cursor = { generation, sequence: seq };
					}
				}
			},
			onError: ({ attempt, scheduleReconnect }) => {
				// The first failure reconnects silently; persistent failures escalate
				// the activity label so a dead stream stays visible. Retries never stop.
				if (attempt > 1 && stateRef.current.status !== "streaming" && stateRef.current.status !== "submitted") {
					reconnectNoticeShown = true;
					dispatch({
						type: "snapshot/merge",
						patch: {
							activityLabel: attempt > 2 ? `Reconnecting… (attempt ${attempt})` : "Reconnecting…",
						},
					});
				}
				scheduleReconnect();
			},
		});

		const requestReconnect = () => {
			if (!closedByEffect) subscription.reconnectNow();
		};
		const activeRecovery = activeRecoveryRef.current;
		activeRecovery.requestReconnect = requestReconnect;
		subscription.connect();

		return () => {
			closedByEffect = true;
			clearTimeout(resyncTimer);
			if (activeRecovery.requestReconnect === requestReconnect) {
				activeRecovery.requestReconnect = undefined;
			}
			subscription.close();
		};
	}, [client, activeRecoveryRef, dispatch, sessionId, stateRef]);
}
