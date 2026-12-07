import {
	forwardRef,
	useContext,
	useEffect,
	useRef,
	useState,
	useMemo,
	type HTMLAttributes,
	type ReactNode,
} from "react";
import { m, AnimatePresence } from "motion/react";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { useIcons } from "@/lib/fluid/icon-context";
import { cn } from "@/lib/utils";
import { spring, exitFallbackMs } from "@/lib/fluid/springs";
import { useFluidHover, type ItemRect } from "@/hooks/use-fluid-hover";
import { useMergeSplitBlocks, useSelectionRuns, SelectionBackgrounds } from "@/hooks/use-merge-split";
import { usePopupShape } from "@/lib/fluid/shape-context";
import { SizeProvider, useSize, type SizeVariant } from "@/lib/fluid/size-context";
import { Elevated } from "@/lib/fluid/elevated";
import {
	PopupShield,
	popupMotionClass,
	popupScrollAreaClass,
	popupViewportClass,
	isDisabledRow,
} from "@/lib/fluid/popup";
import { ScrollArea } from "@/components/ui/scroll-area";
import { FluidHoverHighlight } from "@/components/ui/fluid-hover-highlight";
import { ComboboxInput } from "@/components/ui/combobox-field";
import { ComboboxItem } from "@/components/ui/combobox-item";
import {
	ALWAYS_HIGHLIGHT,
	ComboboxContentContext,
	ComboboxContext,
	ComboboxHighlightContext,
	ComboboxItemIndexContext,
	CREATE_VALUE,
	defaultCreateLabel,
	itemLabel,
	itemValue,
	isCreateItem,
	useComboboxContext,
	useIsoLayoutEffect,
	type ComboboxItemData,
	type ComboboxValue,
	type Highlight,
} from "@/components/ui/combobox-context";

// ---------------------------------------------------------------------------
// Combobox
//
// A text field that filters a list as you type. Built on Base UI's Combobox
// primitive, which owns the filtering, the combobox/listbox ARIA wiring
// (aria-activedescendant — the input keeps focus while arrows move a
// highlight through the rows), positioning, dismissal, and the hidden form
// input. This layer keeps the fluid-hover overlays, the spring open/
// close animation (every close calls preventUnmountOnClose, and the content
// releases the unmount through actionsRef once the exit spring ends), and
// the animated checkmark — the same visuals as Select.
//
// Items are data: pass `items` to the root and render rows from the
// ComboboxList function child. String items are their own value and label;
// object items carry `{ value, label }` plus anything else you need.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Combobox (root)
// ---------------------------------------------------------------------------

interface ComboboxProps<T extends ComboboxItemData = ComboboxItemData, Multiple extends boolean = false> {
	children: ReactNode;
	/** The options. Strings, or `{ value, label, … }` objects. */
	items: readonly T[];
	/** Select any number of items. Values become `string[]`. @default false */
	multiple?: Multiple;
	/** Selected value(s): a string ("" = none), or an array when `multiple`. */
	value?: ComboboxValue<Multiple>;
	defaultValue?: ComboboxValue<Multiple>;
	onValueChange?: (value: ComboboxValue<Multiple>) => void;
	/** Match an item against the typed query. Defaults to a case-insensitive
	 *  "contains" on the label. */
	filter?: (item: T, query: string) => boolean;
	/** Offer a last row that creates what was typed, whenever the query
	 *  matches no item's label exactly. Called with the trimmed query. Add the
	 *  new item to `items` and return it to select it. */
	onCreate?: (query: string) => T | void;
	/** The create row's label. @default (query) => `Create “${query}”` */
	createLabel?: (query: string) => ReactNode;
	/** Multiple only: selected items leave the list, so it reads as what is
	 *  left to add.
	 *  @default false */
	hideSelected?: boolean;
	disabled?: boolean;
	name?: string;
	required?: boolean;
	/** Pins field and popup to one step of the size ladder (default 36px,
	 *  compact 28px — see /docs/sizes). Omitted, both follow the surrounding
	 *  SizeProvider. */
	size?: SizeVariant;
}

function toValues(v: string | readonly string[] | undefined): string[] {
	if (v === undefined) return [];
	if (Array.isArray(v)) return v as string[];
	return v === "" ? [] : [v as string];
}

