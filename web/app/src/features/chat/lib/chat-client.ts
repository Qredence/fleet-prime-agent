import type {
	ProjectDirectoryBrowseResponse,
	ProjectId,
	ProjectListResponse,
	ProjectSummary,
} from "@prime-agent/web-protocol";
import type {
	ChatCommandsResponse,
	ChatMcpDeleteRequest,
	ChatMcpListResponse,
	ChatMcpOAuthLoginRequest,
	ChatMcpOAuthLoginResponse,
	ChatMcpUpsertRequest,
	ChatModelsDiscoverRequest,
	ChatModelsDiscoverResponse,
	ChatModelsResponse,
	ChatOpenUIArtifactUpsertRequest,
	ChatOpenUIArtifactUpsertResponse,
	ChatPlanPresentation,
	ChatPlanPresentationUpsertRequest,
	ChatProviderInfo,
	ChatProviderRemoveRequest,
	ChatProviderRemoveResponse,
	ChatProviderUpdateRequest,
	ChatProviderUpdateResponse,
	ChatQuestionAnswerRequest,
	ChatQuestionAnswerResponse,
	ChatQueueMutationRequest,
	ChatQueueMutationResponse,
	ChatRequest,
	ChatResourcesResponse,
	ChatSessionInfo,
	ChatSessionMetadata,
	ChatSessionResponse,
	ChatSettingsResponse,
	ChatSettingsUpdateRequest,
	ChatStreamEvent,
	SessionTreeNavigateRequest,
	SessionTreeSnapshot,
	SessionTreeSnapshotResponse,
	WorkspaceFileResponse,
	WorkspaceTreeResponse,
} from "@prime-agent/web-protocol/chat-protocol";
import {
	ChatCommandsResponseSchema,
	ChatMcpDeleteRequestSchema,
	ChatMcpListResponseSchema,
	ChatMcpOAuthLoginRequestSchema,
	ChatMcpOAuthLoginResponseSchema,
	ChatMcpUpsertRequestSchema,
	ChatModelsDiscoverRequestSchema,
	ChatModelsDiscoverResponseSchema,
	ChatModelsResponseSchema,
	ChatOpenUIArtifactUpsertRequestSchema,
	ChatOpenUIArtifactUpsertResponseSchema,
	ChatPlanPresentationSchema,
	ChatPlanPresentationUpsertRequestSchema,
	ChatProviderRemoveRequestSchema,
	ChatProvidersResponseSchema,
	ChatProviderUpdateRequestSchema,
	ChatProviderUpdateResponseSchema,
	ChatQuestionAnswerResponseSchema,
	ChatQueueMutationRequestSchema,
	ChatQueueMutationResponseSchema,
	ChatResourcesResponseSchema,
	ChatSessionResponseSchema,
	ChatSessionsResponseSchema,
	ChatSettingsResponseSchema,
	ChatSettingsUpdateRequestSchema,
	ProjectCreateRequestSchema,
	ProjectDirectoryBrowseResponseSchema,
	ProjectListResponseSchema,
	ProjectRenameRequestSchema,
	ProjectSummarySchema,
	SessionTreeNavigateRequestSchema,
	SessionTreeNavigateResponseSchema,
	SessionTreeSnapshotResponseSchema,
	WorkspaceFileResponseSchema,
	WorkspaceTreeResponseSchema,
} from "@prime-agent/web-protocol/chat-protocol.zod";
import type {
	ComposerCompletionRequest,
	ComposerCompletionResponse,
} from "@prime-agent/web-protocol/composer-completion";
import type {
	ComposerIntentRequest,
	ComposerIntentResponse,
	ComposerIntentSettings,
} from "@prime-agent/web-protocol/composer-intent";
import { type UploadedAttachment, UploadedAttachmentSchema } from "@prime-agent/web-protocol/fleet-contract";
import { z } from "zod/v4";
import {
	fetchJson,
	fetchResponse,
	fetchValidatedJson,
	metadataUrl,
	readChatStream,
} from "@/features/chat/lib/chat-fetch";
import { buildChatEventsUrl } from "@/features/chat/lib/chat-runtime-url";

const ProjectResponseSchema = z.object({ project: ProjectSummarySchema });

