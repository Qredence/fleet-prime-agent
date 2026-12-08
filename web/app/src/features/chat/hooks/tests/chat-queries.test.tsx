import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatClient } from "@/features/chat/lib/chat-client";
import {
	chatQueryKeys,
	useChatCommands,
	useChatModelCatalog,
	useChatModels,
	useChatResources,
	useChatSessions,
	useChatSettings,
	useRenameChatSession,
	useRenameProject,
	useUnregisterProject,
	useUpdateChatSettings,
	useWorkspaceTree,
} from "@/features/chat/hooks/chat-queries";

vi.mock("@/features/chat/lib/chat-client", () => ({
	chatClient: {
		getCommands: vi.fn(),
		getModels: vi.fn(),
		getResources: vi.fn(),
		getSettings: vi.fn(),
		listSessions: vi.fn(),
		renameProject: vi.fn(),
		renameSession: vi.fn(),
		unregisterProject: vi.fn(),
		updateSettings: vi.fn(),
		getWorkspaceTree: vi.fn(),
	},
}));

const listSessions = vi.mocked(chatClient.listSessions);
const renameProject = vi.mocked(chatClient.renameProject);
const unregisterProject = vi.mocked(chatClient.unregisterProject);
const renameSession = vi.mocked(chatClient.renameSession);
const updateSettings = vi.mocked(chatClient.updateSettings);
const getCommands = vi.mocked(chatClient.getCommands);
const getModels = vi.mocked(chatClient.getModels);
const getResources = vi.mocked(chatClient.getResources);
const getSettings = vi.mocked(chatClient.getSettings);
const getWorkspaceTree = vi.mocked(chatClient.getWorkspaceTree);

function createWrapper(queryClient: QueryClient) {
	return function QueryWrapper({ children }: { children: ReactNode }) {
		return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
	};
}

afterEach(() => {
	vi.clearAllMocks();
});

describe("project-scoped query gating", () => {
	it("does not request project data before project initialization", async () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

		renderHook(
			() => {
				useChatModels();
				useChatModelCatalog({ enabled: true });
				useChatResources();
				useChatCommands();
				useChatSettings();
				useWorkspaceTree(undefined, { enabled: true });
			},
			{ wrapper: createWrapper(queryClient) },
		);

		await act(async () => {
			await Promise.resolve();
		});

		expect(getModels).not.toHaveBeenCalled();
		expect(getResources).not.toHaveBeenCalled();
		expect(getCommands).not.toHaveBeenCalled();
		expect(getSettings).not.toHaveBeenCalled();
		expect(getWorkspaceTree).not.toHaveBeenCalled();
	});
});

describe("useUpdateChatSettings", () => {
	it("updates the project-scoped cache without overwriting the default cache", async () => {
		const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
		const defaultSettings = { marker: "default" };
		const projectSettings = { marker: "project" };
		queryClient.setQueryData(chatQueryKeys.settings(), defaultSettings);
		queryClient.setQueryData(chatQueryKeys.settings("project-1"), { marker: "old-project" });
		updateSettings.mockResolvedValue(projectSettings as never);

		const { result } = renderHook(() => useUpdateChatSettings(), {
			wrapper: createWrapper(queryClient),
		});

		await act(async () => {
			await result.current.mutateAsync({ request: { settings: {} }, projectId: "project-1" });
		});

		expect(queryClient.getQueryData(chatQueryKeys.settings("project-1"))).toEqual(projectSettings);
		expect(queryClient.getQueryData(chatQueryKeys.settings())).toEqual(defaultSettings);
	});
});

