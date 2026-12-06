import { useSettingsDraft } from "@/components/settings/use-settings-draft-state";
import type {
	ChatProviderInfo,
	ChatProviderUpdateRequest,
	ChatProviderUpdateResponse,
} from "@prime-agent/web-protocol/chat-protocol";
import { Globe, HardDrive, Info } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { SecretCredentialField, TextCredentialField } from "@/components/settings/credential-fields";
import { SectionPanel as SettingsPane } from "@/components/ui/section-panel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
	Card,
	CardButton,
	CardContent,
	CardDescription,
	CardFooter,
	CardGroup,
	CardHeader,
	CardMedia,
	CardTitle,
} from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { notify as toast } from "@/lib/notify";

export function SandboxProviderSection({
	focusField,
	onFocusComplete,
	isLoading,
	isPending,
	onUpdateProvider,
	providers,
}: {
	focusField?: string;
	onFocusComplete?: () => void;
	isLoading: boolean;
	isPending: boolean;
	onUpdateProvider?: (request: ChatProviderUpdateRequest) => Promise<ChatProviderUpdateResponse>;
	providers: Array<ChatProviderInfo>;
}) {
	const containerRef = useRef<HTMLDivElement>(null);
	const [editing, setEditing] = useState(Boolean(focusField));
	const [lastFocusField, setLastFocusField] = useState(focusField);
	if (focusField !== lastFocusField) {
		setLastFocusField(focusField);
		if (focusField) setEditing(true);
	}
	const [apiKey, setApiKey] = useState("");
	const [target, setTarget] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [attemptedSave, setAttemptedSave] = useState(false);
	const [saving, setSaving] = useState(false);
	useSettingsDraft("sandbox", { dirty: apiKey.length > 0 || target.length > 0, busy: saving || isPending });

	useEffect(() => {
		if (!focusField) return;
		if (!editing) return;
		const control = Array.from(containerRef.current?.querySelectorAll<HTMLElement>("[aria-label]") ?? []).find(
			(element) => element.getAttribute("aria-label") === focusField,
		);
		if (control) {
			control.focus();
			control.scrollIntoView({ block: "center" });
			onFocusComplete?.();
		}
	}, [focusField, editing, onFocusComplete]);

	const daytonaProvider = useMemo(() => providers.find((p) => p.id === "daytona"), [providers]);
	const daytonaTargetProvider = useMemo(() => providers.find((p) => p.id === "daytona-target"), [providers]);

	const isConfigured = Boolean(daytonaProvider?.isConfigured && daytonaTargetProvider?.isConfigured);

	const resetEditor = () => {
		setApiKey("");
		setTarget("");
		setShowPassword(false);
		setAttemptedSave(false);
	};

	const closeEditor = () => {
		setEditing(false);
		resetEditor();
	};

	const handleSave = async () => {
		if (!onUpdateProvider || saving || isPending) return;
		setAttemptedSave(true);
		if (!apiKey.trim() && !target.trim()) return;

		setSaving(true);
		try {
			if (apiKey.trim()) {
				await onUpdateProvider({
					providerId: "daytona",
					apiKey: apiKey.trim(),
				});
			}
			if (target.trim()) {
				await onUpdateProvider({
					providerId: "daytona-target",
					apiKey: target.trim(),
				});
			}

			toast.success("Sandbox provider updated");
			closeEditor();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : "Failed to update provider");
		} finally {
			setSaving(false);
		}
	};

	const canSave = apiKey.trim().length > 0 || target.trim().length > 0;

	return (
		<div ref={containerRef}>
			<SettingsPane title="Sandbox" description="Configure isolated execution environments.">
				{isLoading ? (
					<div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
						<Spinner />
						<span>Loading…</span>
					</div>
				) : (
					<CardGroup orientation="inline">
						<Card
							className={editing ? "flex-wrap" : undefined}
							disabled={saving || isPending}
							label="Daytona"
							onClick={
								editing
									? undefined
									: () => {
											setEditing(true);
											resetEditor();
										}
							}
						>
							<CardMedia icon={HardDrive} />
							<CardHeader>
								<CardTitle className="truncate">Daytona</CardTitle>
								<CardDescription className="truncate">DAYTONA_API_KEY · DAYTONA_TARGET</CardDescription>
							</CardHeader>
							<CardFooter>
								<CardButton
									disabled={saving || isPending}
									onClick={() => {
										if (editing) {
											closeEditor();
											return;
										}
										setEditing(true);
										resetEditor();
									}}
								>
									{editing ? "Cancel" : isConfigured ? "Update" : "Configure"}
								</CardButton>
							</CardFooter>
							{editing ? (
								<CardContent className="basis-full px-4 pb-3">
									<div className="flex flex-col gap-2 border-t border-border/30 pt-2.5">
										<FieldGroup className="gap-2">
											<SecretCredentialField
												attemptedSave={attemptedSave}
												label="Daytona API key"
												placeholder="Enter Daytona API Key…"
												value={apiKey}
												showPassword={showPassword}
												required={false}
												onChange={setApiKey}
												onToggleVisibility={() => setShowPassword((current) => !current)}
											/>
											<TextCredentialField
												attemptedSave={attemptedSave}
												icon={Globe}
												label="Region / target"
												placeholder="e.g. us-east"
												value={target}
												required={false}
												onChange={setTarget}
											/>
										</FieldGroup>

										<Alert className="px-3 py-2">
											<Info />
											<AlertDescription className="text-xs text-pretty">
												Settings are stored securely in your local environment overrides. Provide at least
												one value to save.
											</AlertDescription>
										</Alert>

										<div className="flex items-center justify-end">
											<Button
												type="button"
												size="compact"
												disabled={isPending || saving || !canSave}
												onClick={() => void handleSave()}
											>
												{isPending ? <Spinner data-icon="inline-start" /> : null}
												Save
											</Button>
										</div>
									</div>
								</CardContent>
							) : null}
						</Card>
					</CardGroup>
				)}
			</SettingsPane>
		</div>
	);
}
