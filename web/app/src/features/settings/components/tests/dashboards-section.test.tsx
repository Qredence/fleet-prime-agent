import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardsSection } from "@/features/settings/components/dashboards-section";
import { fetchDashboardStatus, saveDashboardSettings } from "@/features/dashboards/lib/dashboard-client";
import type { DashboardStatus } from "@prime-agent/web-protocol/dashboards";

vi.mock("@/features/dashboards/lib/dashboard-client", () => ({
	fetchDashboardStatus: vi.fn(),
	saveDashboardKey: vi.fn(),
	saveDashboardSettings: vi.fn(),
}));

const status: DashboardStatus = {
	configured: true,
	keySource: "settings",
	mode: "cloud",
	model: "openai/gpt-6-luna",
	modelSource: "settings",
};

function modelField(): HTMLInputElement {
	return screen.getByRole("combobox", { name: "Dashboard builder model" }) as HTMLInputElement;
}

describe("DashboardsSection", () => {
	beforeEach(() => {
		vi.mocked(fetchDashboardStatus).mockResolvedValue(status);
		vi.mocked(saveDashboardSettings).mockResolvedValue(status);
	});

	it("offers suggested models and accepts a custom provider id", async () => {
		render(<DashboardsSection />);
		await waitFor(() => expect(modelField().value).toBe("openai/gpt-6-luna"));
		expect(modelField().getAttribute("aria-label")).toBe("Dashboard model");

		fireEvent.keyDown(modelField(), { key: "ArrowDown" });
		fireEvent.click(await screen.findByRole("option", { name: "openai/gpt-6-sol" }));
		expect(modelField().value).toBe("openai/gpt-6-sol");

		const field = modelField();
		field.focus();
		// Base UI reads the input event's current value. fireEvent.change does not update it.
		const setNativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		setNativeValue?.call(field, "anthropic/custom-model");
		field.dispatchEvent(
			new InputEvent("input", { bubbles: true, inputType: "insertText", data: "anthropic/custom-model" }),
		);
		await waitFor(() => expect(modelField().value).toBe("anthropic/custom-model"));
		fireEvent.click(screen.getByRole("option", { name: /anthropic\/custom-model/ }));
		expect(modelField().value).toBe("anthropic/custom-model");

		vi.mocked(saveDashboardSettings).mockResolvedValue({
			...status,
			model: "anthropic/custom-model",
		});
		fireEvent.click(screen.getByRole("button", { name: "Save model" }));
		expect(saveDashboardSettings).toHaveBeenCalledWith({ model: "anthropic/custom-model" });
	});
});
