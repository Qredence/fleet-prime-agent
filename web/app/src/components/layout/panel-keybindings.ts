import type { RightPanelState } from "@prime-agent/web-protocol/fleet-contract";
import { useEffect } from "react";
import { readStoredValue } from "@/lib/safe-storage";

export type FleetPanelKeybindingAction =
	| "toggleResources"
	| "toggleWorkspace"
	| "toggleArtifacts"
	| "toggleSubagents"
	| "toggleCommandPalette"
	| "closePanel"
	| "focusPanel"
	| "focusChat";

export type FleetKeybinding = {
	code: string;
	ctrlOrMeta?: boolean;
	shift?: boolean;
	alt?: boolean;
};

const FLEET_PANEL_KEYBINDINGS_STORAGE_KEY = "fleet-prime:v1:panel-keybindings";

const DEFAULT_FLEET_PANEL_KEYBINDINGS: Record<FleetPanelKeybindingAction, FleetKeybinding> = {
	toggleResources: { code: "Digit1", ctrlOrMeta: true, shift: true },
	toggleWorkspace: { code: "Digit2", ctrlOrMeta: true, shift: true },
	toggleArtifacts: { code: "Digit3", ctrlOrMeta: true, shift: true },
	toggleSubagents: { code: "Digit4", ctrlOrMeta: true, shift: true },
	toggleCommandPalette: { code: "KeyK", ctrlOrMeta: true },
	closePanel: { code: "Escape" },
	focusPanel: { code: "KeyP", ctrlOrMeta: true, shift: true },
	focusChat: { code: "KeyC", ctrlOrMeta: true, shift: true },
};

export function readKeybindings(): Record<FleetPanelKeybindingAction, FleetKeybinding> {
	try {
		const value = readStoredValue(FLEET_PANEL_KEYBINDINGS_STORAGE_KEY);
		if (!value) return DEFAULT_FLEET_PANEL_KEYBINDINGS;
		const overrides = JSON.parse(value) as Partial<Record<FleetPanelKeybindingAction, FleetKeybinding>>;
		return { ...DEFAULT_FLEET_PANEL_KEYBINDINGS, ...overrides };
	} catch {
		return DEFAULT_FLEET_PANEL_KEYBINDINGS;
	}
}

/**
 * Determines whether a keyboard event matches a keybinding.
 *
 * @param event - The keyboard event to evaluate
 * @param binding - The keybinding to compare against
 * @returns `true` if the event matches the key code and modifier requirements, `false` otherwise
 */
function matches(event: KeyboardEvent, binding: FleetKeybinding): boolean {
	return (
		event.code === binding.code &&
		(event.ctrlKey || event.metaKey) === Boolean(binding.ctrlOrMeta) &&
		event.shiftKey === Boolean(binding.shift) &&
		event.altKey === Boolean(binding.alt)
	);
}

/**
 * Focuses the chat composer without scrolling the page.
 */
export function focusChatComposer(): void {
	const target = document.querySelector<HTMLElement>(
		"[data-fleet-chat-focus] textarea, [data-fleet-chat-focus] [contenteditable='true'], [data-fleet-chat-focus] input",
	);
	target?.focus({ preventScroll: true });
}

/**
 * Registers keyboard shortcuts for toggling, closing, and focusing panels and the chat composer.
 *
 * @param onCommandPaletteToggle - Optional callback invoked when the command palette shortcut is pressed
 * @param onClosePanel - Optional callback invoked when the close-panel shortcut is pressed while a panel is active
 */
export function usePanelKeybindings({
	enabled = true,
	onCommandPaletteToggle,
	onClosePanel,
	onFocusChat,
	onToggleChatTab,
	rightPanel,
	setRightPanel,
}: {
	enabled?: boolean;
	onCommandPaletteToggle?: () => void;
	onClosePanel?: () => void;
	onFocusChat: () => void;
	/** Artifacts and resources shortcuts toggle the chat column. Pressing again returns to Main agent. */
	onToggleChatTab: (target: "artifacts" | "resources") => void;
	rightPanel: RightPanelState;
	setRightPanel: (panel: RightPanelState) => void;
}): void {
	useEffect(() => {
		if (!enabled) return;
		const keybindings = readKeybindings();
		const handleKeyDown = (event: KeyboardEvent) => {
			const match = (action: FleetPanelKeybindingAction) => matches(event, keybindings[action]);
			let handled = true;
			if (match("toggleResources")) onToggleChatTab("resources");
			else if (match("toggleWorkspace")) setRightPanel(rightPanel === "workspace" ? null : "workspace");
			else if (match("toggleArtifacts")) onToggleChatTab("artifacts");
			else if (match("toggleSubagents")) setRightPanel(rightPanel === "subagents" ? null : "subagents");
			else if (onCommandPaletteToggle && match("toggleCommandPalette")) onCommandPaletteToggle();
			else if (rightPanel && match("closePanel")) {
				if (onClosePanel) onClosePanel();
				else {
					setRightPanel(null);
					focusChatComposer();
				}
			} else if (match("focusPanel")) {
				const sidePanel = rightPanel && document.querySelector<HTMLElement>("[data-fleet-panel-focus]");
				const target = sidePanel || document.querySelector<HTMLElement>("[data-fleet-column-panel-focus]");
				target?.focus({ preventScroll: true });
				handled = Boolean(target);
			} else if (match("focusChat")) onFocusChat();
			else handled = false;

			if (handled) {
				event.preventDefault();
				event.stopPropagation();
			}
		};

		document.addEventListener("keydown", handleKeyDown);
		return () => document.removeEventListener("keydown", handleKeyDown);
	}, [enabled, onClosePanel, onCommandPaletteToggle, onFocusChat, onToggleChatTab, rightPanel, setRightPanel]);
}
