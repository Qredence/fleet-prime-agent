import type { ChatSessionMetadata, ChatStreamEvent } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage, ChatStatus } from "@prime-agent/web-protocol/chat-types";
import type { ChatStreamEventDeps } from "@/features/chat/lib/chat-stream-deps";
import { DEFAULT_STREAM_DEPS } from "@/features/chat/lib/chat-stream-deps";
import {
	applyChatStreamEvent,
	type ChatStreamSnapshot,
	EMPTY_QUEUE_STATE,
	EMPTY_SESSION_PRESENTATION,
	normalizeSessionMetadata,
} from "@/features/chat/lib/chat-stream-state";

/**
 * The per-session chat store. `stream` is the full transcript snapshot the
 * stream reducers already produce, so an SSE frame is always applied against
 * the committed snapshot instead of a bag of sibling refs that can go stale
 * mid-turn.
 */
export type ChatState = {
	stream: ChatStreamSnapshot;
	assistantId: string | null;
	status: ChatStatus;
	error: Error | null;
};

export type ChatAction =
	| { type: "stream/event"; event: ChatStreamEvent }
	| { type: "session/hydrated"; snapshot: ChatStreamSnapshot; resetAssistant?: boolean }
	| { type: "session/reset"; metadata: ChatSessionMetadata }
	| { type: "session/metadata"; metadata: ChatSessionMetadata }
	| {
			type: "messages/set";
			messages: Array<ChatMessage> | ((current: Array<ChatMessage>) => Array<ChatMessage>);
	  }
	| { type: "snapshot/merge"; patch: Partial<ChatStreamSnapshot> }
	| { type: "status"; status: ChatStatus }
	| { type: "error"; error: Error | null };

/**
 * The store's dispatch: a reference-stable transition into the chat state.
 * Consumers read it as a plain callback; the store hook owns its eagerly
 * applied implementation.
 */
export type ChatDispatch = (action: ChatAction) => void;

/**
 * Builds the chat store's initial state.
 *
 * @param metadata - The route-selected session metadata the hook mounts with
 * @returns A ready, empty conversation bound to that session
 */
export function initialChatState(metadata: ChatSessionMetadata): ChatState {
	return {
		stream: {
			messages: [],
			queue: EMPTY_QUEUE_STATE,
			sessionMetadata: normalizeSessionMetadata(metadata),
		},
		assistantId: null,
		status: "ready",
		error: null,
	};
}

/**
 * The chat session store reducer.
 *
 * `stream/event` is the only path that touches the transcript incrementally;
 * every other action is a whole-value replacement so callers keep exact
 * control over what changed. Status and error never change as a side effect
 * of transcript work: callers own those transitions explicitly.
 *
 * @param state - The committed chat state
 * @param action - The store action to apply
 * @param deps - Injected id/time sources for stream application; defaults read `crypto` and `Date`
 * @returns The next chat state
 */
export function chatSessionReducer(
	state: ChatState,
	action: ChatAction,
	deps: ChatStreamEventDeps = DEFAULT_STREAM_DEPS,
): ChatState {
	switch (action.type) {
		case "stream/event": {
			const next = applyChatStreamEvent(
				{ assistantId: state.assistantId, snapshot: state.stream },
				action.event,
				deps,
			);
			return {
				...state,
				stream: next.snapshot,
				assistantId: next.assistantId,
			};
		}
		case "session/hydrated": {
			// Preserve the open bubble for main-session resync. A child reload
			// replaces the thread, so its next frame must use the new snapshot.
			return {
				...state,
				stream: action.snapshot,
				assistantId: action.resetAssistant ? null : state.assistantId,
			};
		}
		case "session/reset": {
			// Recovery, project switch, and active-session delete all reset to
			// exactly this shape. Adapter capabilities survive: they describe
			// the daemon connection, not the session.
			return {
				stream: {
					...state.stream,
					activityLabel: undefined,
					messages: [],
					planLabel: undefined,
					presentation: EMPTY_SESSION_PRESENTATION,
					queue: EMPTY_QUEUE_STATE,
					sessionMetadata: normalizeSessionMetadata(action.metadata),
				},
				assistantId: null,
				status: "ready",
				error: null,
			};
		}
		case "session/metadata": {
			const next = normalizeSessionMetadata(action.metadata);
			const current = state.stream.sessionMetadata;
			// Reference-equal no-op: callers (resume, bootstrap) dispatch this on
			// every completion and rely on unchanged selections not invalidating
			// queue mutations or re-rendering.
			if (current.sessionId === next.sessionId && current.projectId === next.projectId) {
				return state;
			}
			return {
				...state,
				stream: {
					...state.stream,
					sessionMetadata: next,
				},
			};
		}
		case "messages/set": {
			const messages =
				typeof action.messages === "function" ? action.messages(state.stream.messages) : action.messages;
			return {
				...state,
				stream: {
					...state.stream,
					messages,
				},
			};
		}
		case "snapshot/merge": {
			return {
				...state,
				stream: {
					...state.stream,
					...action.patch,
				},
			};
		}
		case "status": {
			if (state.status === action.status) return state;
			return {
				...state,
				status: action.status,
			};
		}
		case "error": {
			if (state.error === action.error) return state;
			return {
				...state,
				error: action.error,
			};
		}
	}
}

/**
 * Binds the injected id/time sources so `useReducer` receives a plain
 * `(state, action)` reducer while stream application stays deterministic
 * under StrictMode double-invocation and in tests.
 *
 * @param deps - The id/time sources stream application should read
 * @returns A reducer bound to those deps
 */
export function createChatSessionReducer(deps: ChatStreamEventDeps) {
	return (state: ChatState, action: ChatAction): ChatState => chatSessionReducer(state, action, deps);
}
