import type { WorkspaceFileResponse, WorkspaceTreeResponse } from "@prime-agent/web-protocol/chat-protocol";
import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	WORKSPACE_PREVIEW_TIMEOUT_MS,
	WorkspacePanelContent,
	type WorkspacePanelContentProps,
} from "@/features/workspace/components/workspace-panel";
import { resolveWorkspacePanelTarget } from "@/features/workspace/lib/workspace-path-nav";

const workspace: WorkspaceTreeResponse = {
	root: "/workspace/prime-agent",
	nodes: [
		{
			name: "docs",
			path: "docs",
			type: "directory",
			children: [
				{
					name: "README.md",
					path: "docs/README.md",
					type: "file",
				},
				{
					name: "guides",
					path: "docs/guides",
					type: "directory",
					children: [
						{
							name: "intro.md",
							path: "docs/guides/intro.md",
							type: "file",
						},
					],
				},
			],
		},
		{
			name: "artifacts",
			path: "artifacts",
			type: "directory",
			children: [
				{
					name: "trace.md",
					path: "artifacts/trace.md",
					type: "file",
				},
			],
		},
		{
			name: "notes.md",
			path: "notes.md",
			type: "file",
		},
	],
	diagnostics: [],
};

function fileResponse(path: string): WorkspaceFileResponse {
	return {
		path,
		name: path.split("/").at(-1) ?? path,
		content: "# Preview\n\nPreview body",
		mediaType: "text/markdown",
		status: "ok",
	};
}

function renderPanel(overrides: Partial<WorkspacePanelContentProps> = {}) {
	const loadWorkspaceFile = overrides.loadWorkspaceFile ?? vi.fn(async (path: string) => fileResponse(path));

	return {
		loadWorkspaceFile,
		...render(
			<WorkspacePanelContent
				error={null}
				loading={false}
				workspace={workspace}
				{...overrides}
				loadWorkspaceFile={loadWorkspaceFile}
			/>,
		),
	};
}

function setWorkspaceSplitMetrics(containerWidth: number) {
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		value: (query: string) => ({
			matches: true,
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(),
		}),
	});
	Object.defineProperty(HTMLElement.prototype, "clientWidth", {
		configurable: true,
		get: () => containerWidth,
	});
}

beforeEach(() => {
	window.localStorage.clear();
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		value: (query: string) => ({
			matches: false,
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn(),
		}),
	});
	Object.defineProperty(Element.prototype, "scrollIntoView", {
		configurable: true,
		value: vi.fn(),
	});
});

afterEach(() => {
	Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
	vi.useRealTimers();
});