function Combobox<T extends ComboboxItemData = ComboboxItemData, Multiple extends boolean = false>({
	children,
	items,
	multiple,
	value,
	defaultValue,
	onValueChange,
	filter,
	onCreate,
	createLabel = defaultCreateLabel,
	hideSelected = false,
	disabled = false,
	name,
	required,
	size,
}: ComboboxProps<T, Multiple>) {
	const isMultiple = !!multiple;
	const [internalValues, setInternalValues] = useState<string[]>(() => toValues(defaultValue));
	const [inputValue, setInputValue] = useState("");
	const [open, setOpen] = useState(false);
	const [highlight, setHighlight] = useState<Highlight | null>(null);
	const actionsRef = useRef<{ unmount: () => void; close: () => void } | null>(null);
	const anchorRef = useRef<HTMLDivElement | null>(null);
	// Memoized on the prop identity: a string value is stable by nature and a
	// consumer's array is state, so the derived array (and everything keyed on
	// it) only changes when the selection does.
	const controlledValues = toValues(value);
	const values = value !== undefined ? controlledValues : internalValues;

	// The query the primitive filters on: the trimmed input. In single mode
	// the field shows the selected label on open, which is an exact match, so
	// no create row appears until the user types past it.
	const query = inputValue.trim();
	const createItem = useMemo<ComboboxItemData | null>(() => {
		if (!onCreate || query === "") return null;
		const lower = query.toLocaleLowerCase();
		const exists = items.some((item) => itemLabel(item).toLocaleLowerCase() === lower);
		return exists ? null : { value: CREATE_VALUE, label: query };
	}, [onCreate, query, items]);

	const itemsByValue = useMemo(() => {
		const map = new Map<string, ComboboxItemData>();
		for (const item of items) map.set(itemValue(item), item);
		// Rows hand the primitive the item they were rendered from; the create
		// row's carries the query it stands for.
		if (createItem) map.set(CREATE_VALUE, createItem);
		return map;
	}, [items, createItem]);
	const selectedItems = values.map((v) => itemsByValue.get(v)).filter(Boolean) as T[];

	// What the list shows: the items less the chips when `hideSelected`, plus
	// the create row last, so Enter picks a real match while one exists and
	// only creates once nothing matches.
	const hideChecked = hideSelected && isMultiple;
	const listItems = useMemo<readonly ComboboxItemData[]>(() => {
		const visible = hideChecked ? items.filter((item) => !values.includes(itemValue(item))) : items;
		return createItem ? [...visible, createItem] : visible;
	}, [items, hideChecked, values, createItem]);
	const allSelected = hideChecked && query === "" && items.length > 0 && listItems.length === 0;

	// Base UI hands back the item(s); the public API speaks in values. A pick
	// on the create row is not a selection: it asks the consumer for the item,
	// and selects whatever comes back.
	const onCreateRef = useRef(onCreate);
	useIsoLayoutEffect(() => {
		onCreateRef.current = onCreate;
	});
	const handleValueChange = (next: T[] | T | null) => {
		const picked = Array.isArray(next) ? next : next == null ? [] : [next];
		const created = picked.find(isCreateItem);
		let nextValues = picked.filter((item) => !isCreateItem(item)).map(itemValue);
		if (created) {
			const made = onCreateRef.current?.(itemLabel(created));
			if (made == null) {
				// Nothing to select: a single field keeps its pick.
				if (!isMultiple) return;
			} else {
				nextValues = [...nextValues, itemValue(made)];
			}
		}
		if (isMultiple) {
			// The primitive only knows the values that have an item. A value
			// whose item isn't loaded stays selected, in its place; new picks
			// go last.
			const pickedSet = new Set(nextValues);
			const kept = values.filter((v) => !itemsByValue.has(v) || pickedSet.has(v));
			const keptSet = new Set(kept);
			nextValues = [...kept, ...nextValues.filter((v) => !keptSet.has(v))];
		}
		if (value === undefined) setInternalValues(nextValues);
		onValueChange?.((isMultiple ? nextValues : (nextValues[0] ?? "")) as ComboboxValue<Multiple>);
	};

	// The create row must survive the filter that hides every other miss.
	// Without a consumer filter the primitive's own collator match is kept.
	const { contains } = ComboboxPrimitive.useFilter();
	const filterFn = useMemo(() => {
		if (!filter && !createItem) return undefined;
		const match = filter
			? (item: ComboboxItemData, q: string) => filter(item as T, q)
			: (item: ComboboxItemData, q: string) => contains(item, q, itemLabel);
		return (item: ComboboxItemData, q: string) => isCreateItem(item) || match(item, q);
	}, [filter, createItem, contains]);

	const createRow = createItem ? createLabel(query) : null;
	const ctx = {
		values,
		multiple: isMultiple,
		inputValue,
		open,
		actionsRef,
		anchorRef,
		disabled,
		itemsByValue,
		createRow,
		allSelected,
	};

	// A size prop pins the whole compound (field + portalled popup — React
	// context crosses portals) to one step of the ladder.
	const root = (
		<ComboboxContext.Provider value={ctx}>
			<ComboboxHighlightContext.Provider value={highlight}>
				<ComboboxPrimitive.Root
					items={listItems}
					multiple={isMultiple}
					// Always controlled; "" (no selection) maps to Base UI's null. The
					// value shape follows `multiple`, which the primitive's generics
					// can't express from a boolean prop — hence the cast.
					value={(isMultiple ? selectedItems : (selectedItems[0] ?? null)) as never}
					onValueChange={handleValueChange as never}
					isItemEqualToValue={(a: T, b: T) => itemValue(a) === itemValue(b)}
					itemToStringLabel={itemLabel}
					itemToStringValue={itemValue}
					filter={filterFn}
					open={open}
					onOpenChange={(next, details) => {
						// Hold the unmount for the exit spring; the content releases it.
						if (!next) details.preventUnmountOnClose();
						setOpen(next);
					}}
					onInputValueChange={(next) => setInputValue(next)}
					actionsRef={actionsRef}
					autoHighlight={ALWAYS_HIGHLIGHT}
					onItemHighlighted={(item, details) =>
						setHighlight(
							item === undefined
								? null
								: {
										index: details.index,
										keyboard: details.reason !== "pointer",
										auto: details.reason === "none",
									},
						)
					}
					disabled={disabled}
					name={name}
					required={required}
					// Non-modal: the page keeps scrolling and the Positioner tracks the
					// anchor, so the popup follows its field instead of detaching.
					modal={false}
				>
					{children}
				</ComboboxPrimitive.Root>
				{/* The field stays live under the open list: typing, chips, clear. */}
				<PopupShield open={open} anchor={anchorRef} />
			</ComboboxHighlightContext.Provider>
		</ComboboxContext.Provider>
	);

	return size ? <SizeProvider size={size}>{root}</SizeProvider> : root;
}

