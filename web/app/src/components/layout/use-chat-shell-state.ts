import type { ChatModelsResponse, ChatThinkingLevel } from "@prime-agent/web-protocol/chat-protocol";
import type { OpenPanelAction } from "@prime-agent/web-protocol/fleet-contract";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	availableThinkingLevels,
	clampThinkingLevel,
	toModelOption,
	toModelSelection,
} from "@/features/chat/lib/chat-helpers";
import { startHorizontalResize } from "@/lib/horizontal-resize";
import type { RightPanel, ThemePreference } from "@/lib/layout/canvas-utils";
import {
	applyThemePreference,
	clampResourceCanvasWidth,
	readStoredResourceCanvasWidth,
	readStoredThemePreference,
	storeResourceCanvasWidth,
	storeThemePreference,
} from "@/lib/layout/canvas-utils";
import { readStoredValue, writeStoredValue } from "@/lib/safe-storage";

const MODEL_SELECTION_KEY = "fleet:chat:model-selection";

export type ArtifactOpenTarget = "artifacts" | "repl" | "dashboards";

type ChatShellOptions = {
	/** Panel from the URL; the shell mirrors it rather than owning it. */
	rightPanel: RightPanel;
	onRightPanelChange: (panel: RightPanel) => void;
};

/**
 * Manages chat-shell state, including model selection, navigation, themes, and resource-canvas sizing.
 *
 * @param modelsData - Available models and their server-provided selection and default thinking level
 * @param options - URL-owned panel state and its setter
 * @returns Chat-shell state, resolved model information, navigation actions, panel controls, and event handlers
 */
