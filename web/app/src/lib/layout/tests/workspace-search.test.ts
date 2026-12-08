import { describe, expect, it } from "vitest";
import { RIGHT_PANEL_IDS } from "@/lib/layout/right-panel-ids";
import { workspaceSearchSchema } from "@/lib/layout/workspace-search";

describe("workspace search schema", () => {
	it("defaults to no panel or tab", () => {
		expect(workspaceSearchSchema.parse({})).toEqual({});
	});

	it("accepts every panel id", () => {
		for (const panel of RIGHT_PANEL_IDS) {
			expect(workspaceSearchSchema.parse({ panel })).toEqual({ panel });
		}
	});

	it("accepts a panel and a tab together", () => {
		expect(workspaceSearchSchema.parse({ panel: "workspace", tab: "artifacts" })).toEqual({
			panel: "workspace",
			tab: "artifacts",
		});
	});

	it("drops unknown values instead of failing the navigation", () => {
		expect(workspaceSearchSchema.parse({ panel: "nope", tab: "nope" })).toEqual({
			panel: undefined,
			tab: undefined,
		});
	});

	it("drops only the invalid half of a search", () => {
		expect(workspaceSearchSchema.parse({ panel: "resources", tab: "nope" })).toEqual({
			panel: "resources",
			tab: undefined,
		});
	});

	it("drops non-string values", () => {
		expect(workspaceSearchSchema.parse({ panel: ["resources"], tab: 42 })).toEqual({
			panel: undefined,
			tab: undefined,
		});
	});

	it("ignores unrelated search params", () => {
		expect(workspaceSearchSchema.parse({ panel: "repl", unrelated: "x" })).toEqual({
			panel: "repl",
		});
	});
});
