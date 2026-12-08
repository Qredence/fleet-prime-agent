import type { ProjectId } from "@prime-agent/web-protocol";
import type { ChatSessionInfo, ChatSessionMetadata } from "@prime-agent/web-protocol/chat-protocol";
import type { UploadedAttachment, WorkspaceAttachment } from "@prime-agent/web-protocol/fleet-contract";
import { type Dispatch, type SetStateAction, useCallback, useRef } from "react";
import { useCreateProject, useRenameProject, useUnregisterProject } from "@/features/chat/hooks/chat-queries";
import type { WorkspaceRouteApi } from "@/features/chat/hooks/use-workspace-route";
import { chatClient } from "@/features/chat/lib/chat-client";
import { notifyChatError } from "@/features/chat/lib/chat-error-notify";
import {
	shouldClearPendingAttachments,
	shouldClearPendingAttachmentsForNewSession,
} from "@/features/chat/lib/pending-attachment-lifecycle";
import { workspacePathFromSuggestion } from "@/features/chat/lib/workspace-suggestions";

type UseChatWorkspaceActionsArgs = {
	activeProjectId: ProjectId | undefined;
	deleteSession: (sessionId: string) => Promise<boolean>;
	getSessionMetadata: () => ChatSessionMetadata;
	navigate: Pick<WorkspaceRouteApi, "openHome" | "openProject" | "openSession">;
	resumeSession: (metadata: ChatSessionMetadata, options?: { preserveRunning?: boolean }) => Promise<boolean>;
	sessions: Array<ChatSessionInfo>;
	setSelectedWorkspacePath: (path: string | null) => void;
	setUploadedAttachments: Dispatch<SetStateAction<Array<UploadedAttachment>>>;
	setWorkspaceAttachments: Dispatch<SetStateAction<Array<WorkspaceAttachment>>>;
	startNewSession: (options?: { projectId?: ProjectId; preserveRunning?: boolean }) => Promise<void>;
};

