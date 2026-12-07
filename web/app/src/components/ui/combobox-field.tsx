import { forwardRef, type InputHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { useIcons, type IconComponent } from "@/lib/fluid/icon-context";
import { cn } from "@/lib/utils";
import { useShape } from "@/lib/fluid/shape-context";
import { type SizeVariant, useSize } from "@/lib/fluid/size-context";
import { useComboboxContext } from "@/components/ui/combobox-context";

// ---------------------------------------------------------------------------
// ComboboxInput — the field: leading icon, text input, clear ✕, chevron.
// ---------------------------------------------------------------------------

const fieldVariants = cva(
	[
		"group flex items-center ring-1 cursor-text",
		// Listed, never `all`: the chips field springs its height, and size or
		// padding changes must snap instead of easing against that spring.
		"transition-[color,background-color,border-radius,box-shadow,opacity] duration-80",
		"data-[disabled]:opacity-50 data-[disabled]:pointer-events-none",
	],
	{
		variants: {
			variant: {
				// Framed at rest; the fills step up on hover and focus like an
				// input field.
				bordered: "ring-border bg-transparent hover:bg-muted/50 focus-within:bg-card",
				// Invisible at rest — the InputGroup field ladder: muted fill +
				// ring on hover, card fill when focused.
				borderless:
					"ring-transparent bg-transparent hover:bg-muted/50 hover:ring-border focus-within:bg-card focus-within:ring-border",
			},
		},
		defaultVariants: {
			variant: "bordered",
		},
	},
);

// The clear and chevron buttons share one quiet style; they sit inside the
// field's ring so they need no frame of their own.
// Chips and the small buttons inside the field follow the shape: round for
// pill, 1px for sharp. Rounded keeps each class's own radius.
const fieldButtonRadius = { pill: "rounded-full", rounded: "", sharp: "rounded-[1px]" };

const fieldButtonClass =
	"flex shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors duration-80 hover:text-foreground focus-visible:ring-1 focus-visible:ring-[color:var(--focus-ring,#6B97FF)] data-[disabled]:pointer-events-none";
// The clear ✕ is a real icon button: the hover fill says "press me", where
// the chevron beside it only decorates the field it belongs to.
const clearButtonClass = cn(fieldButtonClass, "hover:bg-hover active:bg-active transition-[color,background-color]");
// The clear target grows to the field's full height, and only 2px sideways so
// it never reaches the chevron across the gap.
const clearHitArea = (compact: boolean) =>
	cn("relative before:absolute before:-inset-x-0.5", compact ? "before:-inset-y-1" : "before:-inset-y-1.5");
// A chip's ✕ sits on the chip's own hover-tinted fill, so it steps up a notch.
// The 16/20px × grows by the chip's own 2px edge (a pseudo-element), so the
// target reaches the chip's full height without overlapping the next chip.

interface ComboboxFieldProps
	extends
		Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "value" | "defaultValue" | "onChange">,
		VariantProps<typeof fieldVariants> {
	icon?: IconComponent;
	placeholder?: string;
	error?: string;
	/** Render a ✕ that clears the selection and query. Its slot is always
	 *  reserved so the field never changes width. @default false */
	clearable?: boolean;
	/** Size override for the field alone. Prefer the `size` prop on <Combobox>
	 *  (or a surrounding SizeProvider) so the popup matches. */
	size?: SizeVariant;
}

type ComboboxInputProps = ComboboxFieldProps;

/** The trailing clear ✕ and chevron, shared by both fields. */
function FieldControls({ clearable, compact, iconSize }: { clearable: boolean; compact: boolean; iconSize: number }) {
	const icons = useIcons();
	const XIcon = icons.x;
	const shape = useShape();
	return (
		<>
			{clearable && (
				// The primitive hides the button while there is nothing to clear; a
				// fixed slot keeps the field's width steady either way.
				<span className={cn("flex shrink-0 items-center justify-center", compact ? "size-5" : "size-6")}>
					<ComboboxPrimitive.Clear
						aria-label="Clear"
						className={cn(
							clearButtonClass,
							fieldButtonRadius[shape.variant],
							compact ? "size-5" : "size-6",
							clearHitArea(compact),
						)}
					>
						<XIcon size={iconSize} strokeWidth={1.5} />
					</ComboboxPrimitive.Clear>
				</span>
			)}
			{/* Not a tab stop: the field itself opens on ArrowDown or typing. */}
			<ComboboxPrimitive.Trigger
				aria-label="Open"
				tabIndex={-1}
				className={cn(fieldButtonClass, compact ? "size-5" : "size-6")}
			>
				<svg
					width={iconSize}
					height={iconSize}
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					strokeWidth={2}
					strokeLinecap="round"
					strokeLinejoin="round"
					className="transition-colors duration-80"
				>
					<path d="M6 9l6 6 6-6" />
				</svg>
			</ComboboxPrimitive.Trigger>
		</>
	);
}

export const ComboboxInput = forwardRef<HTMLInputElement, ComboboxInputProps>(
	({ className, variant, icon: Icon, placeholder = "Search…", error, clearable = false, size, ...props }, ref) => {
		const shape = useShape();
		const sizeClasses = useSize(size);
		const compact = sizeClasses.variant === "compact";
		const { anchorRef } = useComboboxContext();

		return (
			<div className="flex flex-col gap-1">
				{/* The group is the popup's anchor, so the list spans the whole
            field (icon to chevron), not just the text input. */}
				<ComboboxPrimitive.InputGroup
					ref={anchorRef}
					className={cn(
						fieldVariants({ variant }),
						sizeClasses.control,
						sizeClasses.gap,
						compact ? "px-2" : "px-2.5",
						compact ? "min-w-[128px]" : "min-w-[160px]",
						shape.input,
						error && "ring-destructive/50 hover:ring-destructive/50 focus-within:ring-destructive/50",
						className,
					)}
				>
					{Icon && (
						<Icon
							size={sizeClasses.icon}
							strokeWidth={1.5}
							className="shrink-0 text-muted-foreground transition-[color,stroke-width] duration-80 group-focus-within:text-foreground group-focus-within:stroke-[2]"
						/>
					)}
					<ComboboxPrimitive.Input
						ref={ref}
						placeholder={placeholder}
						aria-invalid={!!error || undefined}
						className={cn(
							"min-w-0 flex-1 rounded-none bg-transparent text-foreground placeholder:text-muted-foreground outline-none font-[inherit]",
							sizeClasses.field,
							// The caret is as tall as the line box (Chrome, Safari); the
							// ladder's leading keeps it in proportion to the field.
							compact ? "leading-5" : "leading-6",
						)}
						{...props}
					/>
					<FieldControls clearable={clearable} compact={compact} iconSize={sizeClasses.icon} />
				</ComboboxPrimitive.InputGroup>
				{error && (
					<span className="text-[length:var(--fs-caption,12px)] leading-[var(--lh-caption,16px)] text-destructive pl-3">
						{error}
					</span>
				)}
			</div>
		);
	},
);

ComboboxInput.displayName = "ComboboxInput";
