import type { ChatPiSettings, ChatResourcesResponse } from "@prime-agent/web-protocol/chat-protocol";
import { RefreshCw, Search, Sparkles } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardFooter, CardGroup, CardHeader, CardMedia, CardTitle } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useSettingsDraftState } from "@/features/settings/components/use-settings-draft-state";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { CatalogValueList } from "@/features/settings/components/lists";
import { SettingsCommitActions } from "@/features/settings/components/settings-pane";
import { SectionPanel as SettingsPane } from "@/components/ui/section-panel";
import { SettingsRow } from "@/features/settings/components/settings-row";
import { Switch } from "@/components/ui/switch";

type DiscoveredSkill = NonNullable<ChatResourcesResponse["skills"]>[number];

function DiscoveredSkillCard({ onPreview, skill }: { onPreview: () => void; skill: DiscoveredSkill }) {
	return (
		<Card label={`Preview skill ${skill.name}`} onClick={onPreview}>
			<CardMedia icon={Sparkles} />
			<CardHeader>
				<CardTitle className="truncate">{skill.name}</CardTitle>
				{skill.description ? <CardDescription className="line-clamp-2">{skill.description}</CardDescription> : null}
			</CardHeader>
			<CardFooter>
				<span aria-hidden="true" className="text-xs text-muted-foreground">
					Preview
				</span>
			</CardFooter>
		</Card>
	);
}

function SkillPreview({ skill }: { skill: DiscoveredSkill }) {
	const scope =
		skill.scope === "user"
			? "User account"
			: skill.scope === "project"
				? "Project"
				: skill.scope === "temporary"
					? "Temporary"
					: "Scope unavailable";
	const origin = skill.origin === "package" ? "Package" : skill.origin === "top-level" ? "Directory" : undefined;
	return (
		<>
			<DialogHeader>
				<DialogTitle className="break-words">{skill.name}</DialogTitle>
				<DialogDescription className="whitespace-pre-wrap break-words">
					{skill.description || "No description available."}
				</DialogDescription>
			</DialogHeader>
			<dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm [&_dt]:text-muted-foreground">
				<dt>Status</dt>
				<dd>{skill.loadedInSession ? "Loaded in session · Daemon snapshot" : "Configuration discovery"}</dd>
				<dt>Scope</dt>
				<dd>{scope}</dd>
				<dt>Source</dt>
				<dd className="break-words">{[origin, skill.source].filter(Boolean).join(" · ") || "Unavailable"}</dd>
				<dt>Path</dt>
				<dd className="break-all">{skill.path ?? "Path unavailable"}</dd>
			</dl>
		</>
	);
}

