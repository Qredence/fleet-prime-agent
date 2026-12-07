import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getChatErrorPresentation } from "@/features/chat/lib/chat-error-notify";

/**
 * Renders the chat's fatal error state below the transcript.
 *
 * @param props.error - The error surfaced by the chat session store
 * @returns A destructive alert with the sanitized error presentation
 */
export function ChatErrorAlert({ error }: { error: Error }) {
	const errorPresentation = getChatErrorPresentation(error);
	return (
		<Alert variant="destructive">
			<AlertCircle />
			<AlertTitle>{errorPresentation.title}</AlertTitle>
			<AlertDescription>{errorPresentation.message}</AlertDescription>
		</Alert>
	);
}