export function useChatShellState(modelsData: ChatModelsResponse | undefined, options: ChatShellOptions) {
	const { rightPanel, onRightPanelChange } = options;

	// The URL setter arrives as a prop rebuilt on every render. Events read it
	// through a ref so panel controls keep a stable identity for the callbacks
	// and effects that observe them.
	const onRightPanelChangeRef = useRef(onRightPanelChange);
	useEffect(() => {
		onRightPanelChangeRef.current = onRightPanelChange;
	}, [onRightPanelChange]);

	const models = useMemo(() => modelsData?.models.map(toModelOption) ?? [], [modelsData]);
	const [storedModelKey, setStoredModelKey] = useState<string | undefined>(
		() => readStoredValue(MODEL_SELECTION_KEY, "session") ?? undefined,
	);
	const [thinkingLevelOverride, setThinkingLevelOverride] = useState<ChatThinkingLevel | undefined>();
	const lastRightPanelRef = useRef<Exclude<RightPanel, null>>("workspace");
	const [storedArtifacts, setStoredArtifacts] = useState<Partial<Record<ArtifactOpenTarget, string>>>({});
	const [storedWorkspacePath, setStoredWorkspacePath] = useState<string | null>(null);
	const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
	const [themePreference, setThemePreference] = useState<ThemePreference>(() => readStoredThemePreference());
	const [storedCanvasWidth, setStoredCanvasWidth] = useState(() => readStoredResourceCanvasWidth());

	// The URL owns the panel, so panel-scoped selections and the canvas width are
	// derived from it instead of being reset by an effect: a closed panel or one
	// the user navigated away from simply stops exposing them.
	const selectedArtifacts: Partial<Record<ArtifactOpenTarget, string>> = {};
	if (storedArtifacts.artifacts) selectedArtifacts.artifacts = storedArtifacts.artifacts;
	if (rightPanel === "repl" && storedArtifacts.repl) selectedArtifacts.repl = storedArtifacts.repl;
	if (rightPanel === "dashboards" && storedArtifacts.dashboards)
		selectedArtifacts.dashboards = storedArtifacts.dashboards;
	// The workspace panel owns the selected file. It stays remembered while the
	// panel is closed so reopening restores the same preview.
	const selectedWorkspacePath = rightPanel === "workspace" ? storedWorkspacePath : null;
	const resourceCanvasWidth = rightPanel ? clampResourceCanvasWidth(storedCanvasWidth) : storedCanvasWidth;

	const modelKey = useMemo(() => {
		if (!modelsData || models.length === 0) return undefined;
		const preferredKey = modelsData.selectedModelKey ?? models[0].id;
		if (!storedModelKey) return preferredKey;
		const selected = models.find((model) => model.id === storedModelKey);
		if (!selected || selected.available === false) return preferredKey;
		return storedModelKey;
	}, [models, modelsData, storedModelKey]);

	useEffect(() => {
		if (modelKey) writeStoredValue(MODEL_SELECTION_KEY, modelKey, "session");
	}, [modelKey]);

	const setModelKey = useCallback((key: string | undefined) => {
		setStoredModelKey(key);
		if (key) writeStoredValue(MODEL_SELECTION_KEY, key, "session");
	}, []);

	useEffect(() => {
		applyThemePreference(themePreference);

		if (themePreference !== "system") return;
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const handleChange = () => applyThemePreference("system");
		media.addEventListener("change", handleChange);
		return () => media.removeEventListener("change", handleChange);
	}, [themePreference]);

	useEffect(() => {
		if (!rightPanel) return;

		const handleViewportResize = () => {
			setStoredCanvasWidth((currentWidth) => {
				const nextWidth = clampResourceCanvasWidth(currentWidth);
				storeResourceCanvasWidth(nextWidth);
				return nextWidth;
			});
		};

		window.addEventListener("resize", handleViewportResize);
		return () => {
			window.removeEventListener("resize", handleViewportResize);
		};
	}, [rightPanel]);

	const handleThemePreferenceChange = useCallback((preference: ThemePreference) => {
		setThemePreference(preference);
		storeThemePreference(preference);
		applyThemePreference(preference);
	}, []);

	const handleResourceCanvasWidthChange = useCallback((nextWidth: number) => {
		const clamped = clampResourceCanvasWidth(nextWidth);
		setStoredCanvasWidth(clamped);
		storeResourceCanvasWidth(clamped);
	}, []);

	const handleResourceCanvasResizeStart = useCallback(
		(event: ReactPointerEvent<HTMLButtonElement>) => {
			const startWidth = resourceCanvasWidth;

			startHorizontalResize({
				event,
				startWidth,
				getNextWidth: (clientX, startX, width) => clampResourceCanvasWidth(width - (clientX - startX)),
				onWidthChange: (nextWidth) => {
					setStoredCanvasWidth(nextWidth);
					storeResourceCanvasWidth(nextWidth);
				},
			});
		},
		[resourceCanvasWidth],
	);

	const setRightPanel = useCallback((panel: RightPanel) => {
		onRightPanelChangeRef.current(panel);
	}, []);

	// Remember the last open panel so the launcher can reopen it after the URL
	// drops `panel` (including through Back/Forward).
	useEffect(() => {
		if (rightPanel) lastRightPanelRef.current = rightPanel;
	}, [rightPanel]);

	const reopenRightPanel = useCallback(() => {
		setRightPanel(lastRightPanelRef.current);
	}, [setRightPanel]);

	const openArtifact = useCallback(
		(artifactId: string, target: ArtifactOpenTarget = "artifacts") => {
			setStoredArtifacts((current) => ({ ...current, [target]: artifactId }));
			// Artifacts opens in the chat column. The workspace hook selects that tab.
			if (target === "artifacts") return;
			setRightPanel(target);
		},
		[setRightPanel],
	);

	const openPanelAction = useCallback(
		(action: OpenPanelAction) => {
			const panel = action.panel === "artifacts" && action.relativePath ? "workspace" : action.panel;
			const isLocationPanel = panel === "workspace" || panel === "artifacts";
			setRightPanel(panel);
			setStoredWorkspacePath(isLocationPanel ? (action.relativePath ?? null) : null);
			if (action.focus) {
				window.requestAnimationFrame(() => {
					document.querySelector<HTMLElement>("[data-fleet-panel-focus]")?.focus({ preventScroll: true });
				});
			}
		},
		[setRightPanel],
	);
	const setSelectedWorkspacePath = (path: string | null) => {
		setStoredWorkspacePath(path);
	};

	const selectedModel = models.find((model) => model.id === modelKey);
	const resolvedThinkingLevel = clampThinkingLevel(
		thinkingLevelOverride ?? modelsData?.defaultThinkingLevel,
		availableThinkingLevels(selectedModel),
	);
	const setThinkingLevel = useCallback(
		(level: ChatThinkingLevel) => {
			const selected = models.find((model) => model.id === modelKey);
			setThinkingLevelOverride(clampThinkingLevel(level, availableThinkingLevels(selected)));
		},
		[modelKey, models],
	);
	const modelSelection = useMemo(
		() => toModelSelection(selectedModel, resolvedThinkingLevel),
		[resolvedThinkingLevel, selectedModel],
	);

	return {
		commandPaletteOpen,
		handleResourceCanvasResizeStart,
		handleResourceCanvasWidthChange,
		handleThemePreferenceChange,
		modelKey,
		modelSelection,
		models,
		openPanelAction,
		reopenRightPanel,
		resourceCanvasWidth,
		rightPanel,
		selectedArtifacts,
		selectedWorkspacePath,
		setCommandPaletteOpen,
		setModelKey,
		setRightPanel,
		openArtifact,
		setSelectedWorkspacePath,
		setThinkingLevel,
		themePreference,
		thinkingLevel: resolvedThinkingLevel,
	};
}