export function useChatWorkspaceActions({
	activeProjectId,
	deleteSession,
	getSessionMetadata,
	navigate,
	resumeSession,
	sessions,
	setSelectedWorkspacePath,
	setUploadedAttachments,
	setWorkspaceAttachments,
	startNewSession,
}: UseChatWorkspaceActionsArgs) {
	const createProjectMutation = useCreateProject();
	const renameProjectMutation = useRenameProject();
	const unregisterProjectMutation = useUnregisterProject();
	const clearPendingAttachments = useCallback(() => {
		setUploadedAttachments([]);
		setWorkspaceAttachments([]);
	}, [setUploadedAttachments, setWorkspaceAttachments]);

	// In-flight session-creation memo mirroring sessionCreatePromiseRef in
	// use-pi-chat-stream.ts. startNewSession is fire-and-forget from several
	// call sites (header/sidebar new-session buttons, attachment upload), so two
	// concurrent invocations would otherwise create two sessions. Concurrent
	// callers reuse the in-flight creation and share its result.
	const workspaceSessionCreatePromiseRef = useRef<{
		key: string;
		promise: Promise<ChatSessionMetadata>;
	} | null>(null);

	const startNewSessionForWorkspace = useCallback(
		async (options?: { projectId?: ProjectId; preserveRunning?: boolean }): Promise<ChatSessionMetadata> => {
			const key = `${options?.projectId ?? ""}::${options?.preserveRunning ?? ""}`;
			const inFlight = workspaceSessionCreatePromiseRef.current;
			if (inFlight && inFlight.key === key) return inFlight.promise;
			const promise: Promise<ChatSessionMetadata> = (async () => {
				const currentMetadata = getSessionMetadata();
				const targetProjectId = options?.projectId ?? activeProjectId;
				const currentWorkspaceMetadata = {
					...currentMetadata,
					projectId: currentMetadata.projectId ?? activeProjectId,
				};
				const shouldClear = shouldClearPendingAttachmentsForNewSession(currentWorkspaceMetadata, targetProjectId);
				await startNewSession(options);
				if (shouldClear) clearPendingAttachments();
				const created = getSessionMetadata();
				const destinationProjectId = created.projectId ?? targetProjectId;
				if (created.sessionId && destinationProjectId) {
					// A new chat starts on the main column, not whatever panel or
					// chat tab the previous conversation had open.
					navigate.openSession(destinationProjectId, created.sessionId, { resetSearch: true });
				}
				return created;
			})().finally(() => {
				if (workspaceSessionCreatePromiseRef.current?.promise === promise) {
					workspaceSessionCreatePromiseRef.current = null;
				}
			});
			workspaceSessionCreatePromiseRef.current = { key, promise };
			return promise;
		},
		[activeProjectId, clearPendingAttachments, getSessionMetadata, navigate, startNewSession],
	);

	const resumeSessionForWorkspaceWithResult = useCallback(
		async (metadata: ChatSessionMetadata, options?: { preserveRunning?: boolean }) => {
			const targetMetadata =
				metadata.projectId === undefined && activeProjectId
					? { ...metadata, projectId: activeProjectId }
					: metadata;
			const currentMetadata = getSessionMetadata();
			const shouldClear = shouldClearPendingAttachments(currentMetadata, targetMetadata);
			const resumed = await resumeSession(targetMetadata, options);
			if (resumed && shouldClear) clearPendingAttachments();
			return resumed;
		},
		[activeProjectId, clearPendingAttachments, getSessionMetadata, resumeSession],
	);

	const resumeSessionForWorkspace = useCallback(
		async (metadata: ChatSessionMetadata, options?: { preserveRunning?: boolean }) => {
			await resumeSessionForWorkspaceWithResult(metadata, options);
		},
		[resumeSessionForWorkspaceWithResult],
	);

	const projectSelectionRef = useRef(0);
	const selectProject = useCallback(
		async (projectId: ProjectId) => {
			const selection = ++projectSelectionRef.current;
			const targetSession = sessions
				.filter((session) => session.projectId === projectId)
				.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
			const currentMetadata = getSessionMetadata();
			const shouldClear = shouldClearPendingAttachments(currentMetadata, {
				sessionId: targetSession?.sessionId,
				projectId,
			});
			if (shouldClear) clearPendingAttachments();
			setSelectedWorkspacePath(null);
			// The project route selects (or creates) the session, so a failed
			// selection surfaces in the workspace instead of here.
			if (selection === projectSelectionRef.current) navigate.openProject(projectId);
			return true;
		},
		[clearPendingAttachments, getSessionMetadata, navigate, sessions, setSelectedWorkspacePath],
	);

	const startNewSessionInProject = useCallback(
		async (targetProjectId: ProjectId) => {
			setSelectedWorkspacePath(null);
			await startNewSessionForWorkspace({ projectId: targetProjectId });
		},
		[setSelectedWorkspacePath, startNewSessionForWorkspace],
	);

	const deleteSessionForWorkspace = useCallback(
		async (targetSessionId: string) => {
			const activeMetadata = getSessionMetadata();
			const deletingActiveSession = activeMetadata.sessionId === targetSessionId;
			const deleted = await deleteSession(targetSessionId);
			if (!deleted || !deletingActiveSession) return;
			clearPendingAttachments();
			const destinationProjectId = activeMetadata.projectId ?? activeProjectId;
			if (destinationProjectId) navigate.openProject(destinationProjectId, { replace: true });
			else navigate.openHome({ replace: true });
		},
		[activeProjectId, clearPendingAttachments, deleteSession, getSessionMetadata, navigate],
	);

	const createProject = useCallback(
		async (request: { path?: string; directoryToken?: string; name?: string }) => {
			const project = await createProjectMutation.mutateAsync(request);
			navigate.openProject(project.projectId);
		},
		[createProjectMutation, navigate],
	);

	const renameProject = useCallback(
		async (projectId: ProjectId, name: string) => {
			await renameProjectMutation.mutateAsync({ projectId, name });
		},
		[renameProjectMutation],
	);

	const unregisterProject = useCallback(
		async (projectId: ProjectId) => {
			await unregisterProjectMutation.mutateAsync(projectId);
			if (activeProjectId === projectId) {
				clearPendingAttachments();
				setSelectedWorkspacePath(null);
				navigate.openHome({ replace: true });
			}
		},
		[activeProjectId, clearPendingAttachments, navigate, setSelectedWorkspacePath, unregisterProjectMutation],
	);

	const browseProjectDirectories = useCallback(
		(input: { path?: string; token?: string }) => chatClient.browseProjectDirectories(input),
		[],
	);

	const handleAttach = useCallback(() => {
		const input = document.createElement("input");
		input.type = "file";
		input.multiple = true;
		input.accept = "image/*,text/*,application/json,application/pdf";
		input.onchange = () => {
			void (async () => {
				const files = Array.from(input.files ?? []);
				if (files.length === 0) return;
				const existingSessionId = getSessionMetadata().sessionId;
				const nextSessionId = existingSessionId ?? (await startNewSessionForWorkspace()).sessionId;
				if (!nextSessionId) throw new Error("Unable to create a session for attachments");
				const uploaded = await chatClient.uploadAttachments(nextSessionId, files);
				setUploadedAttachments((current) => [...current, ...uploaded]);
			})().catch((attachmentError) => {
				notifyChatError(attachmentError);
			});
		};
		input.click();
	}, [getSessionMetadata, setUploadedAttachments, startNewSessionForWorkspace]);

	const removeUploadedAttachment = useCallback(
		(attachmentId: string) => {
			setUploadedAttachments((current) => current.filter((attachment) => attachment.attachmentId !== attachmentId));
		},
		[setUploadedAttachments],
	);

	const clearUploadedAttachments = useCallback(() => setUploadedAttachments([]), [setUploadedAttachments]);
	const clearWorkspaceAttachments = useCallback(() => setWorkspaceAttachments([]), [setWorkspaceAttachments]);

	const restoreAttachments = useCallback(
		(uploaded: Array<UploadedAttachment>, workspace: Array<WorkspaceAttachment>) => {
			if (uploaded.length > 0) {
				setUploadedAttachments((current) => [...uploaded, ...current]);
			}
			if (workspace.length > 0) {
				setWorkspaceAttachments((current) => [...workspace, ...current]);
			}
		},
		[setUploadedAttachments, setWorkspaceAttachments],
	);

	const addWorkspaceAttachment = useCallback(
		(item: Parameters<typeof workspacePathFromSuggestion>[0]) => {
			const relativePath = workspacePathFromSuggestion(item);
			if (!relativePath) return;
			setWorkspaceAttachments((current) => {
				if (current.some((attachment) => attachment.relativePath === relativePath)) return current;
				return [
					...current,
					{
						kind: "workspace",
						relativePath,
						name: relativePath.split("/").pop() || relativePath,
					},
				];
			});
		},
		[setWorkspaceAttachments],
	);

	const removeWorkspaceAttachment = useCallback(
		(relativePath: string) => {
			setWorkspaceAttachments((current) => current.filter((attachment) => attachment.relativePath !== relativePath));
		},
		[setWorkspaceAttachments],
	);

	return {
		addWorkspaceAttachment,
		browseProjectDirectories,
		clearPendingAttachments,
		clearUploadedAttachments,
		clearWorkspaceAttachments,
		createProject,
		deleteSessionForWorkspace,
		handleAttach,
		removeUploadedAttachment,
		removeWorkspaceAttachment,
		renameProject,
		restoreAttachments,
		resumeSessionForWorkspace,
		resumeSessionForWorkspaceWithResult,
		selectProject,
		startNewSessionForWorkspace,
		startNewSessionInProject,
		unregisterProject,
	};
}
