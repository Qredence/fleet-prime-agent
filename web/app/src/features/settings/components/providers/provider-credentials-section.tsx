import type {
	ChatProviderInfo,
	ChatProviderRemoveRequest,
	ChatProviderRemoveResponse,
	ChatProviderUpdateRequest,
	ChatProviderUpdateResponse,
} from "@prime-agent/web-protocol/chat-protocol";
import { isCustomProviderId, isOccProviderId } from "@prime-agent/web-protocol/provider-catalog";
import { Info, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { ProviderCardMedia } from "@/features/settings/components/providers/provider-brand-icon";
import {
	AddProviderEditorPanel,
	AddProviderOAuthPanel,
	AddProviderPickerPanel,
	ProviderCredentialFields,
	ProviderOAuthTerminalFallback,
	RemoveProviderConfirmDialog,
} from "@/features/settings/components/providers/provider-credentials-editor";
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
	CardTitle,
} from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import {
	isOAuthProvider,
	type ProviderCredentialActions,
	type ProviderCredentialForm,
	type ProviderOperationState,
	supportsOAuth,
	useProviderCredentialsController,
} from "@/features/settings/components/use-provider-credentials-controller";
import { PROVIDER_METADATA } from "@/features/settings/lib/provider-metadata";

/**
 * Manages provider credential configuration, including adding, updating, searching, and removing providers.
 *
 * @param isLoading - Whether provider credentials are loading.
 * @param isPending - Whether a credential update or removal is pending.
 * @param onRemoveProvider - Handles provider credential removal.
 * @param onUpdateProvider - Handles provider credential updates.
 * @param providers - The available provider credential information.
 */
export function ProviderCredentialsSection({
	isLoading,
	isPending,
	onRemoveProvider,
	onUpdateProvider,
	providers,
}: {
	isLoading: boolean;
	isPending: boolean;
	onRemoveProvider?: (request: ChatProviderRemoveRequest) => Promise<ChatProviderRemoveResponse>;
	onUpdateProvider?: (request: ChatProviderUpdateRequest) => Promise<ChatProviderUpdateResponse>;
	providers: Array<ChatProviderInfo>;
}) {
	const {
		activeProviders,
		busy,
		addPickerOpen,
		addPickerQuery,
		api,
		apiKey,
		attemptedSave,
		baseUrl,
		canSave,
		closeAddPicker,
		closeEditor,
		confirmRemoveProvider,
		credentialProviders,
		displayName,
		editingProvider,
		editingUnconfiguredProvider,
		filteredActiveProviders,
		filteredPickerAvailable,
		filteredPickerConfigured,
		handleRemove,
		handleSave,
		modelId,
		modelIds,
		openAddPicker,
		openEditor,
		pickerHasResults,
		searchQuery,
		selectProviderFromPicker,
		setAddPickerQuery,
		setApi,
		setApiKey,
		setBaseUrl,
		setConfirmRemoveProvider,
		setDisplayName,
		setModelId,
		setModelIds,
		setSearchQuery,
		setShowPassword,
		showPassword,
	} = useProviderCredentialsController({
		onRemoveProvider,
		onUpdateProvider,
		providers,
	});

	const form: ProviderCredentialForm = {
		api,
		apiKey,
		baseUrl,
		modelId,
		modelIds,
		displayName,
		showPassword,
		attemptedSave,
		canSave,
	};
	const operation: ProviderOperationState = {
		isPending: isPending || busy,
		canRemove: Boolean(onRemoveProvider),
	};
	const actions: ProviderCredentialActions = {
		onApiKeyChange: setApiKey,
		onApiChange: setApi,
		onBaseUrlChange: setBaseUrl,
		onModelIdChange: setModelId,
		onModelIdsChange: setModelIds,
		onDisplayNameChange: setDisplayName,
		onTogglePassword: () => setShowPassword((current) => !current),
	};

	return (
		<SettingsPane
			title="Providers"
			description={
				<>
					Provider credentials are stored in Prime Agent’s{" "}
					<code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">auth.json</code>. Custom
					providers and model definitions are stored in models.json. Enabled models and defaults are saved in
					settings.json, or the existing project settings file.
				</>
			}
		>
			{addPickerOpen ? (
				<AddProviderPickerPanel
					addPickerQuery={addPickerQuery}
					credentialProvidersLength={credentialProviders.length}
					filteredPickerAvailable={filteredPickerAvailable}
					filteredPickerConfigured={filteredPickerConfigured}
					pickerHasResults={pickerHasResults}
					onClose={closeAddPicker}
					onQueryChange={setAddPickerQuery}
					onSelect={selectProviderFromPicker}
				/>
			) : editingUnconfiguredProvider && isOAuthProvider(editingUnconfiguredProvider) ? (
				<AddProviderOAuthPanel
					key={editingUnconfiguredProvider.id}
					provider={editingUnconfiguredProvider}
					onBack={openAddPicker}
				/>
			) : editingUnconfiguredProvider ? (
				<AddProviderEditorPanel
					provider={editingUnconfiguredProvider}
					form={form}
					actions={actions}
					isPending={isPending || busy}
					onBack={openAddPicker}
					onCancel={closeEditor}
					onSave={() => {
						if (editingProvider) void handleSave(editingProvider);
					}}
				/>
			) : (
				<div className="flex flex-col gap-3">
					<div className="flex items-center gap-2">
						<InputGroup className="flex-1">
							<InputGroupAddon align="inline-start">
								<Search />
							</InputGroupAddon>
							<InputGroupInput
								type="text"
								placeholder="Search credentials…"
								value={searchQuery}
								onChange={(event) => setSearchQuery(event.target.value)}
								aria-label="Search credentials"
								disabled={isLoading || activeProviders.length === 0}
							/>
						</InputGroup>
						<Button
							type="button"
							variant="outline"
							size="compact"
							disabled={isLoading || credentialProviders.length === 0}
							onClick={openAddPicker}
						>
							<Plus data-icon="inline-start" />
							Add provider
						</Button>
					</div>

					{isLoading ? (
						<div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
							<Spinner className="size-3" />
							<span>Loading…</span>
						</div>
					) : activeProviders.length === 0 ? (
						<div className="flex flex-col items-center gap-3 py-8">
							<p className="text-center text-xs text-pretty text-muted-foreground">No providers configured</p>
							<Button
								type="button"
								variant="outline"
								size="compact"
								disabled={credentialProviders.length === 0}
								onClick={openAddPicker}
							>
								<Plus data-icon="inline-start" />
								Add provider
							</Button>
						</div>
					) : filteredActiveProviders.length === 0 ? (
						<p className="py-6 text-center text-xs text-pretty text-muted-foreground">
							No matching providers found.
						</p>
					) : (
						<ActiveProviderList
							providers={filteredActiveProviders}
							editingProvider={editingProvider}
							form={form}
							operation={operation}
							actions={actions}
							onEdit={openEditor}
							onCancelEdit={closeEditor}
							onSave={(providerId) => void handleSave(providerId)}
							onRemove={setConfirmRemoveProvider}
						/>
					)}
				</div>
			)}

			<RemoveProviderConfirmDialog
				confirmRemoveProvider={confirmRemoveProvider}
				isPending={isPending || busy}
				onClose={() => setConfirmRemoveProvider(null)}
				onConfirm={(provider) => {
					void handleRemove(provider);
				}}
			/>
		</SettingsPane>
	);
}

