import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

describe("CollapsibleContent", () => {
	it("keeps closed content mounted for find-in-page", () => {
		const { container } = render(
			<Collapsible>
				<CollapsibleTrigger>Details</CollapsibleTrigger>
				<CollapsibleContent>Secret body</CollapsibleContent>
			</Collapsible>,
		);

		const panel = container.querySelector("[data-slot=collapsible-content]");
		expect(panel?.getAttribute("hidden")).toBe("until-found");
		expect(panel?.textContent).toContain("Secret body");
	});
});