Combobox.displayName = "Combobox";

// ---------------------------------------------------------------------------
// ComboboxContent — the popup surface. Holds ComboboxEmpty and ComboboxList.
// ---------------------------------------------------------------------------

type PositionerProps = React.ComponentProps<typeof ComboboxPrimitive.Positioner>;

interface ComboboxContentProps {
	className?: string;
	children: ReactNode;
	side?: PositionerProps["side"];
	align?: PositionerProps["align"];
	sideOffset?: number;
	/** Keeps the popup inside this element's box rather than the window's
	 *  (a table's, a panel's): it shifts or flips to stay within. */
	collisionBoundary?: Element | null;
	/** Space kept from the boundary's edges, in px. @default 0 */
	collisionPadding?: number;
}

const ComboboxContent = forwardRef<HTMLDivElement, ComboboxContentProps>(
	(
		{ className, children, side = "bottom", align = "start", sideOffset = 6, collisionBoundary, collisionPadding },
		ref,
	) => {
		const { open, actionsRef, anchorRef } = useComboboxContext();
		const shape = usePopupShape();

		// Release Base UI's deferred unmount once the exit tween has played.
		// onAnimationComplete on the m.div is the primary signal; this
		// timeout is a fallback for throttled/background tabs where rAF-driven
		// animation callbacks can stall. The popup exits with spring.fast, so the
		// fallback tracks that tier's exit duration plus a safety buffer.
		useEffect(() => {
			if (open) return;
			const id = setTimeout(() => actionsRef.current?.unmount(), exitFallbackMs(spring.fast));
			return () => clearTimeout(id);
		}, [open, actionsRef]);

		return (
			<ComboboxPrimitive.Portal>
				<ComboboxPrimitive.Positioner
					// The whole field (input group or chips container) is the anchor,
					// so the list spans it edge to edge.
					anchor={anchorRef}
					side={side}
					align={align}
					sideOffset={sideOffset}
					collisionBoundary={collisionBoundary ?? undefined}
					collisionPadding={collisionPadding}
					className="z-[var(--z-popover,60)] outline-none"
				>
					<m.div
						className={popupMotionClass}
						initial={{ opacity: 0, y: "var(--popup-enter-y)", scaleY: 0.96 }}
						animate={
							open ? { opacity: 1, y: 0, scaleY: 1 } : { opacity: 0, y: "var(--popup-enter-y)", scaleY: 0.96 }
						}
						transition={open ? spring.fast : spring.fast.exit}
						// The close held Base UI's unmount (preventUnmountOnClose); release it once
						// the exit spring has finished so the close animation fully plays.
						onAnimationComplete={() => {
							if (!open) actionsRef.current?.unmount();
						}}
					>
						<ComboboxPrimitive.Popup
							render={<Elevated offset={2} shadowLevel={3} ref={ref} />}
							className={cn(
								// min-w tracks the field via the Positioner's --anchor-width
								// var; the list inside owns padding and scrolling.
								`flex flex-col min-w-[var(--anchor-width)] max-h-[min(300px,var(--available-height))] overflow-hidden ${shape.container} select-none outline-none`,
								className,
							)}
						>
							{children}
						</ComboboxPrimitive.Popup>
					</m.div>
				</ComboboxPrimitive.Positioner>
			</ComboboxPrimitive.Portal>
		);
	},
);

