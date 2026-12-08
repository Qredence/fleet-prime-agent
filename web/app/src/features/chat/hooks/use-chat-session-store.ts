import type { MutableRefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSessionMetadata } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatDispatch } from "@/features/chat/model/chat-session-reducer";
import { chatSessionReducer, initialChatState, type ChatState } from "@/features/chat/model/chat-session-reducer";

/**
 * A synchronous observer for committed store transitions. It carries the side
 * effects that used to live inside individual setters (queue-revision
 * bookkeeping, last-project persistence), keeping the reducer pure.
 */
export type ChatStoreCommit = (previous: ChatState, next: ChatState) => void;

export type ChatSessionStore = {
	state: ChatState;
	/** Synchronous mirror of `state`; readable immediately after a dispatch. */
	stateRef: MutableRefObject<ChatState>;
	dispatch: ChatDispatch;
};

/**
 * The chat session store: one eager reducer over `ChatState`.
 *
 * The messaging and SSE paths read state synchronously right after writing it
 * in the same tick, which React's `useReducer` scheduling does not guarantee.
 * Dispatching applies the reducer immediately, mirrors the result into
 * `stateRef`, and then schedules the render — so a frame is always applied
 * against the committed snapshot instead of a bag of sibling refs that can go
 * stale mid-turn.
 *
 * @param initialSessionMetadata - The route-selected session the hook mounts with
 * @param onCommit - Optional side-effect observer invoked after each committed
 *   transition; keep it stable, it is read through a ref
 * @returns The render state, its synchronous mirror, and a stable dispatch
 */
export function useChatSessionStore(
	initialSessionMetadata: ChatSessionMetadata,
	onCommit?: ChatStoreCommit,
): ChatSessionStore {
	const [state, setState] = useState<ChatState>(() => initialChatState(initialSessionMetadata));
	const stateRef = useRef(state);
	const onCommitRef = useRef(onCommit);
	useEffect(() => {
		onCommitRef.current = onCommit;
	}, [onCommit]);
	const dispatch = useCallback<ChatDispatch>((action) => {
		const previous = stateRef.current;
		const next = chatSessionReducer(previous, action);
		if (next === previous) return;
		stateRef.current = next;
		setState(next);
		onCommitRef.current?.(previous, next);
	}, []);
	return { state, stateRef, dispatch };
}
