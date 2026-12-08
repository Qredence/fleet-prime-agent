import type { ProjectId, ProjectListResponse } from "@prime-agent/web-protocol";
import type {
	ChatMcpDeleteRequest,
	ChatMcpListResponse,
	ChatMcpOAuthLoginRequest,
	ChatMcpOAuthLoginResponse,
	ChatMcpUpsertRequest,
	ChatProviderRemoveRequest,
	ChatProviderRemoveResponse,
	ChatProviderUpdateRequest,
	ChatProviderUpdateResponse,
	ChatSessionInfo,
	ChatSettingsUpdateRequest,
} from "@prime-agent/web-protocol/chat-protocol";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { chatClient, type ChatClient } from "@/features/chat/lib/chat-client";

export const chatQueryKeys = {
	models: (projectId?: ProjectId) => ["chat", "models", projectId ?? "default"] as const,
	modelCatalog: (projectId?: ProjectId) => ["chat", "models", "catalog", projectId ?? "default"] as const,
	providers: ["chat", "providers"] as const,
	mcp: ["chat", "mcp"] as const,
	resources: (projectId?: ProjectId) => ["chat", "resources", projectId ?? "default"] as const,
	commands: (projectId?: ProjectId) => ["chat", "commands", projectId ?? "default"] as const,
	settings: (projectId?: ProjectId) => ["chat", "settings", projectId ?? "default"] as const,
	workspace: (projectId?: ProjectId) => ["workspace", "tree", projectId ?? "default"] as const,
	projects: {
		list: ["projects"] as const,
	},
	sessions: {
		all: ["sessions"] as const,
		list: (projectId?: ProjectId) => ["sessions", "list", projectId ?? "all"] as const,
	},
	sessionTree: {
		all: ["session-tree"] as const,
		bySession: (sessionId: string) => ["session-tree", sessionId] as const,
	},
} as const;

const keys = chatQueryKeys;

export function useChatModels(projectId?: ProjectId) {
	return useQuery({
		queryKey: keys.models(projectId),
		queryFn: () => chatClient.getModels({ projectId }),
		enabled: Boolean(projectId),
	});
}

/** Loader variant of `useChatModels`; the project route guarantees a project id. */
export function modelsOptions(projectId: ProjectId) {
	return queryOptions({
		queryKey: keys.models(projectId),
		queryFn: () => chatClient.getModels({ projectId }),
		staleTime: 60_000,
	});
}

export function projectsListOptions() {
	return queryOptions({
		queryKey: keys.projects.list,
		queryFn: () => chatClient.listProjects(),
		staleTime: 5_000,
	});
}

export function useChatProjects() {
	return useQuery(projectsListOptions());
}

export function sessionsListOptions(projectId?: ProjectId, client: Pick<ChatClient, "listSessions"> = chatClient) {
	return queryOptions({
		queryKey: keys.sessions.list(projectId),
		queryFn: () => client.listSessions(projectId),
		staleTime: 60_000,
	});
}

export function useChatSessions(projectId?: ProjectId) {
	return useQuery(sessionsListOptions(projectId));
}

export function sessionTreeOptions(sessionId: string) {
	return queryOptions({
		queryKey: keys.sessionTree.bySession(sessionId),
		queryFn: () => chatClient.getSessionTree(sessionId),
	});
}

export function useChatModelCatalog(options?: { enabled?: boolean; projectId?: ProjectId }) {
	return useQuery({
		queryKey: keys.modelCatalog(options?.projectId),
		queryFn: () => chatClient.getModels({ scope: "all", projectId: options?.projectId }),
		enabled: Boolean(options?.projectId) && options?.enabled !== false,
	});
}

export function useDiscoverChatModels() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (providerId: string) => chatClient.discoverModels({ providerId }),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: ["chat", "models"] });
		},
	});
}

export function useChatResources(projectId?: ProjectId, sessionId?: string) {
	return useQuery({
		queryKey: [...keys.resources(projectId), sessionId],
		queryFn: () => chatClient.getResources(projectId, sessionId),
		enabled: Boolean(projectId),
	});
}

export function useChatCommands(projectId?: ProjectId, sessionId?: string) {
	return useQuery({
		queryKey: [...keys.commands(projectId), sessionId ?? ""],
		queryFn: () => chatClient.getCommands(projectId, sessionId),
		enabled: Boolean(projectId),
	});
}

export function useChatSettings(projectId?: ProjectId) {
	return useQuery({
		queryKey: keys.settings(projectId),
		queryFn: () => chatClient.getSettings(projectId),
		enabled: Boolean(projectId),
	});
}

