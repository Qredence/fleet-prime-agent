import type { PrimeAgentSessionPresentation } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatMessage, ChatStatus } from "@prime-agent/web-protocol/chat-types";
import type { ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import type { QueueState } from "@/features/chat/lib/chat-fetch";
import { isForbiddenSessionError, isUnknownSessionError } from "@/features/chat/lib/chat-fetch";
import { EMPTY_QUEUE_STATE, EMPTY_SESSION_PRESENTATION } from "@/features/chat/lib/chat-stream-state";

export type ForbiddenSessionRecoveryDeps = {
	client: ChatClient;
	isCurrent?: () => boolean;
	projectId?: ProjectId;
	refreshSessions: () => Promise<unknown>;
	refreshProjects: () => Promise<unknown>;
	setActivityLabelSynced: (label: string | undefined) => void;
	setError: (error: Error | null) => void;
	setMessagesSynced: (updater: Array<ChatMessage> | ((current: Array<ChatMessage>) => Array<ChatMessage>)) => void;
	setPlanLabelSynced: (label: string | undefined) => void;
	setPresentationSynced: (presentation: PrimeAgentSessionPresentation) => void;
	setQueueSynced: (queue: QueueState) => void;
	setSessionMetadataSynced: (metadata: { sessionId?: string; projectId?: ProjectId | null }) => void;
	setStatus: (status: ChatStatus) => void;
};

export async function runForbiddenSessionRecovery(deps: ForbiddenSessionRecoveryDeps) {
	if (deps.isCurrent && !deps.isCurrent()) return;
	deps.setSessionMetadataSynced({});
	deps.setMessagesSynced([]);
	deps.setQueueSynced(EMPTY_QUEUE_STATE);
	deps.setActivityLabelSynced(undefined);
	deps.setPlanLabelSynced(undefined);
	deps.setPresentationSynced(EMPTY_SESSION_PRESENTATION);
	deps.setError(null);
	deps.setStatus("ready");

	const result = await deps.client.createSession(deps.projectId);
	if (deps.isCurrent && !deps.isCurrent()) return;
	deps.setSessionMetadataSynced(result.session);
	deps.setMessagesSynced(result.messages);
	deps.setPresentationSynced(result.presentation);
	deps.setActivityLabelSynced(result.sessionReset ? "Started a fresh Pi session" : undefined);
	await deps.refreshSessions();
	await deps.refreshProjects();
}

async function tryRecoverMatchingSessionError(
	error: unknown,
	matches: (error: unknown) => boolean,
	recover: () => Promise<void>,
	deps: Pick<ForbiddenSessionRecoveryDeps, "setError" | "setStatus" | "isCurrent">,
) {
	if (!matches(error)) {
		return false;
	}

	try {
		await recover();
	} catch (recoveryError) {
		if (deps.isCurrent && !deps.isCurrent()) return true;
		const nextError = recoveryError instanceof Error ? recoveryError : new Error(String(recoveryError));
		deps.setError(nextError);
		deps.setStatus("error");
		notifyChatError(nextError);
	}

	return true;
}

export async function tryRecoverForbiddenSession(
	error: unknown,
	recover: () => Promise<void>,
	deps: Pick<ForbiddenSessionRecoveryDeps, "setError" | "setStatus" | "isCurrent">,
) {
	return tryRecoverMatchingSessionError(error, isForbiddenSessionError, recover, deps);
}

/** 404 twin of the forbidden-session recovery: a listed transcript the daemon can no longer resume. */
export async function tryRecoverUnknownSession(
	error: unknown,
	recover: () => Promise<void>,
	deps: Pick<ForbiddenSessionRecoveryDeps, "setError" | "setStatus" | "isCurrent">,
) {
	return tryRecoverMatchingSessionError(error, isUnknownSessionError, recover, deps);
}
