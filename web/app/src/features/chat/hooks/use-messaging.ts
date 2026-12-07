import type {
	ChatMode,
	ChatModelSelection,
	ChatSessionInfo,
	ChatSessionMetadata,
	ChatStreamEvent,
} from "@prime-agent/web-protocol/chat-protocol";
import type { ChatStatus } from "@prime-agent/web-protocol/chat-types";
import type { ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import type { SendMessageInput } from "@/features/chat/hooks/use-pi-chat";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import { ChatStreamContractError, chatErrorFromStreamEvent } from "@/features/chat/lib/chat-fetch";
import {
	createOptimisticUserMessage,
	removeOptimisticUserMessage,
	settleOptimisticUserMessage,
} from "@/features/chat/lib/chat-helpers";
import type { ChatStreamRecoveryState } from "@/features/chat/lib/chat-stream-state";
import {
	RESOLVED_PROMISE,
	createStreamAdmission,
	waitForRecovery,
	type StreamAdmission,
} from "@/features/chat/lib/stream-admission";
import { tryRecoverForbiddenSession, tryRecoverUnknownSession } from "@/features/chat/lib/forbidden-session-recovery";
import { hydratePlanPresentationMessages } from "@/features/chat/lib/plan-presentation";
import type { ChatDispatch, ChatState } from "@/features/chat/model/chat-session-reducer";

export type UsePiChatMessagingOptions = {
	client: ChatClient;
	dispatch: ChatDispatch;
	model: ChatModelSelection | undefined;
	pendingSendControllerRef: MutableRefObject<AbortController | null>;
	projectId?: ProjectId;
	recoverFromForbiddenSession: () => Promise<void>;
	refreshSessions: () => Promise<Array<ChatSessionInfo>>;
	stateRef: MutableRefObject<ChatState>;
	status: ChatStatus;
	streamControllersRef: MutableRefObject<Map<string, AbortController>>;
};

export function usePiChatMessaging({
	client,
	dispatch,
	model,
	pendingSendControllerRef,
	projectId,
	recoverFromForbiddenSession,
	refreshSessions,
	stateRef,
	status,
	streamControllersRef,
}: UsePiChatMessagingOptions) {
	// Lazily materialize a prime-agent session the first time the user sends a
	// message without one — previously the composer POSTed with `sessionId:
	// undefined` and the route 400'd. Also used by follow-ups queued mid-turn.
	// In-flight memo prevents two concurrent sends from both calling createSession
	// and clobbering one another (race documented in review finding M2).
	const sessionCreatePromiseRef = useRef<Promise<ChatSessionMetadata> | null>(null);
	const streamAdmissionsRef = useRef(new Set<StreamAdmission>());
	const queuedSubmissionTailRef = useRef(RESOLVED_PROMISE);
	const projectIdRef = useRef(projectId);
	const recoveryGenerationRef = useRef(0);
	// Recovery owns its abort handle. The POST that failed is already aborted, so
	// reusing its signal would leave `stop()` unable to cancel the recovery loop.
	const recoveryContextRef = useRef<AbortController | null>(null);
	const streamRecoveryRef = useRef<ChatStreamRecoveryState>({ active: false, needsSnapshot: false });
	/**
	 * Release everything a recovery owns: the abort handle, the context that
	 * steering restarts from, and the replay handoff the SSE channel reads.
	 * `applyEvent`/`cursor` are cleared because a stale replay must never be
	 * applied to a session this hook is no longer recovering.
	 */
	const releaseRecovery = useCallback(() => {
		recoveryGenerationRef.current += 1;
		const controller = recoveryContextRef.current;
		recoveryContextRef.current = null;
		controller?.abort();
		streamRecoveryRef.current.active = false;
		streamRecoveryRef.current.applyEvent = undefined;
	}, []);
	const cancelStreamRecovery = useCallback(() => {
		releaseRecovery();
		streamRecoveryRef.current.cursor = undefined;
	}, [releaseRecovery]);
	useEffect(() => () => cancelStreamRecovery(), [cancelStreamRecovery]);
	useEffect(() => {
		projectIdRef.current = projectId;
	}, [projectId]);
	const findStreamAdmission = useCallback((sessionId?: string) => {
		for (const admission of streamAdmissionsRef.current) {
			if (admission.sessionId === sessionId) return admission;
		}
		return undefined;
	}, []);
	const resetStreamAdmission = useCallback((sessionId?: string) => {
		for (const admission of [...streamAdmissionsRef.current]) {
			if (admission.sessionId !== sessionId) continue;
			streamAdmissionsRef.current.delete(admission);
			admission.reject(new Error("Chat stream stopped before admission"));
		}
	}, []);
	const reconcileSession = useCallback(
		async (sessionId: string): Promise<boolean> => {
			const [result, sessions] = await Promise.all([client.loadSession({ sessionId }), refreshSessions()]);
			if (stateRef.current.stream.sessionMetadata.sessionId !== sessionId) return false;

			// A runtime reset can briefly return an empty transcript while the
			// completed stream already contains the visible answer. Never replace
			// that live answer with an empty snapshot; the next non-empty snapshot
			// will still reconcile the full canonical transcript.
			if (result.messages.length > 0) {
				dispatch({
					type: "messages/set",
					messages: hydratePlanPresentationMessages(result.messages, result.planPresentations),
				});
			}
			dispatch({ type: "snapshot/merge", patch: { presentation: result.presentation } });
			dispatch({ type: "session/metadata", metadata: result.session });
			dispatch({ type: "snapshot/merge", patch: { queue: { steering: [], followUp: [] } } });
			dispatch({ type: "snapshot/merge", patch: { planLabel: undefined } });
			const sessionStillRunning = sessions.find((session) => session.sessionId === sessionId)?.status === "running";
			if (!sessionStillRunning) {
				dispatch({
					type: "snapshot/merge",
					patch: { activityLabel: result.sessionReset ? "Started a fresh Pi session" : undefined },
				});
			}
			return sessionStillRunning;
		},
		[client, dispatch, refreshSessions, stateRef],
	);
	const handleStreamEvent = useCallback(
		(event: ChatStreamEvent, streamSessionId: string, _mode?: ChatMode) => {
			if (event.type === "error") {
				throw chatErrorFromStreamEvent(event);
			}
			if (event.type === "done" && event.sessionReset) {
				// A reconnect/reset is not completion of the active POST stream.
				// Keep status and the in-flight assistant bubble intact so
				// subsequent frames continue the visible answer instead of
				// replacing it with an empty message.
				if (streamSessionId !== stateRef.current.stream.sessionMetadata.sessionId) void refreshSessions();
				return;
			}

			if (event.type === "start") {
				const admission = findStreamAdmission(streamSessionId);
				if (admission) {
					streamAdmissionsRef.current.delete(admission);
					admission.resolve();
				}
			}

			const streamIsVisible = streamSessionId === stateRef.current.stream.sessionMetadata.sessionId;
			if (!streamIsVisible) {
				if (event.type === "done") {
					void refreshSessions();
				}
				return;
			}

			dispatch({ type: "stream/event", event });

			if (event.type === "start") {
				dispatch({ type: "status", status: "streaming" });
			}

			if (event.type === "done") {
				dispatch({ type: "status", status: "ready" });
				void refreshSessions();
			}
			if (event.eventCursor) streamRecoveryRef.current.cursor = event.eventCursor;
		},
		[dispatch, findStreamAdmission, refreshSessions, stateRef],
	);
	const recoverInvalidStream = useCallback(
		async (sessionId: string, error: ChatStreamContractError, mode?: ChatMode): Promise<boolean> => {
			releaseRecovery();
			const generation = recoveryGenerationRef.current;
			const controller = new AbortController();
			const signal = controller.signal;
			recoveryContextRef.current = controller;

			// This is the only writer that arms the replay handoff. Arm it here
			// rather than at the failure site so every recovery attempt, including
			// a restart, owns a live `applyEvent`; the SSE channel drops replayed
			// frames whenever `active` or `applyEvent` is missing.
			streamRecoveryRef.current.sessionId = sessionId;
			streamRecoveryRef.current.active = true;
			streamRecoveryRef.current.needsSnapshot = streamRecoveryRef.current.cursor === undefined;
			streamRecoveryRef.current.applyEvent = (replayedEvent) => {
				if (streamRecoveryRef.current.sessionId !== sessionId) return;
				handleStreamEvent(replayedEvent, sessionId, mode);
				if (replayedEvent.type === "done") {
					dispatch({ type: "status", status: "streaming" });
					dispatch({ type: "snapshot/merge", patch: { activityLabel: "Reconnecting…" } });
				}
			};
			streamRecoveryRef.current.requestReconnect?.();

			dispatch({ type: "error", error: null });
			let consecutiveFailures = 0;
			const isCurrent = () =>
				recoveryGenerationRef.current === generation &&
				recoveryContextRef.current === controller &&
				stateRef.current.stream.sessionMetadata.sessionId === sessionId &&
				!signal.aborted;

			try {
				while (isCurrent()) {
					try {
						const [snapshot, sessions] = await Promise.all([
							client.loadSession({ sessionId }),
							refreshSessions(),
						]);
						if (!isCurrent()) return false;
						consecutiveFailures = 0;
						const runtimeStatus = sessions.find((session) => session.sessionId === sessionId)?.status;
						dispatch({ type: "snapshot/merge", patch: { presentation: snapshot.presentation } });
						dispatch({ type: "session/metadata", metadata: snapshot.session });

						if (runtimeStatus === "running") {
							dispatch({ type: "status", status: "streaming" });
							dispatch({ type: "snapshot/merge", patch: { activityLabel: "Reconnecting…" } });
						} else if (runtimeStatus === "idle") {
							if (snapshot.messages.length > 0) {
								dispatch({
									type: "messages/set",
									messages: hydratePlanPresentationMessages(snapshot.messages, snapshot.planPresentations),
								});
							}
							dispatch({ type: "snapshot/merge", patch: { queue: { steering: [], followUp: [] } } });
							dispatch({ type: "snapshot/merge", patch: { planLabel: undefined } });
							dispatch({
								type: "snapshot/merge",
								patch: {
									activityLabel: snapshot.sessionReset ? "Started a fresh Pi session" : undefined,
								},
							});
							dispatch({ type: "error", error: null });
							dispatch({ type: "status", status: "ready" });
							return true;
						} else {
							if (snapshot.messages.length > 0) {
								dispatch({
									type: "messages/set",
									messages: hydratePlanPresentationMessages(snapshot.messages, snapshot.planPresentations),
								});
							}
							dispatch({ type: "snapshot/merge", patch: { activityLabel: undefined } });
							dispatch({ type: "error", error });
							dispatch({ type: "status", status: "error" });
							return false;
						}
						await waitForRecovery(signal);
					} catch {
						if (!isCurrent()) return false;
						consecutiveFailures += 1;
						if (consecutiveFailures >= 3) break;
						dispatch({ type: "snapshot/merge", patch: { activityLabel: "Refreshing conversation…" } });
						await waitForRecovery(signal);
					}
				}
				if (!isCurrent()) return false;
				dispatch({ type: "snapshot/merge", patch: { activityLabel: undefined } });
				dispatch({ type: "error", error });
				dispatch({ type: "status", status: "error" });
				return false;
			} finally {
				// Only tear down state this attempt still owns. A newer attempt
				// (steering restarted recovery) has already replaced the context.
				if (recoveryGenerationRef.current === generation) {
					releaseRecovery();
				}
			}
		},
		[client, dispatch, handleStreamEvent, refreshSessions, releaseRecovery, stateRef],
	);
	const ensureSession = useCallback(
		async (signal?: AbortSignal): Promise<ChatSessionMetadata> => {
			if (signal?.aborted) throw new Error("Session creation was aborted");
			const existing = stateRef.current.stream.sessionMetadata;
			if (existing.sessionId) return existing;
			const inFlight = sessionCreatePromiseRef.current;
			if (inFlight) return inFlight;
			const promise = client
				.createSession(projectIdRef.current, signal)
				.then((created) => {
					if (signal?.aborted) throw new Error("Session creation was aborted");
					dispatch({ type: "session/metadata", metadata: created.session });
					dispatch({ type: "snapshot/merge", patch: { presentation: created.presentation } });
					void refreshSessions();
					return created.session;
				})
				.finally(() => {
					if (sessionCreatePromiseRef.current === promise) {
						sessionCreatePromiseRef.current = null;
					}
				});
			sessionCreatePromiseRef.current = promise;
			return promise;
		},
		[client, dispatch, refreshSessions, stateRef],
	);
	const enqueueDuringStream = useCallback(
		async (
			trimmed: string,
			streamingBehavior: "steer" | "followUp" = "steer",
			options?: Pick<SendMessageInput, "attachments" | "mode" | "openUI" | "openUIArtifact" | "planAction">,
		) => {
			const originatingSessionId =
				stateRef.current.stream.sessionMetadata.sessionId ?? (await ensureSession()).sessionId;
			if (!originatingSessionId) throw new Error("Unable to queue a message without a session");

			const userMessage = createOptimisticUserMessage(trimmed);
			dispatch({ type: "messages/set", messages: (current) => [...current, userMessage] });
			dispatch({ type: "error", error: null });

			const previousAcceptance = queuedSubmissionTailRef.current;
			const acceptance = createStreamAdmission();
			const submission = previousAcceptance
				.catch(() => undefined)
				.then(async () => {
					try {
						const admission = findStreamAdmission(originatingSessionId);
						await admission?.promise;
						await client.streamMessage(
							{
								message: trimmed,
								attachments: options?.attachments,
								openUI: options?.openUI,
								openUIArtifact: options?.openUIArtifact,
								model,
								planAction: options?.planAction,
								mode: options?.mode,
								sessionId: originatingSessionId,
								streamingBehavior,
							},
							(event) => {
								if (event.type === "start" && event.requestKind === "session-command") {
									acceptance.resolve();
								}
								if (event.type === "done" && event.requestKind === "session-command") {
									if (stateRef.current.stream.sessionMetadata.sessionId !== originatingSessionId) return;
									// The command POST owns this local completion. Do not feed it
									// through the active turn reducer, which would settle or replace
									// the assistant message belonging to the main stream.
									dispatch({
										type: "messages/set",
										messages: (current) =>
											settleOptimisticUserMessage(
												current.some((message) => message.id === event.message.id)
													? current
													: [...current, event.message],
												userMessage.id,
											),
									});
									return;
								}
								if (event.type === "queue") {
									acceptance.resolve();
									dispatch({
										type: "snapshot/merge",
										patch: {
											queue: { steering: event.steering, followUp: event.followUp },
											activityLabel: streamingBehavior === "steer" ? "Steered" : "Follow-up queued",
										},
									});
								}
								if (event.type === "error") {
									throw chatErrorFromStreamEvent(event);
								}
							},
						);
						acceptance.resolve();
					} catch (err) {
						acceptance.reject(err);
						dispatch({
							type: "messages/set",
							messages: (current) => removeOptimisticUserMessage(current, userMessage.id),
						});
						throw err;
					}

					// The steered message is queued server-side, but the `queue` event only
					// ever lands on the *main* turn's NDJSON stream (which this POST didn't
					// open). Refresh the sessions list so the queue badge in the shell
					// reflects the just-steered item instead of waiting for the current
					// turn to end. Best-effort: a refresh failure must not roll back the
					// optimistic message after streamMessage already succeeded.
					try {
						await refreshSessions();
					} catch {
						// Ignore — the queue submission already landed server-side.
					}
				});
			queuedSubmissionTailRef.current = acceptance.promise.catch(() => undefined);
			await submission;
		},
		[client, dispatch, ensureSession, findStreamAdmission, model, refreshSessions, stateRef],
	);

	const sendMessage = useCallback(
		async ({
			text,
			attachments,
			openUI,
			openUIArtifact,
			planAction,
			mode,
			/** Mirror of the Alt/Option modifier at Enter-press time. */
			altKey,
		}: SendMessageInput) => {
			const trimmed = text.trim();
			if (!trimmed) return false;
			// Steering deliberately leaves recovery running. Cancelling it here used
			// to clear `active`/`applyEvent` while the loop restarted, so the SSE
			// replay channel stayed dead and replayed frames were dropped; the two
			// are independent, and the recovery loop's own controller is what
			// `stop()` aborts.

			if (
				status === "submitted" ||
				status === "streaming" ||
				findStreamAdmission(stateRef.current.stream.sessionMetadata.sessionId) !== undefined
			) {
				try {
					// Enter during stream = steer into the current turn.
					// Alt+Enter during stream = queue a follow-up after this turn.
					await enqueueDuringStream(trimmed, altKey ? "followUp" : "steer", {
						attachments,
						mode,
						openUI,
						openUIArtifact,
						planAction,
					});
					return true;
				} catch (err) {
					const nextError = err instanceof Error ? err : new Error(String(err));
					dispatch({ type: "error", error: nextError });
					notifyChatError(nextError);
					return false;
				}
			}

			dispatch({ type: "error", error: null });
			dispatch({ type: "snapshot/merge", patch: { activityLabel: undefined } });
			dispatch({ type: "status", status: "submitted" });

			const userMessage = createOptimisticUserMessage(trimmed);
			dispatch({ type: "messages/set", messages: (current) => [...current, userMessage] });
			const streamAdmission = createStreamAdmission();
			streamAdmission.sessionId = stateRef.current.stream.sessionMetadata.sessionId;
			streamAdmissionsRef.current.add(streamAdmission);
			const controller = new AbortController();
			pendingSendControllerRef.current = controller;
			let streamSessionId: string | undefined;
			let terminalDoneSeen = false;
			let streamContractFailed = false;

			try {
				const ensuredSession = await ensureSession(controller.signal);
				if (controller.signal.aborted) return false;
				const ensuredStreamSessionId = ensuredSession.sessionId;
				if (!ensuredStreamSessionId) throw new Error("Unable to start a session stream");
				streamSessionId = ensuredStreamSessionId;
				streamAdmission.sessionId = ensuredStreamSessionId;
				streamControllersRef.current.set(ensuredStreamSessionId, controller);
				await client.streamMessage(
					{
						message: trimmed,
						attachments,
						openUI,
						openUIArtifact,
						model,
						planAction,
						mode,
						sessionId: ensuredStreamSessionId,
						streamingBehavior: altKey ? "followUp" : "steer",
					},
					(event) => {
						if (event.type === "done" && !event.sessionReset) terminalDoneSeen = true;
						handleStreamEvent(event, ensuredStreamSessionId, mode);
						if (
							event.type === "done" &&
							event.requestKind === "session-command" &&
							stateRef.current.stream.sessionMetadata.sessionId === ensuredStreamSessionId
						) {
							dispatch({
								type: "messages/set",
								messages: (current) => settleOptimisticUserMessage(current, userMessage.id),
							});
						}
					},
					controller.signal,
				);

				let sessionStillRunning = false;
				try {
					// Reconcile even after a terminal frame. The live stream can contain
					// transient tool updates that are not present in its final message;
					// the canonical session transcript is the source of truth for the
					// completed conversation.
					sessionStillRunning = await reconcileSession(ensuredStreamSessionId);
				} catch {
					// Keep the existing streamed state when a best-effort transcript
					// refresh fails; the next session refresh can recover it.
				}
				if (
					stateRef.current.stream.sessionMetadata.sessionId === ensuredStreamSessionId &&
					(terminalDoneSeen || !sessionStillRunning)
				) {
					dispatch({ type: "status", status: "ready" });
				}
				return true;
			} catch (err) {
				if (streamAdmissionsRef.current.delete(streamAdmission)) {
					streamAdmission.reject(err);
				}
				if (!(err instanceof ChatStreamContractError)) {
					dispatch({
						type: "messages/set",
						messages: (current) => removeOptimisticUserMessage(current, userMessage.id),
					});
				} else {
					streamContractFailed = true;
				}
				if (controller.signal.aborted) return false;
				if (streamSessionId && stateRef.current.stream.sessionMetadata.sessionId !== streamSessionId) {
					void refreshSessions();
					return false;
				}
				if (err instanceof ChatStreamContractError && streamSessionId) {
					// Replaying the resumed SSE frames reconciles the interrupted turn
					// with what the runtime already emitted. `recoverInvalidStream` owns
					// the handoff, so a stale cursor from a different session is the only
					// state this site needs to reset.
					if (streamRecoveryRef.current.sessionId !== streamSessionId) {
						streamRecoveryRef.current.cursor = undefined;
					}
					return await recoverInvalidStream(streamSessionId, err, mode);
				}
				const recoveryDeps = { dispatch };
				const recovered =
					(await tryRecoverForbiddenSession(err, recoverFromForbiddenSession, recoveryDeps)) ||
					(await tryRecoverUnknownSession(err, recoverFromForbiddenSession, recoveryDeps));
				if (recovered) {
					return false;
				}
				const nextError = err instanceof Error ? err : new Error(String(err));
				dispatch({ type: "error", error: nextError });
				dispatch({ type: "status", status: "error" });
				notifyChatError(nextError);
				return false;
			} finally {
				if (streamAdmissionsRef.current.delete(streamAdmission)) {
					streamAdmission.reject(new Error("Chat stream ended before admission"));
				}
				if (controller.signal.aborted && !streamContractFailed) {
					dispatch({
						type: "messages/set",
						messages: (current) => removeOptimisticUserMessage(current, userMessage.id),
					});
				}
				if (pendingSendControllerRef.current === controller) {
					pendingSendControllerRef.current = null;
				}
				if (streamSessionId && controller && streamControllersRef.current.get(streamSessionId) === controller) {
					streamControllersRef.current.delete(streamSessionId);
				}
			}
		},
		[
			client,
			dispatch,
			ensureSession,
			enqueueDuringStream,
			findStreamAdmission,
			handleStreamEvent,
			model,
			pendingSendControllerRef,
			recoverFromForbiddenSession,
			recoverInvalidStream,
			reconcileSession,
			refreshSessions,
			stateRef,
			status,
			streamControllersRef,
		],
	);

	return {
		cancelStreamRecovery,
		resetStreamAdmission,
		sendMessage,
		streamRecoveryRef,
	};
}