/** Loader variant of `useChatSettings`; the project route guarantees a project id. */
export function settingsOptions(projectId: ProjectId) {
	return queryOptions({
		queryKey: keys.settings(projectId),
		queryFn: () => chatClient.getSettings(projectId),
		staleTime: 60_000,
	});
}

export function useUpdateChatSettings() {
	const queryClient = useQueryClient();

	return useMutation({
		mutationFn: (input: { request: ChatSettingsUpdateRequest; projectId?: ProjectId }) =>
			chatClient.updateSettings(input.request, input.projectId),
		onSuccess: (settings, input) => {
			queryClient.setQueryData(keys.settings(input.projectId), settings);
			void queryClient.invalidateQueries({ queryKey: ["chat", "models"] });
			void queryClient.invalidateQueries({ queryKey: ["chat", "resources"] });
			void queryClient.invalidateQueries({ queryKey: ["chat", "commands"] });
		},
	});
}

export function useWorkspaceTree(projectId?: ProjectId, options?: { enabled?: boolean }) {
	return useQuery({
		queryKey: keys.workspace(projectId),
		queryFn: () => chatClient.getWorkspaceTree(projectId),
		enabled: Boolean(projectId) && options?.enabled !== false,
	});
}

export function useChatMcpConnections(options?: { enabled?: boolean }) {
	return useQuery({
		queryKey: keys.mcp,
		queryFn: () => chatClient.getMcpConnections(),
		enabled: options?.enabled !== false,
	});
}

export function useUpdateMcpConnection() {
	const queryClient = useQueryClient();
	return useMutation<ChatMcpListResponse, Error, ChatMcpUpsertRequest>({
		mutationFn: (request) => chatClient.upsertMcpConnection(request),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: keys.mcp });
			void queryClient.invalidateQueries({ queryKey: ["chat", "resources"] });
		},
	});
}

export function useRemoveMcpConnection() {
	const queryClient = useQueryClient();
	return useMutation<ChatMcpListResponse, Error, ChatMcpDeleteRequest>({
		mutationFn: (request) => chatClient.removeMcpConnection(request),
		onSuccess: () => {
			void queryClient.invalidateQueries({ queryKey: keys.mcp });
			void queryClient.invalidateQueries({ queryKey: ["chat", "resources"] });
		},
	});
}

export function useMcpOAuth() {
	const queryClient = useQueryClient();
	return useMutation<ChatMcpOAuthLoginResponse, Error, ChatMcpOAuthLoginRequest>({
		mutationFn: (request) => chatClient.mcpOAuth(request),
		onSuccess: (data) => {
			if (data.status !== "success" || !data.connections) return;
			queryClient.setQueryData(keys.mcp, { connections: data.connections });
			void queryClient.invalidateQueries({ queryKey: ["chat", "resources"] });
		},
	});
}

export function useChatProviders(options?: { enabled?: boolean }) {
	return useQuery({
		queryKey: keys.providers,
		queryFn: () => chatClient.getProviders(),
		enabled: options?.enabled !== false,
	});
}

export function useUpdateChatProvider() {
	const queryClient = useQueryClient();

	return useMutation<ChatProviderUpdateResponse, Error, ChatProviderUpdateRequest>({
		mutationFn: (request) => chatClient.updateProvider(request),
		onSuccess: (data) => {
			queryClient.setQueryData(keys.providers, { providers: data.providers });
			void queryClient.invalidateQueries({ queryKey: ["chat", "models"] });
			void queryClient.invalidateQueries({ queryKey: ["chat", "settings"] });
		},
	});
}

export function useRemoveChatProvider() {
	const queryClient = useQueryClient();

	return useMutation<ChatProviderRemoveResponse, Error, ChatProviderRemoveRequest>({
		mutationFn: (request) => chatClient.removeProvider(request),
		onSuccess: (data) => {
			queryClient.setQueryData(keys.providers, { providers: data.providers });
			void queryClient.invalidateQueries({ queryKey: ["chat", "models"] });
			void queryClient.invalidateQueries({ queryKey: ["chat", "settings"] });
		},
	});
}

type SessionListSnapshot = Array<[readonly unknown[], Array<ChatSessionInfo> | undefined]>;

function restoreSessionLists(
	queryClient: ReturnType<typeof useQueryClient>,
	previous: SessionListSnapshot | undefined,
) {
	for (const [key, data] of previous ?? []) {
		queryClient.setQueryData(key, data);
	}
}

