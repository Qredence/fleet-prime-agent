import { RightPanelIdSchema } from "@prime-agent/web-protocol/fleet-contract";
import { describe, expect, it } from "vitest";
import { RIGHT_PANEL_REGISTRY } from "@/components/layout/right-panel-registry";
import { isWorkspacePanelId, isWorkspaceTab, RIGHT_PANEL_IDS, WORKSPACE_TABS } from "@/lib/layout/right-panel-ids";

describe("workspace URL panel ids", () => {
	it("accepts every protocol panel id", () => {
		expect([...RIGHT_PANEL_IDS]).toEqual([...RightPanelIdSchema.options]);
	});

	it("covers every registered panel", () => {
		expect([...RIGHT_PANEL_IDS].sort()).toEqual(Object.keys(RIGHT_PANEL_REGISTRY).sort());
	});

	it("has no duplicates", () => {
		expect(new Set(RIGHT_PANEL_IDS).size).toBe(RIGHT_PANEL_IDS.length);
	});

	it("recognizes known panel ids and rejects everything else", () => {
		for (const panel of RIGHT_PANEL_IDS) {
			expect(isWorkspacePanelId(panel)).toBe(true);
		}
		expect(isWorkspacePanelId("main")).toBe(false);
		expect(isWorkspacePanelId("")).toBe(false);
		expect(isWorkspacePanelId(null)).toBe(false);
		expect(isWorkspacePanelId(undefined)).toBe(false);
		expect(isWorkspacePanelId(7)).toBe(false);
	});
});

describe("workspace URL tabs", () => {
	it("has no duplicates", () => {
		expect(new Set(WORKSPACE_TABS).size).toBe(WORKSPACE_TABS.length);
	});

	it("keeps the main tab addressable", () => {
		expect(WORKSPACE_TABS).toContain("main");
	});

	it("recognizes known tabs and rejects everything else", () => {
		for (const tab of WORKSPACE_TABS) {
			expect(isWorkspaceTab(tab)).toBe(true);
		}
		expect(isWorkspaceTab("resources")).toBe(false);
		expect(isWorkspaceTab("")).toBe(false);
		expect(isWorkspaceTab(undefined)).toBe(false);
	});
});