export type ChatClient = {
	abortSession: (metadata: ChatSessionMetadata & { childId?: string }) => Promise<void>;
	answerQuestion: (request: ChatQuestionAnswerRequest) => Promise<ChatQuestionAnswerResponse>;
	deleteQueuedMessage: (request: ChatQueueMutationRequest) => Promise<ChatQueueMutationResponse>;
	mutateQueuedMessage: (request: ChatQueueMutationRequest) => Promise<ChatQueueMutationResponse>;
	createSession: (projectId?: ProjectId, signal?: AbortSignal) => Promise<ChatSessionResponse>;
	listProjects: () => Promise<ProjectListResponse>;
	createProject: (request: { path?: string; directoryToken?: string; name?: string }) => Promise<ProjectSummary>;
	renameProject: (projectId: ProjectId, name: string) => Promise<ProjectSummary>;
	unregisterProject: (projectId: ProjectId) => Promise<ProjectSummary>;
	browseProjectDirectories: (options?: { path?: string; token?: string }) => Promise<ProjectDirectoryBrowseResponse>;
	getModels: (options?: { scope?: "enabled" | "all"; projectId?: ProjectId }) => Promise<ChatModelsResponse>;
	discoverModels: (request: ChatModelsDiscoverRequest) => Promise<ChatModelsDiscoverResponse>;
	getResources: (projectId?: ProjectId, sessionId?: string) => Promise<ChatResourcesResponse>;
	getCommands: (projectId?: ProjectId, sessionId?: string) => Promise<ChatCommandsResponse>;
	getSettings: (projectId?: ProjectId) => Promise<ChatSettingsResponse>;
	getWorkspaceTree: (projectId?: ProjectId) => Promise<WorkspaceTreeResponse>;
	getWorkspaceFile: (path: string, projectId?: ProjectId, signal?: AbortSignal) => Promise<WorkspaceFileResponse>;
	listSessions: (projectId?: ProjectId) => Promise<Array<ChatSessionInfo>>;
	renameSession: (sessionId: string, title: string) => Promise<void>;
	deleteSession: (sessionId: string) => Promise<void>;
	uploadAttachments: (sessionId: string, files: Array<File>) => Promise<Array<UploadedAttachment>>;
	getSessionTree: (sessionId: string) => Promise<SessionTreeSnapshot>;
	navigateSessionTree: (request: SessionTreeNavigateRequest) => Promise<SessionTreeSnapshot>;
	loadSession: (metadata: ChatSessionMetadata) => Promise<ChatSessionResponse>;
	loadSubagentSession: (parentSessionId: string, childId: string) => Promise<ChatSessionResponse>;
	openSessionEvents: (sessionId: string, resume?: { streamGeneration?: string; lastEventId?: number }) => string;
	openSubagentEvents: (
		parentSessionId: string,
		childId: string,
		resume?: { streamGeneration?: string; lastEventId?: number },
	) => string;
	getComposerIntentSettings: () => Promise<ComposerIntentSettings>;
	classifyComposerIntent: (request: ComposerIntentRequest, signal?: AbortSignal) => Promise<ComposerIntentResponse>;
	completeComposerDraft: (
		request: ComposerCompletionRequest,
		signal?: AbortSignal,
	) => Promise<ComposerCompletionResponse>;
	runChatCommand: (request: { sessionId: string; command: string; args?: string }) => Promise<Record<string, unknown>>;
	upsertPlanPresentation: (request: ChatPlanPresentationUpsertRequest) => Promise<ChatPlanPresentation>;
	upsertOpenUIArtifact: (request: ChatOpenUIArtifactUpsertRequest) => Promise<ChatOpenUIArtifactUpsertResponse>;
	resumeSession: (metadata: ChatSessionMetadata) => Promise<ChatSessionResponse>;
	updateSettings: (request: ChatSettingsUpdateRequest, projectId?: ProjectId) => Promise<ChatSettingsResponse>;
	streamMessage: (
		request: ChatRequest,
		onEvent: (event: ChatStreamEvent) => void,
		signal?: AbortSignal,
	) => Promise<void>;
	getMcpConnections: () => Promise<ChatMcpListResponse>;
	upsertMcpConnection: (request: ChatMcpUpsertRequest) => Promise<ChatMcpListResponse>;
	removeMcpConnection: (request: ChatMcpDeleteRequest) => Promise<ChatMcpListResponse>;
	mcpOAuth: (request: ChatMcpOAuthLoginRequest) => Promise<ChatMcpOAuthLoginResponse>;
	getProviders: () => Promise<{ providers: Array<ChatProviderInfo> }>;
	updateProvider: (request: ChatProviderUpdateRequest) => Promise<ChatProviderUpdateResponse>;
	removeProvider: (request: ChatProviderRemoveRequest) => Promise<ChatProviderRemoveResponse>;
};

