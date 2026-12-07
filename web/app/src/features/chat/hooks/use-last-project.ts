import { ChatSessionMetadataSchema } from "@prime-agent/web-protocol/chat-protocol.zod";
import { useCallback } from "react";
import { readStoredValue, removeStoredValue, writeStoredValue } from "@/lib/safe-storage";

const LAST_PROJECT_STORAGE_KEY = "fleet-prime:v1:last-project";
const LEGACY_SESSION_STORAGE_KEY = "fleet-prime:v1:chat-session";
const LEGACY_SESSIONS_STORAGE_KEY = "fleet-prime:v1:chat-sessions";

/**
 * Reads the last project the workspace opened.
 *
 * Session selection lives in the URL now. This hint only decides which project
 * `/` forwards to. Both legacy session keys are read once for the project id and
 * then removed so the pre-URL format cannot resurrect a stale session.
 */
export function readLastProjectId(): string | undefined {
	const stored = readStoredValue(LAST_PROJECT_STORAGE_KEY);
	if (stored) return stored;
	const legacyProjectId = migrateLegacySessionStorage();
	if (legacyProjectId) writeStoredValue(LAST_PROJECT_STORAGE_KEY, legacyProjectId);
	return legacyProjectId;
}

function migrateLegacySessionStorage(): string | undefined {
	const projectId = readLegacyProjectId();
	removeStoredValue(LEGACY_SESSION_STORAGE_KEY);
	removeStoredValue(LEGACY_SESSIONS_STORAGE_KEY);
	return projectId;
}

function readLegacyProjectId(): string | undefined {
	const raw = readStoredValue(LEGACY_SESSION_STORAGE_KEY);
	if (raw) {
		const projectId = parseStoredProjectId(raw);
		if (projectId) return projectId;
	}
	const legacyScopes = readStoredValue(LEGACY_SESSIONS_STORAGE_KEY);
	if (!legacyScopes) return undefined;
	try {
		const parsed = JSON.parse(legacyScopes) as { normal?: unknown } | null;
		return projectIdFromMetadata(parsed?.normal);
	} catch {
		return undefined;
	}
}

function parseStoredProjectId(raw: string): string | undefined {
	try {
		return projectIdFromMetadata(JSON.parse(raw));
	} catch {
		return undefined;
	}
}

function projectIdFromMetadata(value: unknown): string | undefined {
	const result = ChatSessionMetadataSchema.safeParse(value);
	return result.success ? (result.data.projectId ?? undefined) : undefined;
}

/** Remembers which project the workspace last opened for the `/` redirect. */
export function useLastProjectHint() {
	const rememberProject = useCallback((projectId: string | null | undefined) => {
		if (!projectId) return;
		writeStoredValue(LAST_PROJECT_STORAGE_KEY, projectId);
	}, []);

	return { rememberProject };
}