function ActiveProviderList({
	providers,
	editingProvider,
	form,
	operation,
	actions,
	onEdit,
	onCancelEdit,
	onSave,
	onRemove,
}: {
	providers: Array<ChatProviderInfo>;
	editingProvider: string | null;
	form: ProviderCredentialForm;
	operation: ProviderOperationState;
	actions: ProviderCredentialActions;
	onEdit: (providerId: string) => void;
	onCancelEdit: () => void;
	onSave: (providerId: string) => void;
	onRemove: (provider: ChatProviderInfo) => void;
}) {
	const { api } = form;
	const { isPending, canRemove } = operation;

	return (
		<CardGroup orientation="inline">
			{providers.map((provider) => {
				const isEditing = editingProvider === provider.id;
				const isCustom = isCustomProviderId(provider.id);
				const meta =
					PROVIDER_METADATA[provider.id] ?? PROVIDER_METADATA[isCustom ? "custom" : "openai-chat-completions"];
				const openAiChat = isOccProviderId(provider.id);
				const oauthOnly = isOAuthProvider(provider);
				const oauthAvailable = supportsOAuth(provider);
				const subtitle = oauthOnly
					? "OAuth sign-in"
					: oauthAvailable
						? "API key or OAuth"
						: isCustom
							? "Custom provider · API key + base URL + models"
							: openAiChat
								? "OpenAI-compatible · API key + base URL + model name"
								: provider.envVarName;

				return (
					<Card
						key={provider.id}
						className={isEditing ? "flex-wrap" : undefined}
						disabled={isPending}
						label={provider.name}
						onClick={isEditing ? undefined : () => onEdit(provider.id)}
					>
						<ProviderCardMedia provider={provider.id} api={provider.api} />
						<CardHeader>
							<CardTitle className="truncate">{provider.name}</CardTitle>
							{subtitle ? <CardDescription className="truncate">{subtitle}</CardDescription> : null}
						</CardHeader>
						<CardFooter>
							<CardButton
								icon={Trash2}
								disabled={isPending || !canRemove}
								aria-label={`Remove ${provider.name}`}
								onClick={() => onRemove(provider)}
							>
								Remove
							</CardButton>
							<CardButton
								icon={isEditing ? undefined : Pencil}
								disabled={isPending}
								onClick={() => {
									if (isEditing) {
										onCancelEdit();
										return;
									}
									onEdit(provider.id);
								}}
							>
								{isEditing ? "Cancel" : "Update"}
							</CardButton>
						</CardFooter>
						{isEditing ? (
							<CardContent className="basis-full px-4 pb-3">
								<div className="flex flex-col gap-2 border-t border-border/30 pt-2.5">
									{oauthOnly ? (
										<ProviderOAuthTerminalFallback provider={provider} />
									) : (
										<>
											<ProviderCredentialFields
												form={form}
												actions={actions}
												isCustom={isCustom}
												openAiChat={openAiChat}
												placeholder={meta.placeholder}
												apiOverride={provider.api ?? api}
												canEditDisplayName={isCustom || provider.providerFamily !== undefined}
											/>

											<Alert className="px-3 py-2">
												<Info />
												<AlertDescription className="text-xs text-pretty">{meta.help}</AlertDescription>
											</Alert>

											<div className="flex items-center justify-end">
												<Button
													type="button"
													size="compact"
													disabled={isPending || !form.canSave}
													onClick={() => onSave(provider.id)}
												>
													{isPending ? <Spinner data-icon="inline-start" /> : null}
													Save
												</Button>
											</div>
											{oauthAvailable ? <ProviderOAuthTerminalFallback provider={provider} /> : null}
										</>
									)}
								</div>
							</CardContent>
						) : null}
					</Card>
				);
			})}
		</CardGroup>
	);
}
