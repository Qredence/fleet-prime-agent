import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AISidebar } from "@/features/sessions/components/session-sidebar/resource-tree";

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

describe("AISidebar session links", () => {
	const linkedItems = [{ id: "sess-a", label: "Alpha", kind: "file" as const, href: "/p/proj-1/s/sess-a" }];

	function link(): HTMLAnchorElement {
		const element = document.querySelector<HTMLAnchorElement>('[data-sidebar-resource-link="sess-a"]');
		if (!element) throw new Error("session link not rendered");
		return element;
	}

	it("renders a real anchor so copy-link and open-in-new-tab address the session", () => {
		render(<AISidebar ariaLabel="Sessions" hideActions items={linkedItems} />);

		expect(link().getAttribute("href")).toBe("/p/proj-1/s/sess-a");
		// The tree owns focus; a focusable anchor would break arrow-key navigation.
		expect(link().getAttribute("tabindex")).toBe("-1");
	});

	it("routes a plain left click in-app instead of reloading", () => {
		const onActiveChange = vi.fn();
		render(
			<AISidebar
				activeId="sess-a"
				ariaLabel="Sessions"
				hideActions
				items={linkedItems}
				onActiveChange={onActiveChange}
			/>,
		);

		const notPrevented = fireEvent.click(link(), { button: 0 });

		expect(onActiveChange).toHaveBeenCalledWith("sess-a");
		expect(notPrevented).toBe(false);
		expect(link().getAttribute("aria-current")).toBe("page");
	});

	it("leaves modified and middle clicks to the browser", () => {
		const onActiveChange = vi.fn();
		render(<AISidebar ariaLabel="Sessions" hideActions items={linkedItems} onActiveChange={onActiveChange} />);

		for (const init of [{ button: 1 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
			expect(fireEvent.click(link(), init)).toBe(true);
		}

		expect(onActiveChange).not.toHaveBeenCalled();
	});

	it("still starts rename on double click", () => {
		render(
			<AISidebar
				ariaLabel="Sessions"
				items={linkedItems}
				onRename={vi.fn()}
				renderMenu={() => null}
				renderSecondaryAction={() => null}
			/>,
		);

		fireEvent.doubleClick(link());

		expect(screen.getByRole("textbox")).toBeTruthy();
	});
});
