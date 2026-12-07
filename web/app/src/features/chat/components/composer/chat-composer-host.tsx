import { type RefObject, memo, useEffect, useState } from "react";
import { InputBar } from "@/features/chat/components/composer/input-bar";
import { useChatActions, useChatRuntime } from "@/features/chat/components/chat-context";

/**
 * Owns the composer draft state so that keystrokes re-render only the input
 * bar instead of the whole chat (including the MessageScroller subtree).
 * Suggestion clicks reach the draft via `draftSetterRef`. The composer always
 * mounts as floating chrome over the scroller (welcome and active session share
 * one host), and the draft is cleared on send.
 *
 * The input-bar configuration, send/stop callbacks come from the actions
 * slice and the status from the runtime slice, so a streaming reply (which
 * only changes the transcript slice) leaves this component idle.
 */
function ChatComposerHost({
	isEmpty,
	draftSetterRef,
}: {
	isEmpty: boolean;
	draftSetterRef: RefObject<((value: string) => void) | null>;
}) {
	const { inputBar, onSend, onStop } = useChatActions();
	const { status } = useChatRuntime();
	const [draft, setDraft] = useState("");
	useEffect(() => {
		draftSetterRef.current = setDraft;
	}, [draftSetterRef]);
	return (
		<InputBar
			{...inputBar}
			className={inputBar.className}
			placeholder={isEmpty ? "Ask Prime to build, investigate, or change something…" : inputBar.placeholder}
			controlled={{ value: draft, onChange: setDraft }}
			status={status}
			onSend={onSend}
			onStop={onStop}
		/>
	);
}

export const MemoChatComposerHost = memo(ChatComposerHost);
