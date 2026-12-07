import { createContext, useContext, useEffect, useLayoutEffect, type ReactNode, type RefObject } from "react";
import type { FluidHoverActiveStore } from "@/hooks/use-fluid-hover";

export const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export type ComboboxItemData = string | { value: string; label: string };

export function itemValue(item: ComboboxItemData): string {
	return typeof item === "string" ? item : item.value;
}

export function itemLabel(item: ComboboxItemData): string {
	return typeof item === "string" ? item : item.label;
}

// The create row is one more item in the list the primitive filters and
// highlights, so Enter and the arrows reach it like any row. Its value can't
// collide with a consumer's; its label is the query it would create.
export const CREATE_VALUE = "\u0000create";

// The first row is highlighted the moment the list opens and follows the
// query as it filters, so Enter always has a target. AriaCombobox accepts
// "always" for this; ComboboxRoot's prop type still says boolean.
export const ALWAYS_HIGHLIGHT = "always" as unknown as boolean;

export function isCreateItem(item: ComboboxItemData): boolean {
	return itemValue(item) === CREATE_VALUE;
}

export function defaultCreateLabel(query: string): ReactNode {
	return `Create “${query}”`;
}

export type ComboboxValue<Multiple extends boolean> = Multiple extends true ? string[] : string;

export interface ComboboxContextValue {
	/** Selected values — one entry in single mode, any number in multiple. */
	values: string[];
	multiple: boolean;
	inputValue: string;
	open: boolean;
	actionsRef: RefObject<{ unmount: () => void; close: () => void } | null>;
	/** The field (input group or chips container) the popup anchors to. */
	anchorRef: RefObject<HTMLDivElement | null>;
	disabled: boolean;
	itemsByValue: Map<string, ComboboxItemData>;
	/** The create row's label for the current query; null while no row is
	 *  offered. */
	createRow: ReactNode | null;
	/** `hideSelected` has emptied the list with nothing typed: every item is
	 *  a chip already. */
	allSelected: boolean;
}

export const ComboboxContext = createContext<ComboboxContextValue | null>(null);

/** Highlighted row (the primitive's active index over the rendered rows)
 *  and whether a keyboard/auto highlight put it there — pointer highlights
 *  are left to fluid hover. Its own context so a per-pointer highlight
 *  re-renders the list, not the field and every row. */
export interface Highlight {
	index: number;
	keyboard: boolean;
	/** Put there by the list itself (autoHighlight), not by a key. */
	auto: boolean;
}

export const ComboboxHighlightContext = createContext<Highlight | null>(null);

export function useComboboxContext() {
	const ctx = useContext(ComboboxContext);
	if (!ctx) throw new Error("Combobox compound components must be inside <Combobox>");
	return ctx;
}

// Content context for fluid hover
export interface ComboboxContentContextValue {
	registerItem: (index: number, element: HTMLElement | null) => void;
	activeStore: FluidHoverActiveStore;
}

export const ComboboxContentContext = createContext<ComboboxContentContextValue | null>(null);

// Each rendered row learns its index from the list, so consumers never
// number rows by hand.
export const ComboboxItemIndexContext = createContext<number>(0);
