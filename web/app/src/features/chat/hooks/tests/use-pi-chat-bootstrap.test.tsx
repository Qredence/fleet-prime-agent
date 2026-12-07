import type { ChatSessionInfo } from "@prime-agent/web-protocol/chat-protocol";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { EMPTY_SESSION_PRESENTATION } from "@/features/chat/lib/chat-stream-state";
import { usePiChatBootstrap } from "@/features/chat/hooks/use-pi-chat";

describe("usePiChatBootstrap", () => {
	it("does not hydrate after unmount while the initial session list is still pending", async () => {
		let resolveSessions!: (sessions: Array<ChatSessionInfo>) => void;
		const readSessions = vi.fn(
			() =>
				new Promise<Array<ChatSessionInfo>>((resolve) => {
					resolveSessions = resolve;
				}),
		);
		const setSessionMetadataSynced = vi.fn();
		const setMessagesSynced = vi.fn();
		const setPresentationSynced = vi.fn();
		const initializedRef = { current: false };
		const { unmount } = renderHook(() =>
			usePiChatBootstrap({
				client: {
					loadSession: vi.fn().mockResolvedValue({
						messages: [],
						planPresentations: [],
						presentation: EMPTY_SESSION_PRESENTATION,
						session: { sessionId: "session-a" },
					}),
				} as unknown as ChatClient,
				initialSessionMetadataRef: { current: { sessionId: "session-a" } },
				initializedRef,
				resumeRequestRef: { current: 0 },
				recoverFromForbiddenSession: vi.fn(),
				readSessions,
				setActivityLabelSynced: vi.fn(),
				setError: vi.fn(),
				setMessagesSynced,
				setPlanLabelSynced: vi.fn(),
				setPresentationSynced,
				setQueueSynced: vi.fn(),
				setSessionMetadataSynced,
				setStatus: vi.fn(),
			}),
		);

		setSessionMetadataSynced.mockClear();
		setMessagesSynced.mockClear();
		setPresentationSynced.mockClear();
		unmount();
		expect(initializedRef.current).toBe(false);
		await act(async () => {
			resolveSessions([{ sessionId: "session-a" } as ChatSessionInfo]);
			await Promise.resolve();
		});

		expect(setSessionMetadataSynced).not.toHaveBeenCalled();
		expect(setMessagesSynced).not.toHaveBeenCalled();
		expect(setPresentationSynced).not.toHaveBeenCalled();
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
		const setSessionMetadataSynced = vi.fn();
		const setMessagesSynced = vi.fn();

		renderHook(() =>
			usePiChatBootstrap({
				client: { loadSession } as unknown as ChatClient,
				initialSessionMetadataRef: { current: { projectId: "project-a", sessionId: "session-a" } },
				initializedRef: { current: false },
				resumeRequestRef: { current: 0 },
				recoverFromForbiddenSession: vi.fn(),
				readSessions,
				setActivityLabelSynced: vi.fn(),
				setError: vi.fn(),
				setMessagesSynced,
				setPlanLabelSynced: vi.fn(),
				setPresentationSynced: vi.fn(),
				setQueueSynced: vi.fn(),
				setSessionMetadataSynced,
				setStatus: vi.fn(),
			}),
		);

		await act(async () => {
			await Promise.resolve();
		});

		// The route loader already fetched the list; bootstrap reads the cache
		// instead of forcing a second network read.
		expect(readSessions).toHaveBeenCalledTimes(1);
		expect(loadSession).toHaveBeenCalledWith({ projectId: "project-a", sessionId: "session-a" });
		expect(setSessionMetadataSynced).toHaveBeenCalledWith({ projectId: "project-a", sessionId: "session-a" });
		expect(setMessagesSynced).toHaveBeenCalledWith([]);
	});
});
