import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ResourcesSection } from "@/features/settings/components/resources-section";

it("keeps path configuration available and distinguishes discovery from loaded skills", async () => {
	const refresh = vi.fn();
	render(
		<ResourcesSection
			onRefresh={refresh}
			draft={null}
			onEnableSkillCommandsChange={vi.fn()}
			onSkillsChange={vi.fn()}
			onRevert={vi.fn()}
			onSave={vi.fn()}
			resourceDirty={false}
			saving={false}
			settingsLoading={false}
			resources={{
				snapshotState: "available",
				skills: [
					{
						name: "Loaded skill",
						description: "A loaded skill description",
						path: "/project/skills/loaded/SKILL.md",
						scope: "project",
						origin: "top-level",
						discoverySource: "daemon",
						loadedInSession: true,
					},
					{
						name: "Discovered skill",
						description: "A discovered skill description",
						path: "/user/skills/discovered/SKILL.md",
						scope: "user",
						discoverySource: "legacy-discovery",
					},
				],
				prompts: [],
				packages: [],
				extensions: [],
				themes: [],
				agentsFiles: [],
				diagnostics: [],
			}}
		/>,
	);
	expect(screen.getByText("Additional skill paths")).toBeTruthy();
	fireEvent.click(screen.getByRole("button", { name: "Refresh discovered skills" }));
	expect(refresh).toHaveBeenCalledOnce();
	expect(screen.getByRole("button", { name: "Preview skill Loaded skill" })).toBeTruthy();
	fireEvent.change(screen.getByLabelText("Search discovered skills"), { target: { value: "Discovered skill" } });
	expect(screen.queryByText("Loaded skill")).toBeNull();
	const trigger = screen.getByRole("button", { name: "Preview skill Discovered skill" });
	trigger.focus();
	fireEvent.click(trigger, { detail: 0 });
	const preview = within(await screen.findByRole("dialog", { name: "Discovered skill" }));
	expect(preview.getByText("Configuration discovery")).toBeTruthy();
	expect(preview.getByText("/user/skills/discovered/SKILL.md")).toBeTruthy();
	fireEvent.keyDown(document.activeElement!, { key: "Escape" });
	await waitFor(() => expect(document.activeElement).toBe(trigger));
});
