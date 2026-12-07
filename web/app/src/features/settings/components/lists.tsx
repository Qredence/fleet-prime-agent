import type { ChatResourceInfo } from "@prime-agent/web-protocol/chat-protocol";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useSettingsDraft } from "@/features/settings/components/use-settings-draft-state";
import { Card, CardButton, CardDescription, CardFooter, CardGroup, CardHeader, CardTitle } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Select } from "@/components/ui/select";
import { isImeComposition } from "@/lib/keyboard/ime-enter";
import {
	addUniqueSettingsResource,
	resourceOptionValue,
	settingsResourceListIncludes,
	toSettingsResourcePath,
} from "@/features/settings/lib/settings-resource-path";

/**
 * List editor that prefers Select when catalog entries exist (e.g. detected
 * agent-workspace skills). Existing values are always rows; free-text is
 * only for adding when no catalog options remain.
 */
export function CatalogValueList({
	sectionId = "resource-paths",
	addLabel,
	catalog,
	onChange,
	placeholder,
	values,
}: {
	sectionId?: string;
	addLabel: string;
	catalog: Array<ChatResourceInfo>;
	onChange: (values: Array<string>) => void;
	placeholder?: string;
	values: Array<string>;
}) {
	const [custom, setCustom] = useState("");
	const resetVersion = useSettingsDraft(sectionId, { dirty: custom.length > 0, busy: false });
	const [syncedResetVersion, setSyncedResetVersion] = useState(resetVersion);
	if (resetVersion !== syncedResetVersion) {
		setSyncedResetVersion(resetVersion);
		setCustom("");
	}

	const seenValues = new Set<string>();
	const options: Array<{ value: string; label: string }> = [];
	for (const item of catalog) {
		const value = resourceOptionValue(item);
		if (value.length === 0 || seenValues.has(value)) continue;
		seenValues.add(value);
		options.push({
			value,
			label: item.name || value,
		});
	}

	const labelByValue = new Map(options.map((option) => [option.value, option.label]));
	const catalogLabelFor = (value: string) =>
		labelByValue.get(value) ?? labelByValue.get(toSettingsResourcePath(value));
	const available = options.filter((option) => !settingsResourceListIncludes(values, option.value));

	const addCustom = () => {
		const trimmed = custom.trim();
		if (!trimmed) return;
		onChange(addUniqueSettingsResource(values, trimmed));
		setCustom("");
	};

	return (
		<div className="flex flex-col gap-1.5">
			{values.length === 0 ? (
				<p className="px-1 py-2 text-xs text-pretty text-muted-foreground">Nothing selected yet.</p>
			) : (
				<CardGroup orientation="inline">
					{values.map((value) => {
						const catalogLabel = catalogLabelFor(value);
						const subtitle = catalogLabel && catalogLabel !== value ? value : undefined;
						const title = catalogLabel ?? value;
						return (
							<Card key={value}>
								<CardHeader>
									<CardTitle className="truncate">{title}</CardTitle>
									{subtitle ? <CardDescription className="truncate">{subtitle}</CardDescription> : null}
								</CardHeader>
								<CardFooter>
									<CardButton
										icon={Trash2}
										aria-label={`Remove ${value}`}
										onClick={() => onChange(values.filter((entry) => entry !== value))}
									>
										Remove
									</CardButton>
								</CardFooter>
							</Card>
						);
					})}
				</CardGroup>
			)}

			{available.length > 0 ? (
				<Select
					aria-label={addLabel}
					value={null}
					placeholder={addLabel}
					options={available}
					onValueChange={(next) => {
						if (!next) return;
						onChange(addUniqueSettingsResource(values, next));
					}}
				/>
			) : null}
			<InputGroup>
				<InputGroupInput
					aria-label={addLabel}
					value={custom}
					onChange={(event) => setCustom(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !isImeComposition(event.nativeEvent)) {
							event.preventDefault();
							addCustom();
						}
					}}
					placeholder={placeholder}
				/>
				<InputGroupAddon align="inline-end">
					<InputGroupButton onClick={addCustom} disabled={!custom.trim()}>
						<Plus data-icon="inline-start" />
						Add
					</InputGroupButton>
				</InputGroupAddon>
			</InputGroup>
		</div>
	);
}
