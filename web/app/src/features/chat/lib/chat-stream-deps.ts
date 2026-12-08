/**
 * Injected id/time sources for stream application. Reducers call
 * `applyChatStreamEvent` inside `useReducer`, where React StrictMode
 * double-invokes them in development; deterministic doubles also rely on the
 * injection for hereditary test values. Defaults read the ambient sources.
 */
export type ChatStreamEventDeps = {
	createId: () => string;
	now: () => number;
};

export const DEFAULT_STREAM_DEPS: ChatStreamEventDeps = {
	createId: () => crypto.randomUUID(),
	now: () => Date.now(),
};
