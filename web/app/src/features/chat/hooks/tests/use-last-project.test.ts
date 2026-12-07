import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();

vi.mock("@/lib/safe-storage", () => ({
	readStoredValue: (key: string) => store.get(key) ?? null,
	writeStoredValue: (key: string, value: string) => {
		store.set(key, value);
	},
	removeStoredValue: (key: string) => {
		store.delete(key);
	},
}));

const { readLastProjectId, useLastProjectHint } = await import("@/features/chat/hooks/use-last-project");

const LAST_PROJECT_KEY = "fleet-prime:v1:last-project";
const LEGACY_SESSION_KEY = "fleet-prime:v1:chat-session";
const LEGACY_SESSIONS_KEY = "fleet-prime:v1:chat-sessions";

function legacySession(projectId: string | null): string {
	return JSON.stringify({ sessionId: "sess-1", projectId, openUI: false });
}

describe("readLastProjectId", () => {
	beforeEach(() => {
		store.clear();
	});

	it("reads the current key without touching storage", () => {
		store.set(LAST_PROJECT_KEY, "proj-current");
		store.set(LEGACY_SESSION_KEY, legacySession("proj-legacy"));

		expect(readLastProjectId()).toBe("proj-current");
		expect(store.get(LEGACY_SESSION_KEY)).toBe(legacySession("proj-legacy"));
	});

	it("returns undefined when nothing was stored", () => {
		expect(readLastProjectId()).toBeUndefined();
	});

	it("migrates the legacy single-session key and clears both legacy keys", () => {
		store.set(LEGACY_SESSION_KEY, legacySession("proj-legacy"));
		store.set(LEGACY_SESSIONS_KEY, JSON.stringify({ normal: null }));

		expect(readLastProjectId()).toBe("proj-legacy");
		expect(store.get(LAST_PROJECT_KEY)).toBe("proj-legacy");
		expect(store.has(LEGACY_SESSION_KEY)).toBe(false);
		expect(store.has(LEGACY_SESSIONS_KEY)).toBe(false);
	});

	it("falls back to the legacy scope map when the single-session key is unusable", () => {
		store.set(LEGACY_SESSION_KEY, "not json");
		store.set(LEGACY_SESSIONS_KEY, JSON.stringify({ normal: JSON.parse(legacySession("proj-scoped")) }));

		expect(readLastProjectId()).toBe("proj-scoped");
		expect(store.get(LAST_PROJECT_KEY)).toBe("proj-scoped");
	});

	it("clears legacy keys even when no project id can be recovered", () => {
		store.set(LEGACY_SESSION_KEY, legacySession("proj-null").replace('"proj-null"', "null"));

		expect(readLastProjectId()).toBeUndefined();
		expect(store.has(LAST_PROJECT_KEY)).toBe(false);
		expect(store.has(LEGACY_SESSION_KEY)).toBe(false);
	});

	it("ignores corrupt legacy payloads", () => {
		store.set(LEGACY_SESSION_KEY, "{");
		store.set(LEGACY_SESSIONS_KEY, "[]");

		expect(readLastProjectId()).toBeUndefined();
		expect(store.has(LEGACY_SESSION_KEY)).toBe(false);
	});
});

describe("useLastProjectHint", () => {
	beforeEach(() => {
		store.clear();
	});

	it("writes the project id so the next `/` visit reopens it", () => {
		const { result } = renderHook(() => useLastProjectHint());

		act(() => {
			result.current.rememberProject("proj-2");
		});

		expect(store.get(LAST_PROJECT_KEY)).toBe("proj-2");
	});

	it("ignores empty project ids", () => {
		const { result } = renderHook(() => useLastProjectHint());

		act(() => {
			result.current.rememberProject(undefined);
			result.current.rememberProject(null);
		});

		expect(store.has(LAST_PROJECT_KEY)).toBe(false);
	});

	it("keeps a stable callback identity across renders", () => {
		const { result, rerender } = renderHook(() => useLastProjectHint());
		const first = result.current.rememberProject;

		rerender();

		expect(result.current.rememberProject).toBe(first);
	});
});