const savedSession = {
	createdAt: "2026-01-01T00:00:00.000Z",
	firstMessage: "Hello",
	messageCount: 1,
	projectId: "project-1",
	sessionId: "session-1",
	status: "idle" as const,
	title: "Old",
	updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("session list cache", () => {
	it("keeps the previous list visible while a background refetch is in flight", async () => {
		const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		queryClient.setQueryData(chatQueryKeys.sessions.list(), [savedSession]);
		let resolveList: (sessions: Array<typeof savedSession>) => void = () => undefined;
		listSessions.mockReturnValue(
			new Promise((resolve) => {
				resolveList = resolve;
			}),
		);

		const { result } = renderHook(
			() => {
				const sessions = useChatSessions();
				return {
					data: sessions.data,
					isFetching: sessions.isFetching,
					isLoading: sessions.isLoading,
					refetch: sessions.refetch,
				};
			},
			{ wrapper: createWrapper(queryClient) },
		);

		expect(result.current.data).toEqual([savedSession]);
		expect(result.current.isLoading).toBe(false);

		let refetch: Promise<unknown> = Promise.resolve();
		act(() => {
			refetch = result.current.refetch();
		});

		await waitFor(() => {
			expect(result.current.isFetching).toBe(true);
		});
		expect(result.current.data).toEqual([savedSession]);
		expect(result.current.isLoading).toBe(false);

		await act(async () => {
			resolveList([{ ...savedSession, title: "Server" }]);
			await refetch;
		});

		await waitFor(() => {
			expect(result.current.data?.[0]?.title).toBe("Server");
		});
		expect(result.current.isFetching).toBe(false);
	});

	it("rolls back an optimistic rename when the write fails", async () => {
		const queryClient = new QueryClient({
			defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
		});
		queryClient.setQueryData(chatQueryKeys.sessions.list(), [savedSession]);
		const seen: Array<string | undefined> = [];
		queryClient.getQueryCache().subscribe(() => {
			seen.push(queryClient.getQueryData<Array<typeof savedSession>>(chatQueryKeys.sessions.list())?.[0]?.title);
		});
		renameSession.mockRejectedValue(new Error("rename failed"));
		listSessions.mockResolvedValue([savedSession]);

		const { result } = renderHook(() => useRenameChatSession(), { wrapper: createWrapper(queryClient) });

		await act(async () => {
			await expect(result.current.mutateAsync({ sessionId: "session-1", title: "Renamed" })).rejects.toThrow(
				"rename failed",
			);
		});

		expect(seen).toContain("Renamed");
		expect(queryClient.getQueryData<Array<typeof savedSession>>(chatQueryKeys.sessions.list())?.[0]?.title).toBe(
			"Old",
		);
	});
});

const savedProjectList = {
	projects: [
		{
			createdAt: "2026-01-01T00:00:00.000Z",
			name: "Alpha",
			pathLabel: "/tmp/alpha",
			projectId: "project-1",
			sessionCount: 1,
			status: "active" as const,
			updatedAt: "2026-01-01T00:00:00.000Z",
		},
	],
	sessions: [],
};

describe("project list cache", () => {
	it("rolls back an optimistic project rename when the write fails", async () => {
		const queryClient = new QueryClient({
			defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
		});
		queryClient.setQueryData(chatQueryKeys.projects.list, savedProjectList);
		const seen: Array<string | undefined> = [];
		queryClient.getQueryCache().subscribe(() => {
			seen.push(queryClient.getQueryData<typeof savedProjectList>(chatQueryKeys.projects.list)?.projects[0]?.name);
		});
		renameProject.mockRejectedValue(new Error("rename failed"));

		const { result } = renderHook(() => useRenameProject(), { wrapper: createWrapper(queryClient) });

		await act(async () => {
			await expect(result.current.mutateAsync({ projectId: "project-1", name: "Beta" })).rejects.toThrow(
				"rename failed",
			);
		});

		expect(seen).toContain("Beta");
		expect(queryClient.getQueryData<typeof savedProjectList>(chatQueryKeys.projects.list)?.projects[0]?.name).toBe(
			"Alpha",
		);
	});

	it("drops the project's sessions from the session list and restores them when unregister fails", async () => {
		const queryClient = new QueryClient({
			defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
		});
		const otherSession = { ...savedSession, projectId: "project-2", sessionId: "session-2" };
		queryClient.setQueryData(chatQueryKeys.sessions.list(), [savedSession, otherSession]);
		queryClient.setQueryData(chatQueryKeys.projects.list, { ...savedProjectList, sessions: [savedSession] });
		const seen: number[] = [];
		queryClient.getQueryCache().subscribe(() => {
			const rows = queryClient.getQueryData<Array<typeof savedSession>>(chatQueryKeys.sessions.list());
			if (rows) seen.push(rows.length);
		});
		unregisterProject.mockRejectedValue(new Error("unregister failed"));

		const { result } = renderHook(() => useUnregisterProject(), { wrapper: createWrapper(queryClient) });

		await act(async () => {
			await expect(result.current.mutateAsync("project-1")).rejects.toThrow("unregister failed");
		});

		expect(seen).toContain(1);
		expect(queryClient.getQueryData<Array<typeof savedSession>>(chatQueryKeys.sessions.list())).toEqual([
			savedSession,
			otherSession,
		]);
		expect(queryClient.getQueryData<typeof savedProjectList>(chatQueryKeys.projects.list)?.sessions).toEqual([
			savedSession,
		]);
	});
});