ComboboxContent.displayName = "ComboboxContent";

// ---------------------------------------------------------------------------
// ComboboxList — renders a row per matching item, carrying the fluid hover
// hover overlays and the animated selected background / focus ring.
// ---------------------------------------------------------------------------

interface ComboboxListProps {
	className?: string;
	/** Render one row per matching item: `(item, index) => <ComboboxItem …/>`. */
	children: (item: ComboboxItemData, index: number) => ReactNode;
}

const ComboboxList = forwardRef<HTMLDivElement, ComboboxListProps>(({ className, children }, ref) => {
	const { open, values, multiple, inputValue, createRow } = useComboboxContext();
	const highlight = useContext(ComboboxHighlightContext);
	const icons = useIcons();
	const PlusIcon = icons.plus;
	const shape = usePopupShape();
	const containerRef = useRef<HTMLDivElement>(null);

	const hover = useFluidHover(containerRef, { isItemDisabled: isDisabledRow });
	const { activeStore, setActiveIndex, itemRects, isMeasured, handlers, registerItem, remeasure } = hover;

	// Checked rows by index — one in single mode, any number in multiple.
	const [checkedIndices, setCheckedIndices] = useState<number[]>([]);

	// Fresh rects once per open — the popup keeps its rows registered while
	// it sits hidden between opens, so registration alone never triggers a
	// pass on reopen. Filtering re-registers rows, which the hook coalesces
	// into its own measurement.
	useEffect(() => {
		if (!open) return;
		remeasure();
	}, [open, remeasure]);

	// Typing re-filters the rows underneath the overlays, and those frames
	// must snap, not glide — an overlay springing to wherever its row LANDED
	// reads as the list smearing on every keystroke. The primitive filters
	// internally, so the query is the reflow signal (picks don't change it,
	// keeping multiple mode's merge/split glide). The flag arms on the
	// query's render and holds until the rects measured from the new row
	// set land — measurement coalesces on a rAF, one render behind.
	// `armedRects` holds the rects of the old row set while armed; the flag
	// clears a frame after rects from the new row set have rendered.
	const [reflow, setReflow] = useState<{
		query: string;
		armedRects: ItemRect[] | null;
	}>(() => ({ query: inputValue, armedRects: null }));
	if (reflow.query !== inputValue) {
		setReflow({ query: inputValue, armedRects: itemRects });
	}
	const reflowSnap = reflow.armedRects !== null;
	const reflowLanded = reflow.armedRects !== null && itemRects !== reflow.armedRects;
	useEffect(() => {
		if (!reflowLanded) return;
		const armed = reflow.armedRects;
		const frame = requestAnimationFrame(() =>
			setReflow((r) => (r.armedRects === armed ? { ...r, armedRects: null } : r)),
		);
		return () => cancelAnimationFrame(frame);
	}, [reflowLanded, reflow.armedRects]);

	// Detect the checked rows. Their indices shift as the query filters the
	// list, so the typed value is a dependency too.
	useEffect(() => {
		if (!open) return;
		// Double rAF: first waits for React commit, second for layout
		let inner: number;
		const outer = requestAnimationFrame(() => {
			inner = requestAnimationFrame(() => {
				const container = containerRef.current;
				if (container) {
					const rows = Array.from(container.querySelectorAll("[data-fluid-hover-index]")) as HTMLElement[];
					const next: number[] = [];
					rows.forEach((el, i) => {
						if (values.includes(el.getAttribute("data-value") ?? "")) next.push(i);
					});
					setCheckedIndices(next);
				}
			});
		});
		return () => {
			cancelAnimationFrame(outer);
			cancelAnimationFrame(inner);
		};
	}, [open, values, inputValue]);

	// A keyboard (or auto) highlight drives the hover background — the only
	// indicator: the row Enter would pick reads like the row the pointer
	// would pick, with no ring.
	// While the pointer is over the list, the pointer owns the background.
	// Crossing the 2px seam between rows, Base UI drops its highlight and
	// autoHighlight puts it straight back on the first row: followed, the
	// fill slid up toward that row and faded, then popped in on the row the
	// pointer reached. Only a real key moves it there.
	const pointerInside = useRef(false);
	// A list that closes under the pointer gets no mouseleave.
	useEffect(() => {
		if (!open) pointerInside.current = false;
	}, [open]);
	useEffect(() => {
		if (pointerInside.current && (!highlight || highlight.auto)) return;
		// A dropped highlight (the input is the stop again) takes the hover
		// background with it — otherwise it would linger on the last row.
		if (!highlight) setActiveIndex(null);
		else if (highlight.keyboard) setActiveIndex(highlight.index);
	}, [highlight, setActiveIndex]);

	// Reset every overlay index as the close begins (during the render that
	// closes it), so the reopen doesn't spring an overlay from a stale row.
	const [overlaysOpen, setOverlaysOpen] = useState(open);
	if (overlaysOpen !== open) {
		setOverlaysOpen(open);
		if (!open) {
			setCheckedIndices([]);
			setActiveIndex(null);
		}
	}

	// Overlays read rects only once the hook reports the row set fully
	// measured — positioning one from an incomplete pass mounts it at the
	// wrong row, and the correcting pass then springs it across the list.
	// Single mode glides ONE marker between rows (a value change springs it
	// to the picked row). Multiple mode paints one block per contiguous run
	// of checked rows — merging and splitting like CheckboxGroup as picks
	// bridge or break a run.
	const checkedRect = isMeasured && !multiple && checkedIndices.length > 0 ? itemRects[checkedIndices[0]] : null;
	const runs = useSelectionRuns(multiple ? checkedIndices : []);
	const blocks = useMergeSplitBlocks(runs, isMeasured && open ? itemRects : [], shape.bgRadius);

	const contentCtx = { registerItem, activeStore };

	// No matches keeps the popup at the height the last matches gave it, so
	// ComboboxEmpty sits where the rows were and the popup doesn't jump on
	// each keystroke into and out of an empty query. Watching the rows
	// themselves catches every filter pass; the observer fires before paint.
	useIsoLayoutEffect(() => {
		const list = containerRef.current;
		const surface = list?.closest<HTMLElement>('[data-slot="scroll-area"]')?.parentElement;
		if (!list || !surface) return;
		let shownHeight = 0;
		const sync = () => {
			if (list.querySelector('[role="option"]')) {
				surface.style.minHeight = "";
				shownHeight = surface.offsetHeight;
			} else if (shownHeight) {
				surface.style.minHeight = `${shownHeight}px`;
			}
		};
		sync();
		const observer = new MutationObserver(sync);
		observer.observe(list, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			surface.style.minHeight = "";
		};
	}, []);

	return (
		<ComboboxContentContext.Provider value={contentCtx}>
			{/* With no options the list gives up its flex-1, so the free height
            the floor holds goes to ComboboxEmpty's my-auto and centers it. */}
			<ScrollArea
				className={cn(popupScrollAreaClass, "[&:not(:has([role=option]))]:flex-none")}
				viewportClassName={cn(popupViewportClass, "scroll-fade")}
			>
				<ComboboxPrimitive.List
					ref={(node: HTMLDivElement | null) => {
						(containerRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
						if (typeof ref === "function") ref(node);
						else if (ref) (ref as React.MutableRefObject<HTMLDivElement | null>).current = node;
					}}
					onMouseEnter={() => {
						pointerInside.current = true;
						handlers.onMouseEnter();
					}}
					onMouseMove={(e) => {
						pointerInside.current = true;
						handlers.onMouseMove(e);
					}}
					onMouseLeave={() => {
						pointerInside.current = false;
						handlers.onMouseLeave();
					}}
					onClick={handlers.onClick}
					className={cn(
						// The list is the overlays' offsetParent, so rows and overlays
						// scroll together inside the ScrollArea. Padding collapses when
						// the list is empty (ComboboxEmpty takes over).
						"relative flex flex-col gap-0.5 p-1 outline-none data-[empty]:p-0",
						className,
					)}
				>
					{/* The three overlays are torn down as the close begins rather
              than exit-animated: an overlay still mounted when the popup
              reopens is one AnimatePresence re-adopts under its old key and
              animates from the row it had before. */}
					{/* Selected background */}
					{open && multiple && (
						<SelectionBackgrounds blocks={reflowSnap ? blocks.map((b) => ({ ...b, instant: true })) : blocks} />
					)}
					{open && !multiple && (
						<AnimatePresence>
							{checkedRect && (
								<m.div
									key="checked"
									aria-hidden
									className={`absolute ${shape.bg} bg-active pointer-events-none`}
									initial={false}
									animate={{
										top: checkedRect.top,
										left: checkedRect.left,
										width: checkedRect.width,
										height: checkedRect.height,
										opacity: 1,
									}}
									exit={{ opacity: 0, transition: spring.moderate.exit }}
									transition={
										reflowSnap ? { duration: 0 } : { ...spring.moderate, opacity: { duration: 0.08 } }
									}
								/>
							)}
						</AnimatePresence>
					)}

					{/* Hover background. Snaps (no travel) while a filter reflow is
              moving the rows underneath. */}
					{open && (
						<FluidHoverHighlight hover={hover} className={shape.bg} transition={reflowSnap ? false : undefined} />
					)}

					{/* The overlays above are plain children, so the rows come from
              an explicit Collection (a function child on List would have
              to be its only child). */}
					<ComboboxPrimitive.Collection>
						{(item: ComboboxItemData, index: number) => (
							<ComboboxItemIndexContext.Provider key={itemValue(item)} value={index}>
								{/* The create row is the list's, not the consumer's: it
                    reads the label from the root and picks like any row. */}
								{isCreateItem(item) ? (
									<ComboboxItem value={CREATE_VALUE} icon={PlusIcon}>
										{createRow}
									</ComboboxItem>
								) : (
									children(item, index)
								)}
							</ComboboxItemIndexContext.Provider>
						)}
					</ComboboxPrimitive.Collection>
				</ComboboxPrimitive.List>
			</ScrollArea>
		</ComboboxContentContext.Provider>
	);
});

ComboboxList.displayName = "ComboboxList";

// ---------------------------------------------------------------------------
// ComboboxEmpty — shown in place of the list when nothing matches.
// ---------------------------------------------------------------------------

interface ComboboxEmptyProps extends HTMLAttributes<HTMLDivElement> {
	/** Shown instead of the children when `hideSelected` has emptied the
	 *  list with nothing typed: every item is a chip already. */
	allSelected?: ReactNode;
}

const ComboboxEmpty = forwardRef<HTMLDivElement, ComboboxEmptyProps>(
	({ className, children, allSelected, ...props }, ref) => {
		const sizeClasses = useSize();
		const ctx = useComboboxContext();
		return (
			// Base UI keeps this element mounted (it is a live region) and only
			// renders the children while the list is empty — so the padding is
			// gated on having content.
			<ComboboxPrimitive.Empty
				ref={ref}
				className={cn(
					"my-auto px-3 text-center text-muted-foreground [&:not(:empty)]:py-6",
					sizeClasses.text,
					className,
				)}
				{...props}
			>
				{ctx.allSelected && allSelected !== undefined ? allSelected : children}
			</ComboboxPrimitive.Empty>
		);
	},
);

ComboboxEmpty.displayName = "ComboboxEmpty";

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export { Combobox, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem, ComboboxEmpty };
