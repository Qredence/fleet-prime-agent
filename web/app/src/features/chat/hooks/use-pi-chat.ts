import type {
	ChatMode,
	ChatModelSelection,
	ChatOpenUIArtifactUpsertRequest,
	ChatPlanAction,
	ChatSessionInfo,
	ChatSessionMetadata,
	OpenUIHtmlArtifactPayload,
} from "@prime-agent/web-protocol/chat-protocol";
import type { ChatAttachment, ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import {
	chatQueryKeys,
	sessionsListOptions,
	useDeleteChatSession,
	useRenameChatSession,
} from "@/features/chat/hooks/chat-queries";
import { useChatSessionStore } from "@/features/chat/hooks/use-chat-session-store";
import { usePiChatMessaging } from "@/features/chat/hooks/use-messaging";
import { useQuestionAnswer } from "@/features/chat/hooks/use-question-answer";
import { usePiChatSessionEvents } from "@/features/chat/hooks/use-session-events";
import { useQueuedMessageMutations } from "@/features/chat/hooks/use-queue-mutations";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { chatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import {
	runForbiddenSessionRecovery,
	tryRecoverForbiddenSession,
	tryRecoverUnknownSession,
} from "@/features/chat/lib/forbidden-session-recovery";
import { EMPTY_QUEUE_STATE, EMPTY_SESSION_PRESENTATION } from "@/features/chat/lib/chat-stream-state";
import { hydratePlanPresentationMessages } from "@/features/chat/lib/plan-presentation";
import type { ChatDispatch, ChatState } from "@/features/chat/model/chat-session-reducer";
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
	dispatch: ChatDispatch;
	initialSessionMetadataRef: MutableRefObject<ChatSessionMetadata>;
	initializedRef: MutableRefObject<boolean>;
	resumeRequestRef: MutableRefObject<number>;
	recoverFromForbiddenSession: (projectIdOverride?: ProjectId | null, isCurrent?: () => boolean) => Promise<void>;
	readSessions: () => Promise<Array<ChatSessionInfo>>;
};

/** Initial session list + load; exported for focused tests. */
export function usePiChatBootstrap({
	client,
	dispatch,
	initialSessionMetadataRef,
	initializedRef,
	resumeRequestRef,
	recoverFromForbiddenSession,
	readSessions,
}: PiChatBootstrapOptions) {
	useEffect(() => {
		if (initializedRef.current) return;
		initializedRef.current = true;
		const controller = new AbortController();
		const generation = resumeRequestRef.current;
		const isCurrent = () => !controller.signal.aborted && resumeRequestRef.current === generation;
		let completed = false;
		dispatch({ type: "status", status: "ready" });
		dispatch({ type: "error", error: null });
		dispatch({
			type: "snapshot/merge",
			patch: { queue: EMPTY_QUEUE_STATE, activityLabel: undefined, planLabel: undefined },
		});
		dispatch({ type: "messages/set", messages: [] });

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
					dispatch({
						type: "session/metadata",
						metadata: storedSession.projectId ? { projectId: storedSession.projectId } : {},
					});
					return undefined;
				}
				const metadata = selected
					? storedSession
					: { sessionId: fallback.sessionId, projectId: fallback.projectId };
				return client.loadSession(metadata);
			})
			.then((result) => {
				if (!result || !isCurrent()) return;
				dispatch({ type: "session/metadata", metadata: result.session });
				dispatch({
					type: "messages/set",
					messages: hydratePlanPresentationMessages(result.messages, result.planPresentations),
				});
				dispatch({
					type: "snapshot/merge",
					patch: {
						presentation: result.presentation,
						activityLabel: result.sessionReset ? "Started a fresh Pi session" : undefined,
					},
				});
			})
			.catch(async (err) => {
				if (!isCurrent()) return;
				const recoveryDeps = { dispatch, isCurrent };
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
				dispatch({ type: "error", error: nextError });
				dispatch({ type: "status", status: "error" });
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
		dispatch,
		initialSessionMetadataRef,
		initializedRef,
		readSessions,
		recoverFromForbiddenSession,
		resumeRequestRef,
	]);
}

