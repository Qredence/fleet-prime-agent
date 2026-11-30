import { Command as CommandIcon, File, Folder } from "lucide-react";
import { memo, useCallback, useId, useMemo, useState } from "react";
import type { InputBarProps } from "@/components/chat/composer/input-bar";
import type { SuggestionItem } from "@/lib/chat/types";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, type PopoverOpenChangeDetails } from "@/components/ui/popover";
import { useSize } from "@/lib/fluid/size-context";
import { cn } from "@/lib/utils";

/**
 * Matching for the composer's two trigger tokens, plus the option ids the
 * trigger list needs.
 *
 * Plain functions rather than hooks: the caller already memoises the `items`
 * array, and these are pure filters over it. They work on `SuggestionItem`
 * directly, so the composer no longer converts its suggestions into a second
 * shape only to convert the matches back.
 */

/** Stable DOM id for a trigger option, so `aria-activedescendant` can name it. */
function composerOptionId(listId: string, itemId: string): string {
	return `${listId}-${itemId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

/** The command token an item offers: `/name arg` becomes `name`. */
function suggestionCommandName(item: SuggestionItem): string {
	return (item.value ?? item.id).trim().replace(/^\/+/, "").split(/\s+/, 1)[0] ?? item.id;
}

/** The argument hint an item advertises, from metadata or an inline `/name hint` value. */
function suggestionArgumentHint(item: SuggestionItem): string | undefined {
	const fromMetadata = item.metadata?.argumentHint?.trim();
	if (fromMetadata) return fromMetadata;
	const value = item.value?.trim() ?? "";
	return value.match(/^\/\S+\s+(.+)$/)?.[1];
}

/** A slash token at the end of the draft: `/name` at the start, or after whitespace. */
function trailingSlashMatch(value: string): RegExpMatchArray | null {
	return /(?:^|\s)\/([^\s/]*)$/.exec(value);
}

/** Commands whose name starts with the trailing slash query, or none when not typing one. */
function matchSlashCommands(value: string, items: readonly SuggestionItem[]): SuggestionItem[] {
	const match = trailingSlashMatch(value);
	if (!match) return [];
	const query = (match[1] ?? "").toLowerCase();
	return items.filter((item) => suggestionCommandName(item).toLowerCase().startsWith(query));
}

/** Items matching a trailing @mention, or none when the caret is not in one. */
function matchWorkspaceMentions(value: string, items: readonly SuggestionItem[]): SuggestionItem[] {
	const match = /(?:^|\s)@([^\s@]*)$/.exec(value);
	if (!match) return [];
	const query = (match[1] ?? "").toLowerCase();
	return items.filter((item) =>
		[item.label, item.id, item.value, item.description].filter(Boolean).join(" ").toLowerCase().includes(query),
	);
}

/**
 * Replaces the trigger token that produced a match with the item's insert text.
 *
 * @param value - The live draft.
 * @param match - The trigger match to drop, from the caller's own regex.
 */
function removeTriggerToken(value: string, match: RegExpMatchArray | null): string {
	if (!match || match.index === undefined) return value;
	const leadingWhitespace = match[0].length - match[0].trimStart().length;
	return value.slice(0, match.index + leadingWhitespace);
}

/** Replaces the trailing trigger token, keeping the draft in front of it. */
function replaceTriggerToken(value: string, match: RegExpMatchArray | null, replacement: string): string {
	if (!match || match.index === undefined) return replacement;
	const leadingWhitespace = match[0].length - match[0].trimStart().length;
	return `${value.slice(0, match.index + leadingWhitespace)}${replacement}`;
}

/**
 * A completed slash command that is still a trailing `/token` gets one space.
 * The menu matches only a token at the end of the draft, so the space closes
 * it, and deleting the space opens it again. Argument hints already include
 * their own trailing space. `parseSlashInput` trims before submit.
 */
function closeCompletedSlashToken(next: string): string {
	if (next.endsWith(" ") || trailingSlashMatch(next) === null) return next;
	return `${next} `;
}

const GROUP_LABELS: Record<string, string> = {
	builtin: "Built-in",
	extension: "Extensions",
	prompt: "Prompts",
	skill: "Skills",
};

function suggestionItems(config: InputBarProps["slashCommands"]): Array<SuggestionItem> {
	if (!config) return [];
	return Array.isArray(config) ? config : config.items;
}

/** Groups the filtered commands by their category, in catalog order. */
function buildCommandGroups(commands: Array<SuggestionItem>): Array<ComposerTriggerGroup> {
	const groups = new Map<string, Array<SuggestionItem>>();
	for (const item of commands) {
		const category = item.category ?? "builtin";
		const group = groups.get(category) ?? [];
		group.push(item);
		groups.set(category, group);
	}
	return [...groups.entries()].map(([id, group]) => ({
		id,
		label: GROUP_LABELS[id] ?? id,
		items: group.map((item) => ({
			...item,
			description: [item.description, suggestionArgumentHint(item)].filter(Boolean).join(" · "),
		})),
	}));
}

/**
 * Owns the `/` and `@` trigger menus.
 *
 * One menu at a time: the latest token in the draft decides which. `@` wins over
 * `/` because a mention can only be trailing, while a pinned slash menu can stay
 * open behind typed text.
 */
export function useComposerTriggers({
	value,
	setValue,
	slashCommands,
	workspaceSuggestions,
	onSlashCommandSelect,
	onWorkspaceReferenceSelect,
	disabled,
	streaming,
	onOpen,
}: {
	value: string;
	setValue: (next: string) => void;
	slashCommands: InputBarProps["slashCommands"];
	workspaceSuggestions: InputBarProps["workspaceSuggestions"];
	onSlashCommandSelect: InputBarProps["onSlashCommandSelect"];
	onWorkspaceReferenceSelect: InputBarProps["onWorkspaceReferenceSelect"];
	disabled: boolean | undefined;
	streaming: boolean;
	onOpen?: (trigger: ComposerTriggerKind) => void;
}) {
	const listId = useId();
	const blocked = streaming || disabled;
	const [slashMenuPinned, setSlashMenuPinned] = useState(false);
	const commands = suggestionItems(slashCommands);
	const workspaceItems = suggestionItems(workspaceSuggestions);

	const slashMatch = trailingSlashMatch(value);
	const workspaceMentionMatch = value.match(/(?:^|\s)@([^\s@]*)$/);
	const slashMenuActive = slashMenuPinned && !blocked;
	const workspaceQuery = workspaceMentionMatch?.[1]?.toLowerCase();

	const filteredCommands = useMemo(() => {
		// The plus menu lists every command until the user is typing a slash token.
		// A leading `/review src/a.ts` is already past the token, so it filters to
		// nothing. A trailing `please run /skill:re` filters even though the draft
		// does not start with `/`.
		if (slashMenuActive && !value.startsWith("/") && trailingSlashMatch(value) === null) return commands;
		return matchSlashCommands(value, commands);
	}, [commands, slashMenuActive, value]);
	const slashQuery = slashMatch?.[1]?.toLowerCase() ?? (slashMenuActive ? "" : undefined);
	// An unpinned menu opens only when a command matches the trailing token, so
	// `/usr/bin/foo` and `std::fmt` stay ordinary text. A completed insertion
	// ends with a space, so it no longer matches.
	const kind: ComposerTriggerKind | undefined =
		workspaceQuery !== undefined
			? "mention"
			: slashMenuActive || (slashMatch !== null && filteredCommands.length > 0)
				? "slash"
				: undefined;
	const filteredWorkspaceItems = useMemo(() => matchWorkspaceMentions(value, workspaceItems), [value, workspaceItems]);

	const commandGroups = useMemo(
		() => (kind === "slash" ? buildCommandGroups(filteredCommands) : []),
		[filteredCommands, kind],
	);

	const items = useMemo(
		() => (kind === "slash" ? commandGroups.flatMap((group) => group.items) : filteredWorkspaceItems),
		[commandGroups, filteredWorkspaceItems, kind],
	);

	// Selection resets whenever the menu's identity changes (kind, query, or
	// result count), so a stale index can never point past the new list. Stored
	// as a keyed value rather than adjusted in an effect.
	const query = kind === "slash" ? slashQuery : workspaceQuery;
	const menuEpoch = `${kind}\0${query}\0${items.length}`;
	const [selection, setSelection] = useState({ epoch: menuEpoch, index: 0 });
	const activeIndex = selection.epoch === menuEpoch ? Math.min(selection.index, Math.max(0, items.length - 1)) : 0;
	const setActiveIndex = useCallback((index: number) => setSelection({ epoch: menuEpoch, index }), [menuEpoch]);

	const close = useCallback(() => {
		if (slashMenuPinned) {
			setSlashMenuPinned(false);
			return;
		}
		const match = kind === "mention" ? workspaceMentionMatch : slashMatch;
		if (match) setValue(removeTriggerToken(value, match));
	}, [kind, setValue, slashMatch, slashMenuPinned, value, workspaceMentionMatch]);

	const selectItem = useCallback(
		(item: SuggestionItem) => {
			if (item.disabled) return;
			setSlashMenuPinned(false);
			if (kind === "mention") {
				onWorkspaceReferenceSelect?.(item);
				setValue(removeTriggerToken(value, workspaceMentionMatch));
				return;
			}
			const replacement = item.value ?? item.label;
			const consumed = onSlashCommandSelect?.(item) === true;
			if (!slashMatch) {
				setValue(consumed ? "" : closeCompletedSlashToken(replacement));
				return;
			}
			const tokenIsDraft = (slashMatch.index ?? 0) === 0 && slashMatch[0] === value;
			if (consumed && tokenIsDraft) {
				setValue("");
				return;
			}
			const next = consumed
				? removeTriggerToken(value, slashMatch)
				: closeCompletedSlashToken(replaceTriggerToken(value, slashMatch, replacement));
			setValue(next);
		},
		[kind, onSlashCommandSelect, onWorkspaceReferenceSelect, setValue, slashMatch, value, workspaceMentionMatch],
	);

	const openSlashMenu = useCallback(() => {
		if (blocked) return;
		setSlashMenuPinned(true);
		setSelection({ epoch: menuEpoch, index: 0 });
		onOpen?.("slash");
	}, [blocked, menuEpoch, onOpen]);

	const activeItem = items[activeIndex];
	return {
		listId,
		activeDescendant: activeItem ? composerOptionId(listId, activeItem.id) : undefined,
		kind,
		query,
		open: Boolean(kind && !blocked),
		items,
		commandGroups,
		activeIndex,
		setActiveIndex,
		openSlashMenu,
		close,
		selectItem,
	};
}

export type ComposerTriggerKind = "slash" | "mention";

export type ComposerTriggerGroup = {
	id: string;
	label: string;
	items: readonly SuggestionItem[];
};

export type ComposerTriggerPopoverProps = {
	open: boolean;
	kind: ComposerTriggerKind;
	/** Closes the menu from outside it: Escape, outside press, or focus loss. */
	onOpenChange: (open: boolean) => void;
	/** The textarea the list is positioned against and driven from. */
	anchor: HTMLElement | null;
	query?: string;
	items: readonly SuggestionItem[];
	groups?: readonly ComposerTriggerGroup[];
	activeIndex?: number;
	onActiveIndexChange?: (index: number) => void;
	onSelect: (item: SuggestionItem) => void;
	listId: string;
};

function defaultIcon(kind: ComposerTriggerKind, item: SuggestionItem) {
	if (item.icon) return item.icon;
	if (kind === "mention") {
		return item.metadata?.kind === "folder" ? (
			<Folder aria-hidden="true" className="size-4" />
		) : (
			<File aria-hidden="true" className="size-4" />
		);
	}
	return <CommandIcon aria-hidden="true" className="size-4" />;
}

/**
 * The `/` and `@` suggestion list.
 *
 * Positioning, outside-press dismissal, Escape, and focus containment are the
 * popover's; the textarea keeps focus and drives the highlight through
 * `aria-activedescendant`, so this is a listbox the keyboard walks rather than
 * a focus trap. `initialFocus`/`finalFocus` are off for exactly that reason.
 */
export const ComposerTriggerPopover = memo(function ComposerTriggerPopover({
	open,
	kind,
	onOpenChange,
	anchor,
	items,
	groups,
	activeIndex = 0,
	onActiveIndexChange,
	onSelect,
	listId,
}: ComposerTriggerPopoverProps) {
	const { type } = useSize();
	const title = kind === "slash" ? "Commands" : "Workspace references";
	// Each group's position in the flattened list, so a grouped render and the
	// keyboard walk agree on what index an item has.
	const groupOffsets = useMemo(() => {
		const offsets = new Map<string, number>();
		let offset = 0;
		for (const group of groups ?? []) {
			offsets.set(group.id, offset);
			offset += group.items.length;
		}
		return offsets;
	}, [groups]);

	/**
	 * The textarea is not a popover trigger (it must keep focus and own the
	 * highlight), so Base UI sees a press on it as an outside press. Cancel those:
	 * clicking the prompt while the menu is open keeps the menu open.
	 */
	const handleOpenChange = (nextOpen: boolean, details: PopoverOpenChangeDetails) => {
		if (!nextOpen && details.reason === "outside-press") {
			const target = details.event.target;
			if (target instanceof Node && anchor?.contains(target)) {
				details.cancel();
				return;
			}
		}
		onOpenChange(nextOpen);
	};

	const renderItem = (item: SuggestionItem, index: number) => {
		const selected = index === activeIndex;
		return (
			<Button
				key={item.id}
				id={composerOptionId(listId, item.id)}
				type="button"
				variant="ghost"
				size="compact"
				role="option"
				tabIndex={-1}
				aria-selected={selected}
				disabled={item.disabled}
				data-active={selected ? "true" : undefined}
				onMouseDown={(event) => event.preventDefault()}
				onMouseEnter={() => onActiveIndexChange?.(index)}
				onClick={() => {
					if (!item.disabled) onSelect(item);
				}}
				className={cn(
					"flex w-full cursor-pointer items-center justify-start gap-2 rounded-lg px-2 py-1 text-start font-normal transition-colors",
					type.body,
					selected ? "bg-accent text-accent-foreground" : "hover:bg-foreground/[0.04]",
					item.disabled && "pointer-events-none opacity-50",
				)}
			>
				<span className="shrink-0 text-muted-foreground">{defaultIcon(kind, item)}</span>
				<span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
					<span className="shrink-0 font-medium">{item.label}</span>
					{item.description ? (
						<span className="min-w-0 truncate text-muted-foreground">{item.description}</span>
					) : null}
				</span>
			</Button>
		);
	};

	return (
		<Popover open={open} onOpenChange={handleOpenChange}>
			<PopoverContent
				anchor={anchor}
				side="top"
				align="start"
				sideOffset={8}
				initialFocus={false}
				finalFocus={false}
				id={listId}
				role="listbox"
				aria-label={title}
				data-slot="composer-trigger-popover"
				data-kind={kind}
				className="max-h-[min(42dvh,360px)] w-(--anchor-width) min-w-[16rem] gap-0 overflow-hidden p-0"
			>
				<div className="max-h-[min(42dvh,360px)] overflow-y-auto overscroll-contain p-1.5">
					{items.length === 0 ? (
						<div className="px-3 py-6 text-center text-sm text-muted-foreground">No matching items</div>
					) : null}
					{(groups && groups.length > 0 ? groups : undefined)?.map((group) => (
						<div key={group.id} role="group" aria-label={group.label}>
							<div className="px-3 pb-1 pt-2 text-xs text-muted-foreground">{group.label}</div>
							{group.items.map((item, index) => renderItem(item, (groupOffsets.get(group.id) ?? 0) + index))}
						</div>
					))}
					{groups && groups.length > 0 ? null : items.map((item, index) => renderItem(item, index))}
				</div>
			</PopoverContent>
		</Popover>
	);
});
