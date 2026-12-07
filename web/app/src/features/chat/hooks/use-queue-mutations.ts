import type { ChatQueueMutationKind, ChatQueueMutationRequest } from "@prime-agent/web-protocol/chat-protocol";
import { useCallback, useRef, type MutableRefObject } from "react";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import type { ChatDispatch, ChatState } from "@/features/chat/model/chat-session-reducer";

type QueueMutationsOptions = {
	client: ChatClient;
	dispatch: ChatDispatch;
	queueRevisionRef: MutableRefObject<number>;
	stateRef: MutableRefObject<ChatState>;
};

/**
 * Optimistic edits and deletes of queued steering/follow-up messages.
 *
 * Mutations serialize through a tail promise and re-resolve indices against
 * the queue revision captured when the mutation was requested, so a
 * concurrent stream frame can never apply a stale index.
 */
export function useQueuedMessageMutations({ client, dispatch, queueRevisionRef, stateRef }: QueueMutationsOptions) {
	const queuedMutationTailRef = useRef<Promise<unknown> | null>(null);

	const mutateQueuedMessage = useCallback(
		(
			lane: ChatQueueMutationRequest["lane"],
			index: number,
			expectedText: string,
			mutation: ChatQueueMutationKind,
			options?: { staleMessage?: string },
		) => {
			const originatingSessionId = stateRef.current.stream.sessionMetadata.sessionId;
			const requestedRevision = queueRevisionRef.current;
			const requestedItems =
				lane === "steering" ? stateRef.current.stream.queue.steering : stateRef.current.stream.queue.followUp;
			const requestedMatchCount = requestedItems.filter((item) => item === expectedText).length;
			const previousMutation = queuedMutationTailRef.current ?? Promise.resolve();
			const queuedMutation = previousMutation
				.catch(() => undefined)
				.then(async () => {
					if (!originatingSessionId || stateRef.current.stream.sessionMetadata.sessionId !== originatingSessionId)
						return false;
					const refuseStaleMutation = (expectedRace: boolean) => {
						if (!expectedRace && options?.staleMessage) {
							notifyChatError(new Error(options.staleMessage));
						}
						return false;
					};
					const current = stateRef.current.stream.queue;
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
					dispatch({ type: "snapshot/merge", patch: { queue: optimistic } });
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
							stateRef.current.stream.sessionMetadata.sessionId !== originatingSessionId ||
							queueRevisionRef.current !== requestRevision
						) {
							return result.status === "applied";
						}
						dispatch({ type: "snapshot/merge", patch: { queue: result.queue } });
						return result.status === "applied";
					} catch (queueError) {
						if (
							stateRef.current.stream.sessionMetadata.sessionId === originatingSessionId &&
							queueRevisionRef.current === requestRevision &&
							stateRef.current.stream.queue === optimistic
						) {
							dispatch({ type: "snapshot/merge", patch: { queue: current } });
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
		[client, dispatch, queueRevisionRef, stateRef],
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
				{
					staleMessage: "The queued message changed before it could be updated.",
				},
			),
		[mutateQueuedMessage],
	);

	return { deleteQueuedMessage, editQueuedMessage };
}