export const chatClient: ChatClient = {
	async abortSession(metadata) {
		await fetchJson("/api/chat/abort", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(metadata),
		});
	},

	async answerQuestion(request) {
		return fetchValidatedJson("/api/chat/question", ChatQuestionAnswerResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(request),
		});
	},

	async mutateQueuedMessage(request) {
		const body = ChatQueueMutationRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/session", ChatQueueMutationResponseSchema, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},

	async deleteQueuedMessage(request) {
		return this.mutateQueuedMessage({ ...request, mutation: request.mutation ?? { type: "delete" } });
	},

	async createSession(projectId, signal) {
		return fetchValidatedJson("/api/chat/new", ChatSessionResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ openUI: true, ...(projectId ? { projectId } : {}) }),
			signal,
		});
	},

	async listProjects() {
		return fetchValidatedJson("/api/projects", ProjectListResponseSchema);
	},

	async createProject(request) {
		const body = ProjectCreateRequestSchema.parse(request);
		const response = await fetchValidatedJson("/api/projects", ProjectResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		return response.project;
	},

	async renameProject(projectId, name) {
		const body = ProjectRenameRequestSchema.parse({ name });
		const response = await fetchValidatedJson(
			`/api/projects?projectId=${encodeURIComponent(projectId)}`,
			ProjectResponseSchema,
			{
				method: "PATCH",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(body),
			},
		);
		return response.project;
	},

	async unregisterProject(projectId) {
		const response = await fetchValidatedJson(
			`/api/projects?projectId=${encodeURIComponent(projectId)}`,
			ProjectResponseSchema,
			{
				method: "DELETE",
			},
		);
		return response.project;
	},

	async browseProjectDirectories(options) {
		const params = new URLSearchParams();
		if (options?.path) params.set("path", options.path);
		if (options?.token) params.set("token", options.token);
		const query = params.toString();
		return fetchValidatedJson(
			`/api/projects/browse${query ? `?${query}` : ""}`,
			ProjectDirectoryBrowseResponseSchema,
		);
	},

	async getModels(options) {
		const params = new URLSearchParams();
		if (options?.scope === "all") params.set("scope", "all");
		if (options?.projectId) params.set("projectId", options.projectId);
		const query = params.toString();
		return fetchValidatedJson(`/api/chat/models${query ? `?${query}` : ""}`, ChatModelsResponseSchema);
	},

	async discoverModels(request) {
		return fetchValidatedJson("/api/chat/models/discover", ChatModelsDiscoverResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(ChatModelsDiscoverRequestSchema.parse(request)),
		});
	},

	async getResources(projectId, sessionId) {
		const params = new URLSearchParams();
		if (projectId) params.set("projectId", projectId);
		if (sessionId) params.set("sessionId", sessionId);
		const query = params.size ? `?${params}` : "";
		return fetchValidatedJson(`/api/chat/resources${query}`, ChatResourcesResponseSchema);
	},

	async getCommands(projectId, sessionId) {
		const params = new URLSearchParams();
		if (projectId) params.set("projectId", projectId);
		if (sessionId) params.set("sessionId", sessionId);
		const query = params.size ? `?${params}` : "";
		return fetchValidatedJson(`/api/chat/commands${query}`, ChatCommandsResponseSchema);
	},

	async getSettings(projectId) {
		const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
		return fetchValidatedJson(`/api/chat/settings${query}`, ChatSettingsResponseSchema);
	},

	async getWorkspaceTree(projectId) {
		const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
		return fetchValidatedJson(`/api/workspace/tree${query}`, WorkspaceTreeResponseSchema);
	},

	async getWorkspaceFile(path, projectId, signal) {
		const params = new URLSearchParams({ path });
		if (projectId) params.set("projectId", projectId);
		return fetchValidatedJson(
			`/api/workspace/file?${params}`,
			WorkspaceFileResponseSchema,
			signal ? { signal } : undefined,
		);
	},

	async listSessions(projectId) {
		const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
		const result = await fetchValidatedJson(`/api/chat/sessions${query}`, ChatSessionsResponseSchema);
		return result.sessions;
	},

	async renameSession(sessionId, title) {
		await fetchJson("/api/chat/sessions", {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ sessionId, title }),
		});
	},

	async deleteSession(sessionId) {
		await fetchJson("/api/chat/sessions", {
			method: "DELETE",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ sessionId }),
		});
	},

	async uploadAttachments(sessionId, files) {
		const form = new FormData();
		form.set("sessionId", sessionId);
		for (const file of files) form.append("files", file);
		const response = await fetchResponse("/api/chat/session", {
			method: "POST",
			body: form,
		});
		return z.object({ attachments: z.array(UploadedAttachmentSchema) }).parse(await response.json()).attachments;
	},

	async getSessionTree(sessionId) {
		const params = new URLSearchParams({ sessionId });
		return fetchValidatedJson(`/api/chat/session-tree?${params}`, SessionTreeSnapshotResponseSchema).then(
			(response: SessionTreeSnapshotResponse) => response.snapshot,
		);
	},

	async navigateSessionTree(request) {
		const body = SessionTreeNavigateRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/session-tree", SessionTreeNavigateResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}).then((response) => response.snapshot);
	},

	async loadSession(metadata) {
		return fetchValidatedJson(
			`/api/chat/session?${metadataUrl({ ...metadata, openUI: true })}`,
			ChatSessionResponseSchema,
		);
	},

	async loadSubagentSession(parentSessionId, childId) {
		const params = new URLSearchParams({ parentSessionId, childId });
		return fetchValidatedJson(`/api/chat/session?${params}`, ChatSessionResponseSchema);
	},

	openSessionEvents(sessionId, resume) {
		return buildChatEventsUrl({
			sessionId,
			streamGeneration: resume?.streamGeneration,
			lastEventId: resume?.lastEventId,
		});
	},

	openSubagentEvents(parentSessionId, childId, resume) {
		return buildChatEventsUrl({
			parentSessionId,
			childId,
			streamGeneration: resume?.streamGeneration,
			lastEventId: resume?.lastEventId,
		});
	},

	async getComposerIntentSettings() {
		return fetchJson<ComposerIntentSettings>("/api/chat/intent");
	},

	async classifyComposerIntent(request, signal) {
		return fetchJson<ComposerIntentResponse>("/api/chat/intent", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(request),
			...(signal ? { signal } : {}),
		});
	},

	async completeComposerDraft(request, signal) {
		return fetchJson<ComposerCompletionResponse>("/api/chat/completion", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(request),
			...(signal ? { signal } : {}),
		});
	},

	async runChatCommand({ sessionId, command, args = "" }) {
		return fetchJson<Record<string, unknown>>("/api/chat/command", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ sessionId, command, args }),
		});
	},

	async upsertPlanPresentation(request) {
		const body = ChatPlanPresentationUpsertRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/session", z.object({ presentation: ChatPlanPresentationSchema }), {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		}).then((result) => result.presentation);
	},

	async upsertOpenUIArtifact(request) {
		const body = ChatOpenUIArtifactUpsertRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/artifacts", ChatOpenUIArtifactUpsertResponseSchema, {
			method: "PUT",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},
	async resumeSession(metadata) {
		return fetchValidatedJson("/api/chat/resume", ChatSessionResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ ...metadata, openUI: true }),
		});
	},

	async updateSettings(request, projectId) {
		const body = ChatSettingsUpdateRequestSchema.parse(request);
		const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
		return fetchValidatedJson(`/api/chat/settings${query}`, ChatSettingsResponseSchema, {
			method: "PATCH",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},

	async streamMessage(request, onEvent, signal) {
		const response = await fetchResponse("/api/chat", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(request),
			signal,
		});

		await readChatStream(response, onEvent);
	},

	async getMcpConnections() {
		return fetchValidatedJson("/api/chat/mcp", ChatMcpListResponseSchema);
	},

	async upsertMcpConnection(request: ChatMcpUpsertRequest) {
		const body = ChatMcpUpsertRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/mcp", ChatMcpListResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},

	async removeMcpConnection(request: ChatMcpDeleteRequest) {
		const body = ChatMcpDeleteRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/mcp", ChatMcpListResponseSchema, {
			method: "DELETE",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},

	async mcpOAuth(request: ChatMcpOAuthLoginRequest) {
		const body = ChatMcpOAuthLoginRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/mcp/oauth", ChatMcpOAuthLoginResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},

	async getProviders() {
		return fetchValidatedJson("/api/chat/providers", ChatProvidersResponseSchema);
	},

	async updateProvider(request) {
		const body = ChatProviderUpdateRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/providers", ChatProviderUpdateResponseSchema, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},

	async removeProvider(request) {
		const body = ChatProviderRemoveRequestSchema.parse(request);
		return fetchValidatedJson("/api/chat/providers", ChatProviderUpdateResponseSchema, {
			method: "DELETE",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
	},
};