describe("WorkspacePanelContent file tree", () => {
	it.each(["agent-workspace/artifacts/trace.md", "artifacts/trace.md", "/workspace/artifacts/trace.md"])(
		"routes workspace artifact path %s to the Workspace panel",
		(path) => {
			expect(resolveWorkspacePanelTarget(path)).toEqual({
				panel: "workspace",
				path: "agent-workspace/artifacts/trace.md",
			});
		},
	);

	it("renders a semantic nested tree with collapsed folders", () => {
		const { getByRole, queryByRole } = renderPanel();

		expect(getByRole("tree", { name: "Workspace files" })).toBeTruthy();
		const docs = getByRole("treeitem", { name: "docs" });
		expect(docs.getAttribute("aria-level")).toBe("1");
		expect(docs.getAttribute("aria-expanded")).toBe("false");
		expect(queryByRole("treeitem", { name: "README.md" })).toBeNull();
		expect(getByRole("treeitem", { name: "notes.md" })).toBeTruthy();
	});

	it("resizes the workspace tree from the keyboard without intercepting browser shortcuts", () => {
		setWorkspaceSplitMetrics(800);
		const { getByTestId } = renderPanel();
		const handle = getByTestId("workspace-tree-resize-handle");

		expect(handle.classList.contains("hidden")).toBe(false);
		expect(handle.getAttribute("aria-valuenow")).toBe("200");
		fireEvent.keyDown(handle, { key: "ArrowLeft" });
		expect(handle.getAttribute("aria-valuenow")).toBe("210");
		fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true });
		expect(handle.getAttribute("aria-valuenow")).toBe("170");

		for (const modifier of ["altKey", "ctrlKey", "metaKey"] as const) {
			fireEvent.keyDown(handle, { key: "ArrowLeft", [modifier]: true });
			expect(handle.getAttribute("aria-valuenow")).toBe("170");
		}
	});

	it("keeps the workspace stacked when its container is narrower than the split breakpoint", () => {
		setWorkspaceSplitMetrics(500);
		const { getByTestId } = renderPanel();
		const handle = getByTestId("workspace-tree-resize-handle");
		const container = handle.parentElement;

		expect(handle.classList.contains("hidden")).toBe(true);
		expect(container?.style.gridTemplateColumns).toBe("");
		fireEvent.keyDown(handle, { key: "ArrowLeft" });
		expect(handle.getAttribute("aria-valuenow")).toBe("200");
	});

	it("expands folders without selecting them", () => {
		const onSelectedPathChange = vi.fn();
		const { getByRole, queryByRole } = renderPanel({
			onSelectedPathChange,
			selectedPath: null,
		});
		const docs = getByRole("treeitem", { name: "docs" });

		fireEvent.click(docs);

		expect(docs.getAttribute("aria-expanded")).toBe("true");
		expect(docs.getAttribute("aria-selected")).toBe("false");
		expect(onSelectedPathChange).not.toHaveBeenCalled();
		expect(queryByRole("treeitem", { name: "README.md" })).toBeTruthy();

		const guides = getByRole("treeitem", { name: "guides" });
		fireEvent.click(guides);

		expect(guides.getAttribute("aria-expanded")).toBe("true");
		expect(guides.getAttribute("aria-selected")).toBe("false");
		expect(queryByRole("treeitem", { name: "intro.md" })).toBeTruthy();
		expect(onSelectedPathChange).not.toHaveBeenCalled();

		fireEvent.click(docs);
		expect(docs.getAttribute("aria-expanded")).toBe("false");
		expect(onSelectedPathChange).not.toHaveBeenCalled();
	});

	it("does not make folders without loaded children expandable", () => {
		const workspaceWithCappedFolder = {
			...workspace,
			nodes: [
				...workspace.nodes,
				{
					name: "capped",
					path: "deep/capped",
					type: "directory" as const,
				},
			],
		};
		const { getByRole } = renderPanel({ workspace: workspaceWithCappedFolder });
		const capped = getByRole("treeitem", { name: "capped" });

		expect(capped.getAttribute("aria-expanded")).toBeNull();
		fireEvent.click(capped);
		fireEvent.keyDown(capped, { key: "Enter" });
		expect(capped.getAttribute("aria-expanded")).toBeNull();
	});

	it("selects files and renders their Markdown preview", async () => {
		const loadWorkspaceFile = vi.fn(async (path: string) => fileResponse(path));
		const { getByRole, getByTestId, getByText } = renderPanel({ loadWorkspaceFile });

		fireEvent.click(getByRole("treeitem", { name: "docs" }));
		const readme = getByRole("treeitem", { name: "README.md" });
		fireEvent.click(readme);

		await waitFor(() => expect(loadWorkspaceFile).toHaveBeenCalledWith("docs/README.md", expect.any(AbortSignal)));
		// Markdown loads lazily; allow cold imports during the full parallel workspace suite.
		await waitFor(() => expect(getByText("Preview body", { exact: true })).toBeTruthy(), { timeout: 5000 });
		expect(readme.getAttribute("aria-selected")).toBe("true");
		expect(getByTestId("workspace-preview").textContent).toContain("README.md");
	});

	it("keeps workspace artifact files accessible in the main tree", async () => {
		const loadWorkspaceFile = vi.fn(async (path: string) => fileResponse(path));
		const { getByRole, getByTestId } = renderPanel({ loadWorkspaceFile });
		const tree = getByRole("tree", { name: "Workspace files" });
		const artifacts = within(tree).getByRole("treeitem", { name: "artifacts" });

		fireEvent.click(artifacts);
		const trace = within(tree).getByRole("treeitem", { name: "trace.md" });
		fireEvent.click(trace);

		await waitFor(() =>
			expect(loadWorkspaceFile).toHaveBeenCalledWith("artifacts/trace.md", expect.any(AbortSignal)),
		);
		await waitFor(() => expect(getByTestId("workspace-preview").textContent).toContain("trace.md"));
	});

	it("supports tree keyboard navigation and file activation", async () => {
		const loadWorkspaceFile = vi.fn(async (path: string) => fileResponse(path));
		const { getByRole, queryByRole } = renderPanel({ loadWorkspaceFile });
		const docs = getByRole("treeitem", { name: "docs" });
		docs.focus();

		fireEvent.keyDown(docs, { key: "ArrowRight" });
		const readme = getByRole("treeitem", { name: "README.md" });
		expect(docs.getAttribute("aria-expanded")).toBe("true");

		fireEvent.keyDown(docs, { key: "ArrowDown" });
		expect(document.activeElement).toBe(readme);
		fireEvent.keyDown(readme, { key: "ArrowUp" });
		expect(document.activeElement).toBe(docs);
		fireEvent.keyDown(docs, { key: "ArrowRight" });
		expect(document.activeElement).toBe(readme);
		fireEvent.keyDown(readme, { key: "ArrowLeft" });
		expect(document.activeElement).toBe(docs);

		fireEvent.keyDown(docs, { key: " " });
		expect(docs.getAttribute("aria-expanded")).toBe("false");
		expect(queryByRole("treeitem", { name: "README.md" })).toBeNull();

		fireEvent.keyDown(docs, { key: "ArrowRight" });
		fireEvent.keyDown(docs, { key: "ArrowRight" });
		const reopenedReadme = getByRole("treeitem", { name: "README.md" });
		expect(document.activeElement).toBe(reopenedReadme);
		fireEvent.keyDown(reopenedReadme, { key: "Enter" });

		await waitFor(() => expect(loadWorkspaceFile).toHaveBeenCalledWith("docs/README.md", expect.any(AbortSignal)));
	});

	it("renders scoped artifact trees without leaking sibling paths", () => {
		const { getByRole, queryByRole } = renderPanel({
			scopeLabel: "artifacts",
			scopePath: "artifacts",
		});

		expect(getByRole("tree", { name: "Files in artifacts" })).toBeTruthy();
		expect(getByRole("treeitem", { name: "trace.md" })).toBeTruthy();
		expect(queryByRole("treeitem", { name: "docs" })).toBeNull();
	});

	it("preserves workspace error, loading, and empty states", () => {
		const errorView = renderPanel({ error: new Error("read failed") });
		expect(errorView.getByText("Unable to load workspace")).toBeTruthy();
		expect(errorView.getByText("read failed")).toBeTruthy();
		errorView.unmount();

		const loadingView = renderPanel({ loading: true, workspace: null });
		expect(loadingView.container.querySelector('[data-slot="skeleton"]')).toBeTruthy();
		loadingView.unmount();

		const emptyView = renderPanel({ workspace: null });
		expect(emptyView.getByText("Workspace unavailable")).toBeTruthy();
	});

	it("shows a pending skeleton then README Markdown when the preview succeeds", async () => {
		let resolvePreview: ((value: WorkspaceFileResponse) => void) | undefined;
		const loadWorkspaceFile = vi.fn(
			() =>
				new Promise<WorkspaceFileResponse>((resolve) => {
					resolvePreview = resolve;
				}),
		);
		const { getByTestId, getByText, queryByText } = renderPanel({
			loadWorkspaceFile,
			onSelectedPathChange: vi.fn(),
			selectedPath: "docs/README.md",
		});

		await waitFor(() => expect(loadWorkspaceFile).toHaveBeenCalledWith("docs/README.md", expect.any(AbortSignal)));
		expect(getByTestId("workspace-preview").querySelector('[data-slot="skeleton"]')).toBeTruthy();
		expect(queryByText("Preview body", { exact: true })).toBeNull();

		resolvePreview?.(fileResponse("docs/README.md"));
		// Markdown loads lazily; allow cold imports during the full parallel workspace suite.
		await waitFor(() => expect(getByText("Preview body", { exact: true })).toBeTruthy(), { timeout: 5000 });
		expect(getByTestId("workspace-preview").querySelector('[data-slot="skeleton"]')).toBeNull();
		expect(getByTestId("workspace-preview").textContent).toContain("README.md");
	});

	it("reloads the preview when the workspace tree refreshes with the same file selected", async () => {
		const loadWorkspaceFile = vi.fn(async (path: string) => fileResponse(path));
		const { getByText, getByRole, queryByRole, rerender } = renderPanel({
			loadWorkspaceFile,
			onSelectedPathChange: vi.fn(),
			selectedPath: "docs/README.md",
		});

		await waitFor(() => expect(loadWorkspaceFile).toHaveBeenCalledTimes(1));
		// Markdown loads lazily; allow cold imports during the full parallel workspace suite.
		await waitFor(() => expect(getByText("Preview body", { exact: true })).toBeTruthy(), { timeout: 5000 });

		const refreshedWorkspace: WorkspaceTreeResponse = {
			...workspace,
			diagnostics: ["refreshed"],
		};

		rerender(
			<WorkspacePanelContent
				error={null}
				loading={false}
				workspace={refreshedWorkspace}
				loadWorkspaceFile={loadWorkspaceFile}
				onSelectedPathChange={vi.fn()}
				selectedPath="docs/README.md"
			/>,
		);

		await waitFor(() => expect(loadWorkspaceFile).toHaveBeenCalledTimes(2));
		expect(loadWorkspaceFile).toHaveBeenLastCalledWith("docs/README.md", expect.any(AbortSignal));
		expect(getByRole("treeitem", { name: "notes.md" })).toBeTruthy();
		expect(queryByRole("region", { name: "Diagnostics resources" })).toBeNull();
	});

	it("shows an error instead of a skeleton when the preview request is rejected", async () => {
		const loadWorkspaceFile = vi.fn(async () => {
			throw new Error("file missing");
		});
		const { getByTestId, getByText } = renderPanel({
			loadWorkspaceFile,
			onSelectedPathChange: vi.fn(),
			selectedPath: "docs/README.md",
		});

		await waitFor(() => expect(getByText("Unable to load preview")).toBeTruthy());
		expect(getByText("file missing")).toBeTruthy();
		expect(getByTestId("workspace-preview").querySelector('[data-slot="skeleton"]')).toBeNull();
	});

	it("times out a hung preview instead of leaving an infinite skeleton", async () => {
		vi.useFakeTimers();
		const loadWorkspaceFile = vi.fn(
			(_path: string, _signal?: AbortSignal) => new Promise<WorkspaceFileResponse>(() => undefined),
		);
		const { getByTestId, getByText } = renderPanel({
			loadWorkspaceFile,
			onSelectedPathChange: vi.fn(),
			selectedPath: "docs/README.md",
		});

		const signal = loadWorkspaceFile.mock.calls[0]?.[1];
		expect(signal).toBeInstanceOf(AbortSignal);
		expect(signal?.aborted).toBe(false);
		expect(getByTestId("workspace-preview").querySelector('[data-slot="skeleton"]')).toBeTruthy();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(WORKSPACE_PREVIEW_TIMEOUT_MS);
		});
		expect(signal?.aborted).toBe(true);
		expect(getByText("Unable to load preview")).toBeTruthy();
		expect(getByText("Preview timed out")).toBeTruthy();
		expect(getByTestId("workspace-preview").querySelector('[data-slot="skeleton"]')).toBeNull();
	});

	it("aborts a pending preview when the effect cleans up", () => {
		const loadWorkspaceFile = vi.fn(
			(_path: string, _signal?: AbortSignal) => new Promise<WorkspaceFileResponse>(() => undefined),
		);
		const { unmount } = renderPanel({
			loadWorkspaceFile,
			onSelectedPathChange: vi.fn(),
			selectedPath: "docs/README.md",
		});

		const signal = loadWorkspaceFile.mock.calls[0]?.[1];
		expect(signal).toBeInstanceOf(AbortSignal);
		expect(signal?.aborted).toBe(false);

		unmount();

		expect(signal?.aborted).toBe(true);
	});
});
