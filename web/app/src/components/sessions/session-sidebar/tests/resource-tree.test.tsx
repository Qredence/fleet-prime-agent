import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AISidebar } from "@/components/sessions/session-sidebar/resource-tree";

const closedFolder = {
	id: "folder",
	label: "Closed",
	kind: "folder" as const,
	expandable: false,
	children: [{ id: "file", label: "Secret", kind: "file" as const }],
};

describe("AISidebar", () => {
	it("keeps a non-expandable folder closed even when its id is expanded", () => {
		render(<AISidebar ariaLabel="Files" expandedIds={["folder"]} hideActions items={[closedFolder]} />);

		expect(screen.getByText("Closed")).toBeTruthy();
		expect(screen.queryByText("Secret")).toBeNull();
	});

	it("shows children of an expanded folder when expandable is omitted", () => {
		render(
			<AISidebar
				ariaLabel="Files"
				expandedIds={["folder"]}
				hideActions
				items={[{ ...closedFolder, expandable: undefined }]}
			/>,
		);

		expect(screen.getByText("Secret")).toBeTruthy();
	});
});
