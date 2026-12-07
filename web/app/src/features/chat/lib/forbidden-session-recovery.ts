import type { ProjectId } from "@prime-agent/web-protocol/fleet-contract";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import { isForbiddenSessionError, isUnknownSessionError } from "@/features/chat/lib/chat-fetch";
import type { ChatDispatch } from "@/features/chat/model/chat-session-reducer";

export type ForbiddenSessionRecoveryDeps = {
	client: ChatClient;
	dispatch: ChatDispatch;
	isCurrent?: () => boolean;
	projectId?: ProjectId;
	refreshSessions: () => Promise<unknown>;
	refreshProjects: () => Promise<unknown>;
};

export async function runForbiddenSessionRecovery(deps: ForbiddenSessionRecoveryDeps) {
	if (deps.isCurrent && !deps.isCurrent()) return;
	deps.dispatch({ type: "session/reset", metadata: {} });

	const result = await deps.client.createSession(deps.projectId);
	if (deps.isCurrent && !deps.isCurrent()) return;
	deps.dispatch({ type: "session/metadata", metadata: result.session });
	deps.dispatch({ type: "messages/set", messages: result.messages });
	deps.dispatch({ type: "snapshot/merge", patch: { presentation: result.presentation } });
	deps.dispatch({
		type: "snapshot/merge",
		patch: { activityLabel: result.sessionReset ? "Started a fresh Pi session" : undefined },
	});
	await deps.refreshSessions();
	await deps.refreshProjects();
}

async function tryRecoverMatchingSessionError(
	error: unknown,
	matches: (error: unknown) => boolean,
	recover: () => Promise<void>,
	deps: Pick<ForbiddenSessionRecoveryDeps, "dispatch" | "isCurrent">,
) {
	if (!matches(error)) {
		return false;
	}

	try {
		await recover();
	} catch (recoveryError) {
		if (deps.isCurrent && !deps.isCurrent()) return true;
		const nextError = recoveryError instanceof Error ? recoveryError : new Error(String(recoveryError));
		deps.dispatch({ type: "error", error: nextError });
		deps.dispatch({ type: "status", status: "error" });
		notifyChatError(nextError);
	}

	return true;
}

export async function tryRecoverForbiddenSession(
	error: unknown,
	recover: () => Promise<void>,
	deps: Pick<ForbiddenSessionRecoveryDeps, "dispatch" | "isCurrent">,
) {
	return tryRecoverMatchingSessionError(error, isForbiddenSessionError, recover, deps);
}

/** 404 twin of the forbidden-session recovery: a listed transcript the daemon can no longer resume. */
export async function tryRecoverUnknownSession(
	error: unknown,
	recover: () => Promise<void>,
	deps: Pick<ForbiddenSessionRecoveryDeps, "dispatch" | "isCurrent">,
) {
	return tryRecoverMatchingSessionError(error, isUnknownSessionError, recover, deps);
}
