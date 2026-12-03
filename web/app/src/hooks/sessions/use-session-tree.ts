import type { ChatSessionMetadata } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatStatus } from "@prime-agent/web-protocol/chat-types";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { chatClient } from "@/lib/chat/chat-client";
import { sessionTreeOptions } from "@/hooks/chat/chat-queries";

type UseSessionTreeArgs = {
	sessionMetadata: ChatSessionMetadata;
	status: ChatStatus;
	resumeSession: (metadata: ChatSessionMetadata) => Promise<boolean>;
	rightPanel: string | null;
};

function errorMessage(error: unknown): string | null {
	if (!error) return null;
	return error instanceof Error ? error.message : String(error);
}

/** Reads the tree after a navigation. Drops any request that started earlier so its response cannot replace the new tree. */
function fetchSessionTreeAfterNavigation(queryClient: QueryClient, sessionId: string) {
	const options = sessionTreeOptions(sessionId);
	return queryClient.cancelQueries({ queryKey: options.queryKey }).then(() =>
		queryClient.fetchQuery({
			...options,
			staleTime: 0,
		}),
	);
}

export function useSessionTree({ sessionMetadata, status, resumeSession, rightPanel }: UseSessionTreeArgs) {
	const sessionId = sessionMetadata.sessionId;
	const queryClient = useQueryClient();
	const treeQuery = useQuery({
		...sessionTreeOptions(sessionId || "none"),
		enabled: rightPanel === "session-tree" && Boolean(sessionId),
	});
	const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
	const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
	const [rewindPending, setRewindPending] = useState(false);
	const treeGenerationRef = useRef(0);
	const [boundSessionId, setBoundSessionId] = useState(sessionId);

	if (sessionId !== boundSessionId) {
		setBoundSessionId(sessionId);
		setRewindPending(false);
		setSelectedEntryId(null);
		setHighlightedMessageId(null);
	}

	useLayoutEffect(() => {
		treeGenerationRef.current += 1;
	}, [sessionId]);

	const refreshSessionTree = useCallback(async () => {
		if (!sessionId) return;
		treeGenerationRef.current += 1;
		await queryClient.fetchQuery({ ...sessionTreeOptions(sessionId), staleTime: 0 });
	}, [queryClient, sessionId]);

	const selectSessionTreeEntry = useCallback((entryId: string, messageId?: string) => {
		setSelectedEntryId(entryId);
		setHighlightedMessageId(messageId ?? null);
	}, []);

	const rewindSessionTree = useCallback(
		async (entryId: string, expectedLeafId: string | null) => {
			if (!sessionId) {
				throw new Error("No active session to rewind.");
			}
			const rewindSessionId = sessionId;
			const rewindMetadata = sessionMetadata;
			const rewindGeneration = ++treeGenerationRef.current;
			const isCurrentRewind = () => treeGenerationRef.current === rewindGeneration;

			setRewindPending(true);
			try {
				await chatClient.navigateSessionTree({
					sessionId: rewindSessionId,
					targetEntryId: entryId,
					...(expectedLeafId ? { expectedLeafId } : {}),
				});
				if (!isCurrentRewind()) {
					throw new Error("Session changed during rewind.");
				}
				setHighlightedMessageId(null);
				const resumed = await resumeSession(rewindMetadata);
				if (!isCurrentRewind()) {
					throw new Error("Session changed during rewind.");
				}
				if (!resumed) {
					throw new Error("Failed to resume session after rewind.");
				}
				const after = await fetchSessionTreeAfterNavigation(queryClient, rewindSessionId);
				if (!isCurrentRewind()) {
					throw new Error("Session changed during rewind.");
				}
				setSelectedEntryId(after.leafId);
			} catch (rewindError) {
				if (isCurrentRewind()) {
					try {
						const after = await fetchSessionTreeAfterNavigation(queryClient, rewindSessionId);
						if (isCurrentRewind()) setSelectedEntryId(after.leafId);
					} catch {
						/* keep the cached snapshot if reconcile also fails */
					}
				}
				throw rewindError;
			} finally {
				if (isCurrentRewind()) setRewindPending(false);
			}
		},
		[queryClient, resumeSession, sessionMetadata, sessionId],
	);

	return {
		sessionTreeSnapshot: sessionId ? (treeQuery.data ?? null) : null,
		sessionTreeLoading: (treeQuery.isPending && treeQuery.fetchStatus === "fetching") || rewindPending,
		sessionTreeRefreshing: treeQuery.isFetching,
		sessionTreeError: treeQuery.isError ? errorMessage(treeQuery.error) : null,
		selectedSessionTreeEntryId: selectedEntryId,
		highlightedTranscriptMessageId: highlightedMessageId,
		refreshSessionTree,
		selectSessionTreeEntry,
		rewindSessionTree,
		isSessionTreeStreaming: status === "streaming" || status === "submitted",
	};
}