/**
 * Provides chat state and controls for managing Pi sessions, messages, streaming, queues, and presentations.
 *
 * All transcript, queue, label, presentation, and capability state lives in
 * one chat session store; this hook wires its dispatch into bootstrap,
 * messaging, session events, and the workspace-facing return value.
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
	const initialSessionMetadataRef = useRef(initialSessionMetadata);
	const projectIdRef = useRef(projectId);
	const queueRevisionRef = useRef(0);
	const pendingSendControllerRef = useRef<AbortController | null>(null);
	const streamControllersRef = useRef(new Map<string, AbortController>());
	const resumeRequestRef = useRef(0);
	const initializedRef = useRef(false);
	const sendMessageRef = useRef<(input: SendMessageInput) => Promise<boolean>>(() => Promise.resolve(false));

	// Reading the callback from a ref keeps `persistSession` out of the store
	// commit path: an unstable prop would otherwise re-commit per render.
	const persistSessionRef = useRef(persistSession);
	useEffect(() => {
		persistSessionRef.current = persistSession;
	}, [persistSession]);

	// Side effects the old per-setter callbacks owned: queue-revision staleness
	// guarding and last-project persistence ride on every committed store
	// transition instead of living inside individual setters.
	const handleStoreCommit = useCallback((previous: ChatState, next: ChatState) => {
		if (next.stream.queue !== previous.stream.queue) queueRevisionRef.current += 1;
		const previousMetadata = previous.stream.sessionMetadata;
		const nextMetadata = next.stream.sessionMetadata;
		if (
			nextMetadata !== previousMetadata &&
			(nextMetadata.sessionId !== previousMetadata.sessionId ||
				nextMetadata.projectId !== previousMetadata.projectId)
		) {
			queueRevisionRef.current += 1;
			persistSessionRef.current(nextMetadata);
		}
	}, []);
	const { state, stateRef, dispatch } = useChatSessionStore(initialSessionMetadata, handleStoreCommit);

	// Append an assistant-role message from the web UI itself (never sent to
	// prime-agent). Used by slash-command handlers (/session /context /logs
	// /export /reload /fast …) to echo the result into the conversation the
	// way the TUI's `showStatus`/`showError` does. Not persisted to disk —
	// these are modal echoes for the user, not transcript entries the agent
	// should reason over.
	const appendLocalMessage = useCallback(
		(text: string) => {
			dispatch({
				type: "messages/set",
				messages: (current) => [
					...current,
					{
						id: crypto.randomUUID(),
						role: "assistant" as const,
						source: "local",
						createdAt: Date.now(),
						parts: [{ type: "text" as const, text }],
					},
				],
			});
		},
		[dispatch],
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
				dispatch,
			});
		},
		[client, dispatch, projectIdRef, queryClient, refreshSessions],
	);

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
		dispatch,
		initialSessionMetadataRef,
		initializedRef,
		resumeRequestRef,
		recoverFromForbiddenSession,
		readSessions,
	});

	const { cancelStreamRecovery, resetStreamAdmission, sendMessage, streamRecoveryRef } = usePiChatMessaging({
		client,
		dispatch,
		model,
		pendingSendControllerRef,
		projectId,
		recoverFromForbiddenSession,
		refreshSessions,
		stateRef,
		status: state.status,
		streamControllersRef,
	});

	const { deleteQueuedMessage, editQueuedMessage } = useQueuedMessageMutations({
		client,
		dispatch,
		queueRevisionRef,
		stateRef,
	});

	const answerQuestion = useQuestionAnswer({ client, dispatch, sendMessageRef, stateRef });

	const invalidateQueueMutations = useCallback(() => {
		queueRevisionRef.current += 1;
	}, []);

	const persistOpenUIArtifact = useCallback(
		async (candidate: OpenUIArtifactCandidate): Promise<string | undefined> => {
			const sessionId = stateRef.current.stream.sessionMetadata.sessionId;
			if (!sessionId) return undefined;
			const result = await client.upsertOpenUIArtifact({ sessionId, ...candidate });
			if (stateRef.current.stream.sessionMetadata.sessionId === sessionId) {
				dispatch({ type: "snapshot/merge", patch: { presentation: result.presentation } });
			}
			return result.artifact.id;
		},
		[client, dispatch, stateRef],
	);

	const stop = useCallback(() => {
		cancelStreamRecovery();
		const metadata = stateRef.current.stream.sessionMetadata;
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
		dispatch({ type: "status", status: "ready" });
		dispatch({ type: "snapshot/merge", patch: { queue: EMPTY_QUEUE_STATE, activityLabel: undefined } });
	}, [cancelStreamRecovery, client, dispatch, invalidateQueueMutations, resetStreamAdmission, stateRef]);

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
				dispatch({ type: "status", status: "ready" });
			}
			const result = await client.createSession(options?.projectId ?? projectIdRef.current ?? projectId);
			if (!isCurrent()) return;
			dispatch({ type: "session/metadata", metadata: result.session });
			dispatch({ type: "messages/set", messages: [] });
			dispatch({ type: "snapshot/merge", patch: { presentation: result.presentation } });
			dispatch({
				type: "snapshot/merge",
				patch: { queue: EMPTY_QUEUE_STATE, activityLabel: undefined, planLabel: undefined },
			});
			// A turn started on the previous session can mark this composer streaming
			// while createSession is in flight. The new session is idle unless its
			// own stream controller is already registered.
			dispatch({
				type: "status",
				status: streamControllersRef.current.has(result.session.sessionId ?? "") ? "streaming" : "ready",
			});
			notify.success("New session started");
			await refreshSessions();
			await queryClient.invalidateQueries({ queryKey: chatQueryKeys.projects.list });
		},
		[
			cancelStreamRecovery,
			client,
			dispatch,
			invalidateQueueMutations,
			projectId,
			projectIdRef,
			queryClient,
			refreshSessions,
			stop,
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
				dispatch({ type: "session/metadata", metadata: result.session });
				dispatch({
					type: "messages/set",
					messages: hydratePlanPresentationMessages(result.messages, result.planPresentations),
				});
				dispatch({ type: "snapshot/merge", patch: { presentation: result.presentation } });
				dispatch({
					type: "snapshot/merge",
					patch: {
						queue: EMPTY_QUEUE_STATE,
						activityLabel: result.sessionReset ? "Started a fresh Pi session" : undefined,
						planLabel: undefined,
					},
				});
				dispatch({
					type: "status",
					status: streamControllersRef.current.has(result.session.sessionId ?? "") ? "streaming" : "ready",
				});
				await refreshSessions();
				if (!isCurrent()) return false;
				return true;
			} catch (err) {
				// A newer resume may have selected a session while this request was
				// in flight. Do not let its recovery replace that newer selection.
				if (!isCurrent()) return false;
				const recoveryDeps = { dispatch, isCurrent };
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
				dispatch({ type: "error", error: nextError });
				dispatch({ type: "status", status: "error" });
				notifyChatError(nextError);
				return false;
			}
		},
		[
			cancelStreamRecovery,
			client,
			dispatch,
			invalidateQueueMutations,
			recoverFromForbiddenSession,
			refreshSessions,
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
			// Project switch resets to exactly the session/reset shape: metadata,
			// transcript, queue, labels, presentation, status, and error all clear;
			// adapter capabilities survive because they describe the daemon
			// connection, not the session.
			dispatch({ type: "session/reset", metadata: { projectId: nextProjectId } });
			return true;
		},
		[cancelStreamRecovery, dispatch, invalidateQueueMutations, resumeSession],
	);

	useEffect(() => {
		sendMessageRef.current = sendMessage;
	}, [sendMessage]);

	usePiChatSessionEvents({
		client,
		dispatch,
		recoveryRef: streamRecoveryRef,
		sessionId: state.stream.sessionMetadata.sessionId,
		stateRef,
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
			const deletingActive = stateRef.current.stream.sessionMetadata.sessionId === sessionId;
			if (deletingActive) stop();
			try {
				await deleteChatSession.mutateAsync(sessionId);
				removeSessionOpenUIState(sessionId);
			} catch (err) {
				notifyChatError(err);
				return false;
			}
			if (stateRef.current.stream.sessionMetadata.sessionId === sessionId) {
				dispatch({ type: "session/reset", metadata: {} });
			}
			return true;
		},
		[deleteChatSession, dispatch, stateRef, stop],
	);

	// Stable synchronous escape hatches over the store's committed mirror:
	// consumers list these in their own callback deps, so they must never
	// change identity, and the mirror read must not become a dependency.
	// eslint-disable-next-line react-hooks/exhaustive-deps -- reads the store's synchronous mirror by design
	const getSessionMetadata = useCallback(() => stateRef.current.stream.sessionMetadata, []);
	// eslint-disable-next-line react-hooks/exhaustive-deps -- reads the store's synchronous mirror by design
	const getMessages = useCallback(() => stateRef.current.stream.messages, []);
	const setError = useCallback((error: Error | null) => dispatch({ type: "error", error }), [dispatch]);

	return {
		activityLabel: state.stream.activityLabel,
		answerQuestion,
		appendLocalMessage,
		deleteQueuedMessage,
		editQueuedMessage,
		deleteSession,
		error: state.error,
		getMessages,
		getSessionMetadata,
		messages: state.stream.messages,
		planLabel: state.stream.planLabel,
		// The presentation is a whole-value replacement that every writer
		// supplies; before the first hydration the store has none, and the
		// historical contract handed consumers the cleared-session value.
		presentation: state.stream.presentation ?? EMPTY_SESSION_PRESENTATION,
		persistOpenUIArtifact,
		queue: state.stream.queue,
		renameSession,
		refreshSessions,
		resumeSession,
		sendMessage,
		sessionMetadata: state.stream.sessionMetadata,
		sessions,
		setError,
		startNewSession,
		status: state.status,
		stop,
		switchProject,
	};
}
