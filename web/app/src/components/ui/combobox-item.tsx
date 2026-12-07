import { forwardRef, memo, useContext, useRef, type HTMLAttributes, type MutableRefObject } from "react";
import { AnimatePresence, m } from "motion/react";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { useFluidHoverSelect, useRegisterFluidHoverItem } from "@/hooks/use-fluid-hover";
import { useSize } from "@/lib/fluid/size-context";
import { usePopupShape } from "@/lib/fluid/shape-context";
import type { IconComponent } from "@/lib/fluid/icon-context";
import { cn } from "@/lib/utils";
import { ComboboxContentContext, ComboboxItemIndexContext, useComboboxContext } from "@/components/ui/combobox-context";

// ---------------------------------------------------------------------------
// ComboboxItem
// ---------------------------------------------------------------------------

interface ComboboxItemProps extends HTMLAttributes<HTMLDivElement> {
	icon?: IconComponent;
	/** The item's value — a string item itself, or an object item's `value`. */
	value: string;
	disabled?: boolean;
}

// Memoized: the list re-renders on every highlight change (it reads the
// highlight context) and builds its rows inline, so without memo every row
// would render again per pointer move. Rows read their own lit state from
// the fluid hover store.
export const ComboboxItem = memo(
	forwardRef<HTMLDivElement, ComboboxItemProps>(
		({ className, children, icon: Icon, value, disabled = false, ...props }, ref) => {
			const comboboxCtx = useComboboxContext();
			const contentCtx = useContext(ComboboxContentContext);
			const index = useContext(ComboboxItemIndexContext);
			const internalRef = useRef<HTMLDivElement>(null);
			const shape = usePopupShape();
			const sizeClasses = useSize();
			const compact = sizeClasses.variant === "compact";

			// Register with fluid hover. Depends on the (stable) registerItem
			// rather than the content context, which is rebuilt on every activeIndex
			// change.
			const registerItem = contentCtx?.registerItem;
			useRegisterFluidHoverItem(registerItem, index, internalRef);

			const isActive = useFluidHoverSelect(contentCtx?.activeStore, (i) => i === index);
			const isChecked = comboboxCtx.values.includes(value);
			// Base UI matches rows to `items` by value, so the row hands back the
			// item it was rendered from.
			const item = comboboxCtx.itemsByValue.get(value) ?? value;

			return (
				<ComboboxPrimitive.Item
					value={item}
					index={index}
					disabled={disabled}
					render={
						<div
							ref={(node: HTMLDivElement | null) => {
								(internalRef as MutableRefObject<HTMLDivElement | null>).current = node;
								if (typeof ref === "function") ref(node);
								else if (ref) (ref as MutableRefObject<HTMLDivElement | null>).current = node;
							}}
							data-fluid-hover-index={index}
							data-value={value}
							className={cn(
								// Fixed height so the text-box trim on the label doesn't
								// shrink the row; shrink-0 because the list is a max-height
								// flex column.
								`relative z-10 flex ${sizeClasses.control} shrink-0 items-center ${sizeClasses.gap} ${shape.item} ${sizeClasses.itemPx} ${sizeClasses.text} cursor-pointer outline-none select-none`,
								"transition-[color] duration-80",
								isActive || isChecked ? "text-foreground" : "text-muted-foreground",
								disabled && "opacity-50 pointer-events-none",
								className,
							)}
							{...props}
						/>
					}
				>
					{Icon && (
						<Icon
							size={sizeClasses.icon}
							strokeWidth={isActive || isChecked ? 2 : 1.5}
							className="shrink-0 transition-[color,stroke-width] duration-80"
						/>
					)}

					{/* py-1/-my-1 keeps truncate's overflow:hidden from clipping
            ascenders/descenders outside the trimmed box. */}
					<span className="flex-1 min-w-0 truncate [text-box:trim-both_cap_alphabetic] py-1 -my-1">
						{children}
					</span>

					{/* Always-rendered fixed slot so the check appearing/disappearing
            never changes the row's intrinsic width. */}
					<span aria-hidden className={cn("shrink-0", compact ? "w-3.5 h-3.5" : "w-4 h-4")}>
						{/* initial={false}: a row checked at mount shows the finished
              check instead of drawing it, so default selections don't
              animate on page load. */}
						<AnimatePresence initial={false}>
							{isChecked && (
								<m.svg
									key="check"
									width={sizeClasses.icon}
									height={sizeClasses.icon}
									viewBox="0 0 24 24"
									fill="none"
									stroke="currentColor"
									strokeWidth={2}
									strokeLinecap="round"
									strokeLinejoin="round"
									className="text-foreground"
									initial={{ opacity: 1 }}
									animate={{ opacity: 1 }}
									exit={{ opacity: 1 }}
								>
									<m.path
										d="M4 12L9 17L20 6"
										initial={{ pathLength: 0 }}
										animate={{
											pathLength: 1,
											transition: { duration: 0.08, ease: "easeOut" },
										}}
										exit={{
											pathLength: 0,
											transition: { duration: 0.04, ease: "easeIn" },
										}}
									/>
								</m.svg>
							)}
						</AnimatePresence>
					</span>
				</ComboboxPrimitive.Item>
			);
		},
	),
);

ComboboxItem.displayName = "ComboboxItem";
