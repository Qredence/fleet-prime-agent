import type { ProjectId } from "@prime-agent/web-protocol";
import type { ChatQuestionAnswer } from "@prime-agent/web-protocol/chat-protocol";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { derivePrimeAgentArtifactRuns } from "@/features/artifacts/lib/prime-agent-artifacts";
import { chatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import { queueLabel } from "@/features/chat/lib/chat-helpers";
import { useChatCommands, useChatResources } from "@/features/chat/hooks/chat-queries";
import type { WorkspaceSession } from "@/features/chat/hooks/use-workspace-session";
import { usePiChat } from "@/features/chat/hooks/use-pi-chat";
import { useSkipPendingQuestion } from "@/features/chat/hooks/use-skip-pending-question";
import { useThrottledTranscriptSummary } from "@/features/chat/hooks/use-throttled-transcript-summary";
import { useAgentTabs } from "@/features/sessions/hooks/use-agent-tabs";

export type WorkspaceConversation = ReturnType<typeof useConversation>;

/**
 * Owns the live conversation: the per-session chat store, the resources and
 * command catalogs scoped to it, derived artifact runs, the pending-question
 * skip path, and the agent (subagent) tabs.
 *
 * Panel routing and workspace actions live in `useWorkspacePanels`; the
 * transcript reveal/highlight state derived from the session tree is exposed
 * there because viewing a tree message also selects the main column.
 */
export function useConversation({
	session,
	projectId,
	sessionId,
}: {
	session: WorkspaceSession;
	projectId?: ProjectId;
	sessionId?: string;
}) {
	const { activeProjectId, persistProjectHint, shell } = session;
	const { setThinkingLevel } = shell;
	const piChat = usePiChat(shell.modelSelection, {
		// Rebuilt per render: the hook keeps it in a ref and reads it once at
		// bootstrap, so its identity is not worth holding stable.
		initialSessionMetadata: { projectId, sessionId },
		projectId: activeProjectId,
		persistSession: persistProjectHint,
	});
	const {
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
		persistOpenUIArtifact,
		presentation,
		queue,
		renameSession,
		resumeSession,
		sendMessage,
		sessionMetadata,
		sessions,
		startNewSession,
		status,
		stop,
	} = piChat;

	const {
		data: resourcesData,
		isLoading: resourcesLoading,
		isFetching: resourcesRefreshing,
		error: resourcesError,
		refetch: refetchResources,
	} = useChatResources(activeProjectId, sessionMetadata.sessionId ?? undefined);
	const { data: commandsData } = useChatCommands(activeProjectId, sessionMetadata.sessionId ?? undefined);

	const resources = resourcesData ?? null;

	const artifactRuns = useMemo(
		() => derivePrimeAgentArtifactRuns(messages, presentation, status),
		[messages, presentation, status],
	);
	const appliedPresentationThinkingKeyRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!presentation.thinkingLevel) return;
		const key = `${sessionMetadata.sessionId}:${presentation.thinkingLevel}`;
		if (appliedPresentationThinkingKeyRef.current === key) return;
		appliedPresentationThinkingKeyRef.current = key;
		setThinkingLevel(presentation.thinkingLevel);
	}, [presentation.thinkingLevel, sessionMetadata.sessionId, setThinkingLevel]);

	const skipPendingQuestion = useCallback(
		async ({ toolCallId, answer }: { toolCallId: string; answer: ChatQuestionAnswer }) => {
			const result = await answerQuestion({ toolCallId, answer });
			if (!result.ok) throw new Error(result.message ?? "Unable to skip the unsupported questionnaire.");
		},
		[answerQuestion],
	);
	const handleQuestionSkipError = useCallback(
		(error: unknown) => {
			stop();
			notifyChatError(error);
		},
		[stop],
	);
	useSkipPendingQuestion(messages, status, skipPendingQuestion, handleQuestionSkipError);

	const loadSubagentSession = useCallback(
		(parentSessionId: string, childId: string) => chatClient.loadSubagentSession(parentSessionId, childId),
		[],
	);
	const agentTabs = useAgentTabs({
		activeProjectId,
		loadSubagentSession,
		presentation,
		rootSessionId: sessionMetadata.sessionId,
	});

	const transcriptSummary = useThrottledTranscriptSummary(messages, status, sessionMetadata.sessionId ?? "");

	return {
		activityLabel,
		agentTabs,
		answerQuestion,
		appendLocalMessage,
		artifactRuns,
		commandsData,
		deleteQueuedMessage,
		deleteSession,
		editQueuedMessage,
		error,
		getMessages,
		getSessionMetadata,
		infoDescription: queueLabel(queue) ?? activityLabel ?? planLabel,
		loadSubagentSession,
		messages,
		persistOpenUIArtifact,
		planLabel,
		presentation,
		queue,
		refetchResources,
		renameSession,
		resources,
		resourcesError,
		resourcesLoading,
		resourcesRefreshing,
		resumeSession,
		sendMessage,
		sessionMetadata,
		sessions,
		startNewSession,
		status,
		stop,
		transcriptSummary,
	};
}
