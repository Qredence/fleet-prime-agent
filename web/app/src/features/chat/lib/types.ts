import type { ReactNode } from "react";

export type SuggestionItem = {
	id: string;
	label: string;
	value?: string;
	icon?: ReactNode;
	description?: string;
	category?: string;
	keywords?: readonly string[];
	disabled?: boolean;
	metadata?: Record<string, string | undefined>;
	className?: string;
};

export type InputSuggestions =
	| Array<SuggestionItem>
	| {
			items: Array<SuggestionItem>;
			className?: string;
			itemClassName?: string;
	  };

/** Props passed to custom tool renderer components */
export type CustomToolRendererProps = {
	name: string;
	input: Record<string, unknown>;
	output: unknown | undefined;
	status: "pending" | "streaming" | "success" | "error";
};

/** A model option for the model selector */
export type ModelOption = {
	id: string;
	name: string;
	version?: string;
};
