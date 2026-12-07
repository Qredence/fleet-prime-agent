import type {
	ChatMode,
	ChatModelSelection,
	ChatOpenUIArtifactUpsertRequest,
	ChatPlanAction,
	ChatQuestionAnswer,
	ChatQueueMutationKind,
	ChatQueueMutationRequest,
	ChatSessionInfo,
	ChatSessionMetadata,
	ChatStreamEvent,
	FleetAdapterCapabilities,
	OpenUIHtmlArtifactPayload,
	PrimeAgentSessionPresentation,
} from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage, ChatStatus } from "@prime-agent/web-protocol/chat-types";
import type { ChatAttachment, ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type MutableRefObject, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { chatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import type { QueueState } from "@/features/chat/lib/chat-fetch";
import {
	applyChatStreamEvent,
	EMPTY_QUEUE_STATE,
	EMPTY_SESSION_PRESENTATION,
	normalizeSessionMetadata,
} from "@/features/chat/lib/chat-stream-state";
import { hydratePlanPresentationMessages, planPresentationForToolCall } from "@/features/chat/lib/plan-presentation";
import { isPlanDecisionToolCall } from "@/features/chat/lib/plan-state";
import {
	chatQueryKeys,
	sessionsListOptions,
	useDeleteChatSession,
	useRenameChatSession,
} from "@/features/chat/hooks/chat-queries";
import { resolvePlanDecisionMessages } from "@/features/chat/hooks/use-pi-chat-plan-decisions";
import { usePiChatMessaging, usePiChatSessionEvents } from "@/features/chat/hooks/use-pi-chat-stream";
import {
	runForbiddenSessionRecovery,
	tryRecoverForbiddenSession,
	tryRecoverUnknownSession,
} from "@/features/chat/lib/forbidden-session-recovery";
import { notify } from "@/lib/notify";
import { removeSessionOpenUIState } from "@/lib/openui/openui-state-cleanup";

export type SendMessageInput = {
	text: string;
	attachments?: Array<ChatAttachment>;
	openUI?: boolean;
	openUIArtifact?: boolean;
	planAction?: ChatPlanAction;
	mode?: ChatMode;
	/** Mirror of the Alt/Option modifier at Enter-press time. */
	altKey?: boolean;
};

export type OpenUIArtifactCandidate = Pick<ChatOpenUIArtifactUpsertRequest, "assistantMessageId" | "artifactIndex"> & {
	artifact: OpenUIHtmlArtifactPayload;
};

export type UsePiChatOptions = {
	client?: ChatClient;
	initialSessionMetadata: ChatSessionMetadata;
	projectId?: string;
	persistSession: (metadata: ChatSessionMetadata) => void;
};

type PiChatBootstrapOptions = {
	client: ChatClient;
	initialSessionMetadataRef: MutableRefObject<ChatSessionMetadata>;
	initializedRef: MutableRefObject<boolean>;
	resumeRequestRef: MutableRefObject<number>;
	recoverFromForbiddenSession: (projectIdOverride?: ProjectId | null, isCurrent?: () => boolean) => Promise<void>;
	readSessions: () => Promise<Array<ChatSessionInfo>>;
	setActivityLabelSynced: (label: string | undefined) => void;
	setError: (error: Error | null) => void;
	setMessagesSynced: (updater: Array<ChatMessage> | ((current: Array<ChatMessage>) => Array<ChatMessage>)) => void;
	setPlanLabelSynced: (label: string | undefined) => void;
	setPresentationSynced: (presentation: PrimeAgentSessionPresentation) => void;
	setQueueSynced: (queue: QueueState) => void;
	setSessionMetadataSynced: (metadata: ChatSessionMetadata) => void;
	setStatus: (status: ChatStatus) => void;
};

/** Initial session list + load; exported for focused tests. */
export function usePiChatBootstrap({
	client,
	initialSessionMetadataRef,
	initializedRef,
	resumeRequestRef,
	recoverFromForbiddenSession,
	readSessions,
	setActivityLabelSynced,
	setError,
	setMessagesSynced,
	setPlanLabelSynced,
	setPresentationSynced,
	setQueueSynced,
	setSessionMetadataSynced,
	setStatus,
}: PiChatBootstrapOptions) {
	useEffect(() => {
		if (initializedRef.current) return;
		initializedRef.current = true;
		const controller = new AbortController();
		const generation = resumeRequestRef.current;
		const isCurrent = () => !controller.signal.aborted && resumeRequestRef.current === generation;
		let completed = false;
		setStatus("ready");
		setError(null);
		setQueueSynced(EMPTY_QUEUE_STATE);
		setActivityLabelSynced(undefined);
		setPlanLabelSynced(undefined);
		setMessagesSynced([]);

		const storedSession = initialSessionMetadataRef.current;
		void readSessions()
			.then((availableSessions) => {
				if (!isCurrent()) return undefined;
				const selected = storedSession.sessionId
					? availableSessions.find((candidate) => candidate.sessionId === storedSession.sessionId)
					: undefined;
				const fallback =
					selected ??
					(storedSession.projectId
						? availableSessions.find((candidate) => candidate.projectId === storedSession.projectId)
						: availableSessions[0]);
				if (!fallback) {
					setSessionMetadataSynced(storedSession.projectId ? { projectId: storedSession.projectId } : {});
					return undefined;
				}
				const metadata = selected
					? storedSession
					: { sessionId: fallback.sessionId, projectId: fallback.projectId };
				return client.loadSession(metadata);
			})
			.then((result) => {
				if (!result || !isCurrent()) return;
				setSessionMetadataSynced(result.session);
				setMessagesSynced(hydratePlanPresentationMessages(result.messages, result.planPresentations));
				setPresentationSynced(result.presentation);
				setActivityLabelSynced(result.sessionReset ? "Started a fresh Pi session" : undefined);
			})
			.catch(async (err) => {
				if (!isCurrent()) return;
				const recoveryDeps = { setError, setStatus, isCurrent };
				const recovered =
					(await tryRecoverForbiddenSession(
						err,
						() => recoverFromForbiddenSession(undefined, isCurrent),
						recoveryDeps,
					)) ||
					(await tryRecoverUnknownSession(
						err,
						() => recoverFromForbiddenSession(undefined, isCurrent),
						recoveryDeps,
					));
				if (recovered || !isCurrent()) return;
				const nextError = err instanceof Error ? err : new Error(String(err));
				setError(nextError);
				setStatus("error");
				notifyChatError(nextError);
			})
			.finally(() => {
				completed = true;
			});

		return () => {
			controller.abort();
			if (!completed) initializedRef.current = false;
		};
	}, [
		client,
		initialSessionMetadataRef,
		initializedRef,
		resumeRequestRef,
		recoverFromForbiddenSession,
		readSessions,
		setActivityLabelSynced,
		setError,
		setMessagesSynced,
		setPlanLabelSynced,
		setPresentationSynced,
		setQueueSynced,
		setSessionMetadataSynced,
		setStatus,
	]);
}

function useSyncedState<T>(initialValue: T | (() => T)): [T, RefObject<T>, (updater: T | ((current: T) => T)) => void] {
	const [state, setState] = useState<T>(initialValue);
	const ref = useRef<T>(state);
	const setSynced = useCallback((updater: T | ((current: T) => T)) => {
		const next = typeof updater === "function" ? (updater as (current: T) => T)(ref.current) : updater;
		ref.current = next;
		setState(next);
	}, []);
	return [state, ref, setSynced];
}

/**
 * Provides chat state and controls for managing Pi sessions, messages, streaming, queues, and presentations.
 *
 * @param model - The model selection used for chat responses.
 * @param options - Configuration for the chat client, initial session, persistence, and project context.
 * @returns The current chat state and operations for interacting with sessions and messages.
 */
export function usePiChat(model: ChatModelSelection | undefined, options: UsePiChatOptions) {
	const { client = chatClient, initialSessionMetadata, persistSession, projectId } = options;
	const queryClient = useQueryClient();
	const sessionsQuery = useQuery(sessionsListOptions(undefined, client));
	const sessions = sessionsQuery.data ?? [];
	const renameChatSession = useRenameChatSession(client);
	const deleteChatSession = useDeleteChatSession(client);
	const [messages, messagesRef, setMessagesSynced] = useSyncedState<Array<ChatMessage>>([]);
	const [status, setStatus] = useState<ChatStatus>("ready");
	const [error, setError] = useState<Error | null>(null);
	const [sessionMetadata, setSessionMetadata] = useState<ChatSessionMetadata>(() => initialSessionMetadata);
	const [activityLabel, activityLabelRef, setActivityLabelSynced] = useSyncedState<string | undefined>(undefined);
	const [planLabel, planLabelRef, setPlanLabelSynced] = useSyncedState<string | undefined>(undefined);
	const [queue, setQueue] = useState<QueueState>(EMPTY_QUEUE_STATE);
	const [presentation, presentationRef, setPresentationSynced] = useSyncedState<PrimeAgentSessionPresentation>(
		() => EMPTY_SESSION_PRESENTATION,
	);
	const initialSessionMetadataRef = useRef(initialSessionMetadata);
	const projectIdRef = useRef(projectId);
	const sessionMetadataRef = useRef(sessionMetadata);
	const queueRef = useRef(queue);
	const queueRevisionRef = useRef(0);
	const queuedMutationTailRef = useRef<Promise<unknown> | null>(null);
	const pendingSendControllerRef = useRef<AbortController | null>(null);
	const streamControllersRef = useRef(new Map<string, AbortController>());
	const resumeRequestRef = useRef(0);
	const statusRef = useRef(status);
	const initializedRef = useRef(false);
	const sendMessageRef = useRef<(input: SendMessageInput) => Promise<boolean>>(() => Promise.resolve(false));

	// Append an assistant-role message from the web UI itself (never sent to
	// prime-agent). Used by slash-command handlers (/session /context /logs
	// /export /reload /fast …) to echo the result into the conversation the
	// way the TUI's `showStatus`/`showError` does. Not persisted to disk —
	// these are modal echoes for the user, not transcript entries the agent
	// should reason over.
	const appendLocalMessage = useCallback(
		(text: string) => {
			setMessagesSynced((current) => [
				...current,
				{
					id: crypto.randomUUID(),
					role: "assistant" as const,
					source: "local",
					createdAt: Date.now(),
					parts: [{ type: "text" as const, text }],
				},
			]);
		},
		[setMessagesSynced],
	);

	// Reading the callback from a ref keeps `setSessionMetadataSynced` stable:
	// the bootstrap effect depends on it, and an unstable dep would restart the
	// session load on every render.
	const persistSessionRef = useRef(persistSession);
	useEffect(() => {
		persistSessionRef.current = persistSession;
	}, [persistSession]);

	const setSessionMetadataSynced = useCallback((metadata: ChatSessionMetadata) => {
		const current = sessionMetadataRef.current;
		const next = normalizeSessionMetadata(metadata);
		if (current.sessionId === next.sessionId && current.projectId === next.projectId) {
			return;
		}

		queueRevisionRef.current += 1;
		sessionMetadataRef.current = next;
		setSessionMetadata(next);
		persistSessionRef.current(next);
	}, []);

	const setQueueSynced = useCallback((nextQueue: QueueState) => {
		queueRevisionRef.current += 1;
		queueRef.current = nextQueue;
		setQueue(nextQueue);
	}, []);

	const invalidateQueueMutations = useCallback(() => {
		queueRevisionRef.current += 1;
	}, []);

	const persistOpenUIArtifact = useCallback(
		async (candidate: OpenUIArtifactCandidate): Promise<string | undefined> => {
			const sessionId = sessionMetadataRef.current.sessionId;
			if (!sessionId) return undefined;
			const result = await client.upsertOpenUIArtifact({ sessionId, ...candidate });
			if (sessionMetadataRef.current.sessionId === sessionId) setPresentationSynced(result.presentation);
			return result.artifact.id;
		},
		[client, setPresentationSynced],
	);
	useEffect(() => {
		projectIdRef.current = projectId;
	}, [projectId]);

	const refreshSessions = useCallback(async () => {
		return queryClient.fetchQuery({
			...sessionsListOptions(undefined, client),
			staleTime: 0,
		});
	}, [client, queryClient]);
	// Bootstrap discovery runs right after the route loader fetched the list, so
	// it reuses fresh cache instead of forcing a second identical request.
	const readSessions = useCallback(async () => {
		return queryClient.fetchQuery(sessionsListOptions(undefined, client));
	}, [client, queryClient]);

	const recoverFromForbiddenSession = useCallback(
		// An override recovers into the project the caller asked to resume,
		// instead of the hook-level default captured at mount.
		(projectIdOverride?: ProjectId | null, ownsSelection?: () => boolean) => {
			const generation = resumeRequestRef.current;
			return runForbiddenSessionRecovery({
				isCurrent: ownsSelection ?? (() => resumeRequestRef.current === generation),
				client,
				projectId: projectIdOverride ?? projectIdRef.current,
				refreshSessions,
				refreshProjects: () => queryClient.invalidateQueries({ queryKey: chatQueryKeys.projects.list }),
				setActivityLabelSynced,
				setError,
				setMessagesSynced,
				setPlanLabelSynced,
				setPresentationSynced,
				setQueueSynced,
				setSessionMetadataSynced,
				setStatus,
			});
		},
		[
			client,
			queryClient,
			refreshSessions,
			setActivityLabelSynced,
			setMessagesSynced,
			setPlanLabelSynced,
			setPresentationSynced,
			setQueueSynced,
			setSessionMetadataSynced,
		],
	);

	const submitQuestionAnswer = useCallback(
		async ({ toolCallId, answer }: { toolCallId?: string; answer: ChatQuestionAnswer }) => {
			if (isPlanDecisionToolCall(toolCallId)) {
				const nextMessages = resolvePlanDecisionMessages(messagesRef.current, toolCallId, answer);
				setMessagesSynced(nextMessages);
				const presentation = planPresentationForToolCall(nextMessages, toolCallId);
				if (presentation && sessionMetadataRef.current.sessionId) {
					await client
						.upsertPlanPresentation({
							sessionId: sessionMetadataRef.current.sessionId,
							presentation,
						})
						.catch(() => undefined);
				}
				const selected = answer.selectedIds?.[0];
				if (selected === "execute") {
					await sendMessageRef.current({
						text: "Execute the approved plan.",
						mode: "agent",
						planAction: "execute",
						openUI: true,
					});
					// The run settled; drop the persisted "executing" state so reloads
					// do not show a stale in-flight plan card.
					const settledPresentation = planPresentationForToolCall(messagesRef.current, toolCallId);
					if (settledPresentation && sessionMetadataRef.current.sessionId) {
						await client
							.upsertPlanPresentation({
								sessionId: sessionMetadataRef.current.sessionId,
								presentation: {
									...settledPresentation,
									state: { ...settledPresentation.state, executing: false },
								},
							})
							.catch(() => undefined);
					}
					if (settledPresentation) {
						// Keep the visible card in sync with the settled record: without
						// this the in-memory presentation keeps showing "executing".
						setMessagesSynced((current) =>
							current.map((message) => {
								if (message.role !== "assistant") return message;
								return {
									...message,
									parts: message.parts.map((part) => {
										if (
											part.type !== "tool-PlanWrite" ||
											part.toolCallId !== toolCallId ||
											!part.input ||
											typeof part.input !== "object"
										) {
											return part;
										}
										const input = part.input as Record<string, unknown>;
										const presentation = input.presentation;
										if (!presentation || typeof presentation !== "object") return part;
										return {
											...part,
											input: {
												...input,
												executing: false,
												presentation: { ...presentation, executing: false },
											},
										};
									}),
								};
							}),
						);
					}
				} else if (selected === "refine" || answer.text?.trim()) {
					await sendMessageRef.current({
						text: answer.text?.trim() || "Refine the plan.",
						mode: "plan",
						planAction: "refine",
						openUI: true,
					});
				}
				return { ok: true };
			}
			const result = await client.answerQuestion({
				sessionId: sessionMetadataRef.current.sessionId,
				toolCallId,
				answer,
			});

			if (result.message) {
				await sendMessageRef.current({
					text: result.message,
					planAction: result.planAction,
				});
			}

			return result;
		},
		[client, messagesRef, setMessagesSynced],
	);

	useEffect(() => {
		sessionMetadataRef.current = sessionMetadata;
	}, [sessionMetadata]);

	useEffect(() => {
		statusRef.current = status;
	}, [status]);

	useEffect(() => {
		initialSessionMetadataRef.current = initialSessionMetadata;
	}, [initialSessionMetadata]);

	useEffect(() => {
		const controllers = streamControllersRef.current;
		return () => {
			pendingSendControllerRef.current?.abort();
			pendingSendControllerRef.current = null;
			for (const controller of controllers.values()) controller.abort();
			controllers.clear();
		};
	}, []);

	usePiChatBootstrap({
		client,
		initialSessionMetadataRef,
		initializedRef,
		resumeRequestRef,
		recoverFromForbiddenSession,
		readSessions,
		setActivityLabelSynced,
		setError,
		setMessagesSynced,
		setPlanLabelSynced,
		setPresentationSynced,
		setQueueSynced,
		setSessionMetadataSynced,
		setStatus,
	});

	const adapterCapabilitiesRef = useRef<FleetAdapterCapabilities | undefined>(undefined);
	const setAdapterCapabilities = useCallback((capabilities: FleetAdapterCapabilities | undefined) => {
		adapterCapabilitiesRef.current = capabilities;
	}, []);
	const applyConversationEvent = useCallback(
		(assistantId: string | null, event: ChatStreamEvent) => {
			const next = applyChatStreamEvent(
				{
					assistantId,
					snapshot: {
						adapterCapabilities: adapterCapabilitiesRef.current,
						activityLabel: activityLabelRef.current,
						messages: messagesRef.current,
						presentation: presentationRef.current,
						planLabel: planLabelRef.current,
						queue: queueRef.current,
						sessionMetadata: sessionMetadataRef.current,
					},
				},
				event,
			);
			const { snapshot } = next;
			setAdapterCapabilities(snapshot.adapterCapabilities);
			setMessagesSynced(snapshot.messages);
			if (snapshot.presentation) setPresentationSynced(snapshot.presentation);
			setSessionMetadataSynced(snapshot.sessionMetadata);
			setQueueSynced(snapshot.queue);
			setActivityLabelSynced(snapshot.activityLabel);
			setPlanLabelSynced(snapshot.planLabel);
			return next.assistantId;
		},
		[
			activityLabelRef,
			messagesRef,
			planLabelRef,
			presentationRef,
			setActivityLabelSynced,
			setAdapterCapabilities,
			setMessagesSynced,
			setPlanLabelSynced,
			setPresentationSynced,
			setQueueSynced,
			setSessionMetadataSynced,
		],
	);
	const { cancelStreamRecovery, resetStreamAdmission, sendMessage, streamRecoveryRef } = usePiChatMessaging({
		applyConversationEvent,
		client,
		model,
		pendingSendControllerRef,
		projectId,
		recoverFromForbiddenSession,
		refreshSessions,
		sessionMetadataRef,
		setActivityLabelSynced,
		setError,
		setMessagesSynced,
		setPresentationSynced,
		setPlanLabelSynced,
		setQueueSynced,
		setSessionMetadataSynced,
		setStatus,
		streamControllersRef,
		status,
	});

	const stop = useCallback(() => {
		cancelStreamRecovery();
		const metadata = sessionMetadataRef.current;
		resetStreamAdmission(metadata.sessionId);
		pendingSendControllerRef.current?.abort();
		pendingSendControllerRef.current = null;
		if (metadata.sessionId) {
			void client.abortSession(metadata).catch(() => undefined);
		}
		if (metadata.sessionId) {
			streamControllersRef.current.get(metadata.sessionId)?.abort();
			streamControllersRef.current.delete(metadata.sessionId);
		}
		invalidateQueueMutations();
		setStatus("ready");
		setQueueSynced(EMPTY_QUEUE_STATE);
		setActivityLabelSynced(undefined);
	}, [
		cancelStreamRecovery,
		client,
		invalidateQueueMutations,
		resetStreamAdmission,
		setActivityLabelSynced,
		setQueueSynced,
	]);

	const mutateQueuedMessage = useCallback(
		(
			lane: ChatQueueMutationRequest["lane"],
			index: number,
			expectedText: string,
			mutation: ChatQueueMutationKind,
			options?: { staleMessage?: string },
		) => {
			const originatingSessionId = sessionMetadataRef.current.sessionId;
			const requestedRevision = queueRevisionRef.current;
			const requestedItems = lane === "steering" ? queueRef.current.steering : queueRef.current.followUp;
			const requestedMatchCount = requestedItems.filter((item) => item === expectedText).length;
			const previousMutation = queuedMutationTailRef.current ?? Promise.resolve();
			const queuedMutation = previousMutation
				.catch(() => undefined)
				.then(async () => {
					if (!originatingSessionId || sessionMetadataRef.current.sessionId !== originatingSessionId) return false;
					const refuseStaleMutation = (expectedRace: boolean) => {
						if (!expectedRace && options?.staleMessage) {
							notifyChatError(new Error(options.staleMessage));
						}
						return false;
					};
					const current = queueRef.current;
					const items = lane === "steering" ? current.steering : current.followUp;
					let resolvedIndex: number | undefined;
					if (queueRevisionRef.current === requestedRevision) {
						resolvedIndex = items[index] === expectedText ? index : undefined;
					} else {
						if (requestedMatchCount !== 1) return refuseStaleMutation(true);
						// Queue snapshots expose text only, so a unique match in both snapshots
						// is the only safe way to resolve an item after a revision.
						const currentMatches = items.reduce<Array<number>>((matches, item, itemIndex) => {
							if (item === expectedText) matches.push(itemIndex);
							return matches;
						}, []);
						resolvedIndex = currentMatches.length === 1 ? currentMatches[0] : undefined;
					}
					if (resolvedIndex === undefined)
						return refuseStaleMutation(queueRevisionRef.current !== requestedRevision);

					const optimistic =
						mutation.type === "delete"
							? {
									...current,
									[lane]: items.filter((_, itemIndex) => itemIndex !== resolvedIndex),
								}
							: {
									...current,
									[lane]: items.map((item, itemIndex) => (itemIndex === resolvedIndex ? mutation.text : item)),
								};
					setQueueSynced(optimistic);
					const requestRevision = queueRevisionRef.current;

					try {
						const result = await client.mutateQueuedMessage({
							sessionId: originatingSessionId,
							lane,
							index: resolvedIndex,
							expectedText,
							mutation,
						});
						if (
							sessionMetadataRef.current.sessionId !== originatingSessionId ||
							queueRevisionRef.current !== requestRevision
						) {
							return result.status === "applied";
						}
						setQueueSynced(result.queue);
						return result.status === "applied";
					} catch (queueError) {
						if (
							sessionMetadataRef.current.sessionId === originatingSessionId &&
							queueRevisionRef.current === requestRevision &&
							queueRef.current === optimistic
						) {
							setQueueSynced(current);
						}
						throw queueError;
					}
				});
			queuedMutationTailRef.current = queuedMutation.then(
				() => undefined,
				() => undefined,
			);
			return queuedMutation;
		},
		[client, setQueueSynced],
	);

	const deleteQueuedMessage = useCallback(
		(lane: ChatQueueMutationRequest["lane"], index: number, expectedText: string) =>
			mutateQueuedMessage(
				lane,
				index,
				expectedText,
				{ type: "delete" },
				{
					staleMessage: "The queued message changed before it could be deleted.",
				},
			),
		[mutateQueuedMessage],
	);

	const editQueuedMessage = useCallback(
		(lane: ChatQueueMutationRequest["lane"], index: number, expectedText: string, nextText: string) =>
			mutateQueuedMessage(
				lane,
				index,
				expectedText,
				{ type: "replace", text: nextText, lane },
				{ staleMessage: "The queued message changed before it could be updated." },
			),
		[mutateQueuedMessage],
	);

	/**
	 * Creates a session and adopts it only if no newer create or resume request has started.
	 * Passing `preserveRunning: false` stops the active session before creating the replacement.
	 *
	 * @throws If session creation or the subsequent session-list refresh fails.
	 */
	const startNewSession = useCallback(
		async (options?: { projectId?: string; preserveRunning?: boolean }) => {
			cancelStreamRecovery();
			const requestId = resumeRequestRef.current + 1;
			resumeRequestRef.current = requestId;
			const isCurrent = () => resumeRequestRef.current === requestId;
			if (options?.preserveRunning === false) stop();
			else {
				invalidateQueueMutations();
				setStatus("ready");
			}
			const result = await client.createSession(options?.projectId ?? projectIdRef.current ?? projectId);
			if (!isCurrent()) return;
			setSessionMetadataSynced(result.session);
			setMessagesSynced([]);
			setPresentationSynced(result.presentation);
			setQueueSynced(EMPTY_QUEUE_STATE);
			setActivityLabelSynced(undefined);
			setPlanLabelSynced(undefined);
			// A turn started on the previous session can mark this composer streaming
			// while createSession is in flight. The new session is idle unless its
			// own stream controller is already registered.
			setStatus(streamControllersRef.current.has(result.session.sessionId ?? "") ? "streaming" : "ready");
			notify.success("New session started");
			await refreshSessions();
			await queryClient.invalidateQueries({ queryKey: chatQueryKeys.projects.list });
		},
		[
			client,
			queryClient,
			refreshSessions,
			setActivityLabelSynced,
			setMessagesSynced,
			setPresentationSynced,
			setPlanLabelSynced,
			setQueueSynced,
			setSessionMetadataSynced,
			invalidateQueueMutations,
			cancelStreamRecovery,
			stop,
			projectId,
		],
	);

	const resumeSession = useCallback(
		async (metadata: ChatSessionMetadata, options?: { preserveRunning?: boolean }) => {
			cancelStreamRecovery();
			const requestId = resumeRequestRef.current + 1;
			resumeRequestRef.current = requestId;
			const isCurrent = () => resumeRequestRef.current === requestId;
			invalidateQueueMutations();
			try {
				if (options?.preserveRunning === false) stop();
				const result = await client.resumeSession(metadata);
				if (!isCurrent()) return false;
				setSessionMetadataSynced(result.session);
				setMessagesSynced(hydratePlanPresentationMessages(result.messages, result.planPresentations));
				setPresentationSynced(result.presentation);
				setQueueSynced(EMPTY_QUEUE_STATE);
				setActivityLabelSynced(result.sessionReset ? "Started a fresh Pi session" : undefined);
				setPlanLabelSynced(undefined);
				setStatus(streamControllersRef.current.has(result.session.sessionId ?? "") ? "streaming" : "ready");
				await refreshSessions();
				if (!isCurrent()) return false;
				return true;
			} catch (err) {
				// A newer resume may have selected a session while this request was
				// in flight. Do not let its recovery replace that newer selection.
				if (!isCurrent()) return false;
				const recoveryDeps = { setError, setStatus, isCurrent };
				// Recover into the project this resume targeted; mid-switch the
				// hook-level default may still point at the previous project.
				const recover = () => recoverFromForbiddenSession(metadata.projectId, isCurrent);
				const recovered =
					(await tryRecoverForbiddenSession(err, recover, recoveryDeps)) ||
					(await tryRecoverUnknownSession(err, recover, recoveryDeps));
				if (!isCurrent()) return false;
				if (recovered) {
					return false;
				}
				const nextError = err instanceof Error ? err : new Error(String(err));
				setError(nextError);
				setStatus("error");
				notifyChatError(nextError);
				return false;
			}
		},
		[
			client,
			recoverFromForbiddenSession,
			refreshSessions,
			setActivityLabelSynced,
			setMessagesSynced,
			setPresentationSynced,
			setPlanLabelSynced,
			setQueueSynced,
			setSessionMetadataSynced,
			invalidateQueueMutations,
			cancelStreamRecovery,
			stop,
		],
	);

	const switchProject = useCallback(
		async (nextProjectId: string, nextSessionId?: string) => {
			if (nextSessionId) {
				return resumeSession({ sessionId: nextSessionId, projectId: nextProjectId }, { preserveRunning: true });
			}
			resumeRequestRef.current++;
			cancelStreamRecovery();
			invalidateQueueMutations();
			setSessionMetadataSynced({ projectId: nextProjectId });
			setMessagesSynced([]);
			setPresentationSynced(EMPTY_SESSION_PRESENTATION);
			setQueueSynced(EMPTY_QUEUE_STATE);
			setActivityLabelSynced(undefined);
			setPlanLabelSynced(undefined);
			setStatus("ready");
			return true;
		},
		[
			cancelStreamRecovery,
			resumeSession,
			setActivityLabelSynced,
			setMessagesSynced,
			setPlanLabelSynced,
			setPresentationSynced,
			setQueueSynced,
			setSessionMetadataSynced,
			invalidateQueueMutations,
		],
	);

	useEffect(() => {
		sendMessageRef.current = sendMessage;
	}, [sendMessage]);

	usePiChatSessionEvents({
		client,
		presentationRef,
		recoveryRef: streamRecoveryRef,
		sessionId: sessionMetadata.sessionId,
		sessionMetadataRef,
		setActivityLabelSynced,
		setAdapterCapabilities,
		setMessagesSynced,
		setPresentationSynced,
		setQueueSynced,
		setSessionMetadataSynced,
		statusRef,
		queueRef,
	});

	const renameSession = useCallback(
		async (sessionId: string, title: string): Promise<boolean> => {
			try {
				await renameChatSession.mutateAsync({ sessionId, title });
				return true;
			} catch (err) {
				notifyChatError(err);
				return false;
			}
		},
		[renameChatSession],
	);
	/**
	 * Deletes a session, clearing the conversation only if that session is still active when deletion completes.
	 *
	 * @returns `false` when deletion fails; otherwise `true` after refreshing the session list.
	 * @throws If refreshing the session list fails after deletion.
	 */
	const deleteSession = useCallback(
		async (sessionId: string): Promise<boolean> => {
			const deletingActive = sessionMetadataRef.current.sessionId === sessionId;
			if (deletingActive) stop();
			try {
				await deleteChatSession.mutateAsync(sessionId);
				removeSessionOpenUIState(sessionId);
			} catch (err) {
				notifyChatError(err);
				return false;
			}
			if (sessionMetadataRef.current.sessionId === sessionId) {
				setSessionMetadataSynced({});
				setMessagesSynced([]);
				setPresentationSynced(EMPTY_SESSION_PRESENTATION);
			}
			return true;
		},
		[deleteChatSession, setMessagesSynced, setPresentationSynced, setSessionMetadataSynced, stop],
	);

	const getSessionMetadata = useCallback(() => sessionMetadataRef.current, []);
	const getMessages = useCallback(() => messagesRef.current, [messagesRef]);
	const answerQuestion = submitQuestionAnswer;

	return {
		activityLabel,
		answerQuestion,
		appendLocalMessage,
		deleteQueuedMessage,
		editQueuedMessage,
		deleteSession,
		error,
		getMessages,
		getSessionMetadata,
		messages,
		planLabel,
		presentation,
		persistOpenUIArtifact,
		queue,
		renameSession,
		refreshSessions,
		resumeSession,
		sendMessage,
		sessionMetadata,
		sessions,
		setError,
		startNewSession,
		status,
		stop,
		switchProject,
	};
}