export function useRenameChatSession(client: Pick<ChatClient, "renameSession"> = chatClient) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: { sessionId: string; title: string }) => client.renameSession(input.sessionId, input.title),
		onMutate: async ({ sessionId, title }) => {
			await queryClient.cancelQueries({ queryKey: keys.sessions.all });
			const previous = queryClient.getQueriesData<Array<ChatSessionInfo>>({ queryKey: keys.sessions.all });
			queryClient.setQueriesData<Array<ChatSessionInfo>>({ queryKey: keys.sessions.all }, (current) =>
				current?.map((session) => (session.sessionId === sessionId ? { ...session, title } : session)),
			);
			return { previous };
		},
		onError: (_error, _input, context) => {
			restoreSessionLists(queryClient, context?.previous);
		},
		onSettled: () => queryClient.invalidateQueries({ queryKey: keys.sessions.all }),
	});
}

export function useDeleteChatSession(client: Pick<ChatClient, "deleteSession"> = chatClient) {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (sessionId: string) => client.deleteSession(sessionId),
		onMutate: async (sessionId) => {
			await queryClient.cancelQueries({ queryKey: keys.sessions.all });
			const previous = queryClient.getQueriesData<Array<ChatSessionInfo>>({ queryKey: keys.sessions.all });
			queryClient.setQueriesData<Array<ChatSessionInfo>>({ queryKey: keys.sessions.all }, (current) =>
				current?.filter((session) => session.sessionId !== sessionId),
			);
			return { previous };
		},
		onError: (_error, _sessionId, context) => {
			restoreSessionLists(queryClient, context?.previous);
		},
		onSettled: (_data, _error, sessionId) =>
			Promise.all([
				queryClient.invalidateQueries({ queryKey: keys.sessions.all }),
				queryClient.invalidateQueries({ queryKey: keys.projects.list }),
				queryClient.invalidateQueries({ queryKey: keys.sessionTree.bySession(sessionId) }),
			]),
	});
}

export function useCreateProject() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (request: { path?: string; directoryToken?: string; name?: string }) =>
			chatClient.createProject(request),
		onSuccess: (project) => {
			queryClient.setQueryData<ProjectListResponse>(keys.projects.list, (current) => {
				if (!current) return current;
				if (current.projects.some((item) => item.projectId === project.projectId)) {
					return {
						...current,
						projects: current.projects.map((item) => (item.projectId === project.projectId ? project : item)),
					};
				}
				return { ...current, projects: [...current.projects, project] };
			});
		},
		onSettled: () => queryClient.invalidateQueries({ queryKey: keys.projects.list }),
	});
}

export function useRenameProject() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (input: { projectId: ProjectId; name: string }) =>
			chatClient.renameProject(input.projectId, input.name),
		onMutate: async ({ projectId, name }) => {
			await queryClient.cancelQueries({ queryKey: keys.projects.list });
			const previous = queryClient.getQueryData<ProjectListResponse>(keys.projects.list);
			queryClient.setQueryData<ProjectListResponse>(keys.projects.list, (current) =>
				current
					? {
							...current,
							projects: current.projects.map((project) =>
								project.projectId === projectId ? { ...project, name } : project,
							),
						}
					: current,
			);
			return { previous };
		},
		onError: (_error, _input, context) => {
			if (context?.previous) queryClient.setQueryData(keys.projects.list, context.previous);
		},
		onSettled: () => queryClient.invalidateQueries({ queryKey: keys.projects.list }),
	});
}

export function useUnregisterProject() {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (projectId: ProjectId) => chatClient.unregisterProject(projectId),
		onMutate: async (projectId) => {
			await queryClient.cancelQueries({ queryKey: keys.projects.list });
			await queryClient.cancelQueries({ queryKey: keys.sessions.all });
			const previous = queryClient.getQueryData<ProjectListResponse>(keys.projects.list);
			const previousSessions = queryClient.getQueriesData<ChatSessionInfo[]>({ queryKey: keys.sessions.all });
			queryClient.setQueryData<ProjectListResponse>(keys.projects.list, (current) =>
				current
					? {
							...current,
							projects: current.projects.filter((project) => project.projectId !== projectId),
							sessions: current.sessions.filter((session) => session.projectId !== projectId),
						}
					: current,
			);
			queryClient.setQueriesData<ChatSessionInfo[]>({ queryKey: keys.sessions.all }, (current) =>
				current?.filter((session) => session.projectId !== projectId),
			);
			return { previous, previousSessions };
		},
		onError: (_error, _projectId, context) => {
			if (context?.previous) queryClient.setQueryData(keys.projects.list, context.previous);
			for (const [queryKey, data] of context?.previousSessions ?? []) {
				queryClient.setQueryData(queryKey, data);
			}
		},
		onSettled: () => {
			void queryClient.invalidateQueries({ queryKey: keys.projects.list });
			void queryClient.invalidateQueries({ queryKey: keys.sessions.all });
		},
	});
}
