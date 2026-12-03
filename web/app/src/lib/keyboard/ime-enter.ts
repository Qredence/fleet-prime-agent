/** `KeyboardEvent.keyCode` while an IME is processing a key (`VK_PROCESSKEY`). */
const IME_PROCESS_KEY_CODE = 229;

/**
 * True when a keydown belongs to an IME composition.
 *
 * Safari can deliver the confirming Enter after `compositionend`, so
 * `isComposing` is already false while `keyCode` is still 229. Callers that
 * act on Enter must treat that keydown as composition, not as a submit.
 * `keyCode` 229 is only meaningful for Enter: some mobile keyboards report
 * 229 for ordinary character entry.
 */
export function isImeComposition(event: { isComposing: boolean; keyCode: number }): boolean {
	return event.isComposing || event.keyCode === IME_PROCESS_KEY_CODE;
}
