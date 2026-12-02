// Six-role type scale: each role is a font size and a line height, per step
// of the size ladder. This file is the single source: the CSS variables, the
// Tailwind theme tokens (text-<role>) and the registry `type-scale` item are
// generated from `typeStyles` below.

type TypeScaleVariant = "default" | "compact";

/** One role at one ladder step. `size` and `leading` are the px design size at a 16px root. */
interface TypeScalePair {
	size: number;
	leading: number;
}

const typeStyles = {
	/** Page titles. */
	display: {
		default: { size: 28, leading: 34 },
		compact: { size: 24, leading: 30 },
	},
	/** Section headings, dialog titles. */
	title: {
		default: { size: 16, leading: 22 },
		compact: { size: 15, leading: 20 },
	},
	/** Card titles, chat bubbles, emphasized rows. */
	subtitle: {
		default: { size: 14, leading: 20 },
		compact: { size: 13, leading: 18 },
	},
	/** Control labels, body copy, and paragraphs. 20px also puts a row of
	 *  padded text on the 36px ladder (8 + 20 + 8), 18px on the 28px one. */
	body: {
		default: { size: 13, leading: 20 },
		compact: { size: 12, leading: 18 },
	},
	/** Secondary text: descriptions, meta rows, errors, group labels. */
	caption: {
		default: { size: 12, leading: 16 },
		compact: { size: 11, leading: 14 },
	},
	/** Keyboard caps, counters, tiny badges. Single line only. */
	micro: {
		default: { size: 11, leading: 14 },
		compact: { size: 10, leading: 12 },
	},
} as const satisfies Record<string, Record<TypeScaleVariant, TypeScalePair>>;

type TypeScaleRole = keyof typeof typeStyles;

// Class strings per role and step (size + leading). Arbitrary values over the CSS variables,
// with rem size and unitless leading fallbacks, so a component renders the right size even
// where the `type-scale` tokens were never installed, and stock
// tailwind-merge reads them as font-size / line-height (a bare `text-caption`
// would be taken for a color and dropped next to `text-muted-foreground`).
// Literal strings on purpose: Tailwind only generates classes it can read in
// source. Keep the fallbacks equal to the tokens in globals.css.
// <generated:type-classes>
const typeClasses = {
	default: {
		display: "text-[length:var(--fs-display,1.75rem)] leading-[var(--lh-display,1.2143)]",
		title: "text-[length:var(--fs-title,1rem)] leading-[var(--lh-title,1.375)]",
		subtitle: "text-[length:var(--fs-subtitle,0.875rem)] leading-[var(--lh-subtitle,1.4286)]",
		body: "text-[length:var(--fs-body,0.8125rem)] leading-[var(--lh-body,1.5385)]",
		caption: "text-[length:var(--fs-caption,0.75rem)] leading-[var(--lh-caption,1.3333)]",
		micro: "text-[length:var(--fs-micro,0.6875rem)] leading-[var(--lh-micro,1.2727)]",
	},
	compact: {
		display: "text-[length:var(--fs-display-compact,1.5rem)] leading-[var(--lh-display-compact,1.25)]",
		title: "text-[length:var(--fs-title-compact,0.9375rem)] leading-[var(--lh-title-compact,1.3333)]",
		subtitle: "text-[length:var(--fs-subtitle-compact,0.8125rem)] leading-[var(--lh-subtitle-compact,1.3846)]",
		body: "text-[length:var(--fs-body-compact,0.75rem)] leading-[var(--lh-body-compact,1.5)]",
		caption: "text-[length:var(--fs-caption-compact,0.6875rem)] leading-[var(--lh-caption-compact,1.2727)]",
		micro: "text-[length:var(--fs-micro-compact,0.625rem)] leading-[var(--lh-micro-compact,1.2)]",
	},
} as const satisfies Record<TypeScaleVariant, Record<TypeScaleRole, string>>;

// </generated:type-classes>

/** The class string for one role at one step (size + leading). */
function typeClass(role: TypeScaleRole, variant: TypeScaleVariant = "default"): string {
	return typeClasses[variant][role];
}

/** Editable fields add this after their role. iOS Safari zooms the page into
 *  a focused field set under 16px, so touch screens get 16px. It sets the
 *  size only: the role's leading and the field's fixed height stay, and
 *  desktop keeps the role. `useSize().field` is body plus this. */
const fieldTouchClass = "pointer-coarse:text-[16px]";

export { typeClasses, typeClass, fieldTouchClass };
export type { TypeScaleRole };
