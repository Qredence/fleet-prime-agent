import type { ChatSessionInfo } from "@prime-agent/web-protocol/chat-protocol";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useChatSessionStore } from "@/features/chat/hooks/use-chat-session-store";
import { usePiChatBootstrap } from "@/features/chat/hooks/use-pi-chat";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { EMPTY_SESSION_PRESENTATION } from "@/features/chat/lib/chat-stream-state";

describe("usePiChatBootstrap", () => {
	it("does not hydrate after unmount while the initial session list is still pending", async () => {
		let resolveSessions!: (sessions: Array<ChatSessionInfo>) => void;
		const readSessions = vi.fn(
			() =>
				new Promise<Array<ChatSessionInfo>>((resolve) => {
					resolveSessions = resolve;
				}),
		);
		const initializedRef = { current: false };
		// Every effect dependency must keep its identity across renders: the
		// real store re-renders on dispatch, and an unstable dep would restart
		// the bootstrap effect forever.
		const client = {
			loadSession: vi.fn().mockResolvedValue({
				messages: [],
				planPresentations: [],
				presentation: EMPTY_SESSION_PRESENTATION,
				session: { sessionId: "session-a" },
			}),
		} as unknown as ChatClient;
		const initialSessionMetadataRef = { current: { sessionId: "session-a" } };
		const resumeRequestRef = { current: 0 };
		const recoverFromForbiddenSession = vi.fn();
		const { result, unmount } = renderHook(() => {
			const store = useChatSessionStore({});
			usePiChatBootstrap({
				client,
				dispatch: store.dispatch,
				initialSessionMetadataRef,
				initializedRef,
				recoverFromForbiddenSession,
				readSessions,
				resumeRequestRef,
			});
			return store;
		});

		unmount();
		expect(initializedRef.current).toBe(false);
		await act(async () => {
			resolveSessions([{ sessionId: "session-a" } as ChatSessionInfo]);
			await Promise.resolve();
		});

		expect(result.current.state.stream.sessionMetadata).toEqual({});
		expect(result.current.state.stream.messages).toEqual([]);
	});

	it("hydrates the routed session through the cached session reader", async () => {
		const readSessions = vi
			.fn()
			.mockResolvedValue([{ projectId: "project-a", sessionId: "session-a" } as ChatSessionInfo]);
		const loadSession = vi.fn().mockResolvedValue({
			messages: [],
			planPresentations: [],
			presentation: EMPTY_SESSION_PRESENTATION,
			session: { projectId: "project-a", sessionId: "session-a" },
		});
		const client = { loadSession } as unknown as ChatClient;
		const initialSessionMetadataRef = { current: { projectId: "project-a", sessionId: "session-a" } };
		const initializedRef = { current: false };
		const resumeRequestRef = { current: 0 };
		const recoverFromForbiddenSession = vi.fn();

		const { result } = renderHook(() => {
			const store = useChatSessionStore({});
			usePiChatBootstrap({
				client,
				dispatch: store.dispatch,
				initialSessionMetadataRef,
				initializedRef,
				recoverFromForbiddenSession,
				readSessions,
				resumeRequestRef,
			});
			return store;
		});

		await act(async () => {
			await Promise.resolve();
		});

		// The route loader already fetched the list; bootstrap reads the cache
		// instead of forcing a second network read.
		expect(readSessions).toHaveBeenCalledTimes(1);
		expect(loadSession).toHaveBeenCalledWith({ projectId: "project-a", sessionId: "session-a" });
		expect(result.current.state.stream.sessionMetadata).toEqual({ projectId: "project-a", sessionId: "session-a" });
	});
});
