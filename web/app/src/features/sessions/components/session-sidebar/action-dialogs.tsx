import type { ProjectId, ProjectSummary } from "@prime-agent/web-protocol";
import type { ChatSessionInfo } from "@prime-agent/web-protocol/chat-protocol";
import { useState } from "react";
import { type SessionDialog, sessionLabel } from "@/features/sessions/lib/sidebar-types";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { isImeComposition } from "@/lib/keyboard/ime-enter";
import { Input } from "@/components/ui/input";

export type SidebarActionDialogsProps = {
	activeDialog: SessionDialog;
	onClose: () => void;
	onRenameSession: (sessionId: string, title: string) => void;
	onDeleteSession: (sessionId: string) => void;
	onRenameProject?: (projectId: ProjectId, name: string) => void | Promise<void>;
	onUnregisterProject?: (projectId: ProjectId) => void | Promise<void>;
};

function RenameSessionDialog({
	session,
	onClose,
	onRenameSession,
}: {
	session: ChatSessionInfo;
	onClose: () => void;
	onRenameSession: (sessionId: string, title: string) => void;
}) {
	const [renameTitle, setRenameTitle] = useState(() => sessionLabel(session));
	const submit = () => {
		if (!renameTitle.trim()) return;
		onRenameSession(session.sessionId, renameTitle.trim());
		onClose();
	};

	return (
		<AlertDialog open onOpenChange={(open) => !open && onClose()}>
			<AlertDialogContent>
				<AlertDialogTitle>Rename session</AlertDialogTitle>
				<AlertDialogDescription>Choose a local display title for this Fleet Prime session.</AlertDialogDescription>
				<Input
					value={renameTitle}
					onChange={(event) => setRenameTitle(event.target.value)}
					aria-label="Session title"
					onKeyDown={(event) => {
						if (event.key !== "Enter" || isImeComposition(event.nativeEvent)) return;
						event.preventDefault();
						submit();
					}}
					autoFocus
				/>
				<AlertDialogFooter>
					<AlertDialogCancel onClick={onClose}>Cancel</AlertDialogCancel>
					<AlertDialogAction disabled={!renameTitle.trim()} onClick={submit}>
						Rename
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

function RenameProjectDialog({
	project,
	onClose,
	onRenameProject,
}: {
	project: ProjectSummary;
	onClose: () => void;
	onRenameProject?: (projectId: ProjectId, name: string) => void | Promise<void>;
}) {
	const [renameProjectName, setRenameProjectName] = useState(project.name);
	const submit = () => {
		if (!renameProjectName.trim() || !onRenameProject) return;
		void onRenameProject(project.projectId, renameProjectName.trim());
		onClose();
	};

	return (
		<AlertDialog open onOpenChange={(open) => !open && onClose()}>
			<AlertDialogContent>
				<AlertDialogTitle>Rename project</AlertDialogTitle>
				<AlertDialogDescription>
					This changes the display name only. The registered directory stays the same.
				</AlertDialogDescription>
				<Input
					value={renameProjectName}
					onChange={(event) => setRenameProjectName(event.target.value)}
					aria-label="Project name"
					onKeyDown={(event) => {
						if (event.key !== "Enter" || isImeComposition(event.nativeEvent)) return;
						event.preventDefault();
						submit();
					}}
					autoFocus
				/>
				<AlertDialogFooter>
					<AlertDialogCancel onClick={onClose}>Cancel</AlertDialogCancel>
					<AlertDialogAction disabled={!renameProjectName.trim() || !onRenameProject} onClick={submit}>
						Rename
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

function DeleteSessionDialog({
	session,
	onClose,
	onDeleteSession,
}: {
	session: ChatSessionInfo;
	onClose: () => void;
	onDeleteSession: (sessionId: string) => void;
}) {
	return (
		<AlertDialog open onOpenChange={(open) => !open && onClose()}>
			<AlertDialogContent>
				<AlertDialogTitle>Delete session?</AlertDialogTitle>
				<AlertDialogDescription>
					This removes the Fleet Prime session and its managed session artifacts. This cannot be undone.
				</AlertDialogDescription>
				<AlertDialogFooter>
					<AlertDialogCancel onClick={onClose}>Cancel</AlertDialogCancel>
					<AlertDialogAction
						className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
						onClick={() => {
							onDeleteSession(session.sessionId);
							onClose();
						}}
					>
						Delete
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

function UnregisterProjectDialog({
	project,
	onClose,
	onUnregisterProject,
}: {
	project: ProjectSummary;
	onClose: () => void;
	onUnregisterProject?: (projectId: ProjectId) => void | Promise<void>;
}) {
	return (
		<AlertDialog open onOpenChange={(open) => !open && onClose()}>
			<AlertDialogContent>
				<AlertDialogTitle>Unregister project?</AlertDialogTitle>
				<AlertDialogDescription>
					The directory and its sessions remain intact. Existing sessions will move to Unassigned until the
					directory is registered again.
				</AlertDialogDescription>
				<AlertDialogFooter>
					<AlertDialogCancel onClick={onClose}>Cancel</AlertDialogCancel>
					<AlertDialogAction
						className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
						onClick={() => {
							void onUnregisterProject?.(project.projectId);
							onClose();
						}}
					>
						Unregister
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}

/** Renders the dialog selected by `activeDialog`, or nothing when it is null.
 * Project creation is handled separately by SessionSidebar, so its dialog
 * kind also renders nothing here. */
export function SessionSidebarActionDialogs({
	activeDialog,
	onClose,
	onRenameSession,
	onDeleteSession,
	onRenameProject,
	onUnregisterProject,
}: SidebarActionDialogsProps) {
	if (!activeDialog) return null;

	switch (activeDialog.kind) {
		case "rename-session":
			return (
				<RenameSessionDialog session={activeDialog.session} onClose={onClose} onRenameSession={onRenameSession} />
			);
		case "rename-project":
			return (
				<RenameProjectDialog project={activeDialog.project} onClose={onClose} onRenameProject={onRenameProject} />
			);
		case "delete-session":
			return (
				<DeleteSessionDialog session={activeDialog.session} onClose={onClose} onDeleteSession={onDeleteSession} />
			);
		case "unregister-project":
			return (
				<UnregisterProjectDialog
					project={activeDialog.project}
					onClose={onClose}
					onUnregisterProject={onUnregisterProject}
				/>
			);
		case "create-project":
			return null;
	}
}