export function ResourcesSection({
	resourcesLoading,
	resourcesError,
	onRefresh,
	draft,
	onEnableSkillCommandsChange,
	onSkillsChange,
	onRevert,
	onSave,
	resourceDirty,
	resources,
	saving,
	settingsLoading,
}: {
	resourcesLoading?: boolean;
	resourcesError?: Error | null;
	onRefresh?: () => void;
	draft: ChatPiSettings | null;
	onEnableSkillCommandsChange: (enabled: boolean) => void;
	onSkillsChange: (skills: string[]) => void;
	onRevert: () => void;
	onSave: () => void;
	resourceDirty: boolean;
	resources: ChatResourcesResponse | null;
	saving: boolean;
	settingsLoading: boolean;
}) {
	const localDrafts = useSettingsDraftState();
	const [skillSearch, setSkillSearch] = useState("");
	const [previewSkill, setPreviewSkill] = useState<DiscoveredSkill | null>(null);
	const visibleSkills = (resources?.skills ?? []).filter((skill) =>
		`${skill.name} ${skill.description ?? ""} ${skill.path ?? ""} ${skill.scope ?? ""} ${skill.source ?? ""}`
			.toLowerCase()
			.includes(skillSearch.toLowerCase()),
	);
	const disabled = !draft || settingsLoading;
	return (
		<SettingsPane
			title="Skills"
			actions={
				<SettingsCommitActions
					dirty={resourceDirty}
					saveDisabled={localDrafts.dirtySections.includes("skills")}
					disabled={disabled}
					onRevert={onRevert}
					onSave={onSave}
					saving={saving}
				/>
			}
		>
			<ResourceGroup label="Discovered skills" count={visibleSkills.length}>
				<div className="flex flex-wrap items-center gap-2">
					<InputGroup className="flex-1 basis-48">
						<InputGroupAddon align="inline-start">
							<Search />
						</InputGroupAddon>
						<InputGroupInput
							aria-label="Search discovered skills"
							placeholder="Search discovered skills…"
							value={skillSearch}
							onChange={(event) => setSkillSearch(event.target.value)}
						/>
					</InputGroup>
					<Button
						variant="outline"
						size="compact"
						leadingIcon={RefreshCw}
						aria-label="Refresh discovered skills"
						disabled={resourcesLoading || !onRefresh}
						onClick={onRefresh}
					>
						Refresh
					</Button>
				</div>
				{resourcesError ? (
					<Alert variant="destructive">
						<AlertDescription>Could not load skill discovery. Refresh to try again.</AlertDescription>
					</Alert>
				) : null}
				{resourcesLoading ? <Skeleton className="h-12 w-full" aria-label="Loading skills" /> : null}
				<Collapsible>
					<CollapsibleTrigger render={<Button variant="ghost" size="compact" />}>
						Discovery details{resources?.diagnostics.length ? ` (${resources.diagnostics.length})` : ""}
					</CollapsibleTrigger>
					<CollapsibleContent className="space-y-2 p-2 text-xs text-muted-foreground">
						<p>
							{resources?.snapshotState === "available"
								? "Loaded in session means the active session reported the skill. Other results come from configuration discovery."
								: resources?.snapshotState === "empty"
									? "The session has not reported any loaded skills. Results come from configuration discovery."
									: "Session loading status is unavailable. Results come from configuration discovery."}
						</p>
						{resources?.diagnostics.length ? (
							<ul className="list-disc space-y-1 pl-5">
								{resources.diagnostics.map((message, index) => (
									<li key={`${index}:${message}`}>{message}</li>
								))}
							</ul>
						) : null}
					</CollapsibleContent>
				</Collapsible>
				{visibleSkills.length > 0 ? (
					<CardGroup orientation="inline">
						{visibleSkills.map((skill) => (
							<DiscoveredSkillCard
								key={skill.path ?? skill.name}
								skill={skill}
								onPreview={() => setPreviewSkill(skill)}
							/>
						))}
					</CardGroup>
				) : null}
				{visibleSkills.length === 0 && !resourcesLoading && !resourcesError ? (
					<p className="text-sm text-muted-foreground">
						{skillSearch ? "No matching discovered skills." : "No discovered skill metadata is available."}
					</p>
				) : null}
			</ResourceGroup>
			<section aria-label="Skill settings" className="flex flex-col gap-3 border-t border-border pt-3">
				<h3 className="text-sm font-medium">Skill settings</h3>
				<SettingsRow label="Skill slash commands">
					<Switch
						aria-label="Skill slash commands"
						checked={draft?.enableSkillCommands ?? true}
						disabled={!draft}
						onCheckedChange={onEnableSkillCommandsChange}
					/>
				</SettingsRow>
				<ResourceGroup label="Additional skill paths" count={draft?.skills.length ?? 0}>
					<p className="text-xs text-muted-foreground">Removing a path doesn’t uninstall the skill.</p>
					<CatalogValueList
						sectionId="skills"
						addLabel="Add skill"
						catalog={resources?.skills ?? []}
						placeholder="../agent-workspace/pi/skills"
						values={draft?.skills ?? []}
						onChange={onSkillsChange}
					/>
				</ResourceGroup>
			</section>
			<Dialog open={previewSkill !== null} onOpenChange={(open) => !open && setPreviewSkill(null)}>
				<DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
					{previewSkill ? <SkillPreview skill={previewSkill} /> : null}
				</DialogContent>
			</Dialog>
		</SettingsPane>
	);
}

function ResourceGroup({ children, count, label }: { children: ReactNode; count: number; label: string }) {
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-baseline justify-between gap-2 px-1">
				<p className="text-xs font-medium text-muted-foreground">{label}</p>
				<p className="text-xs text-muted-foreground tabular-nums">{count === 1 ? "1 item" : `${count} items`}</p>
			</div>
			{children}
		</div>
	);
}
