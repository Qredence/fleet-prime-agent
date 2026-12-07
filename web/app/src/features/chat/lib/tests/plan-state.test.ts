import { describe, expect, it } from "vitest";
import { createPlanToolPart, type PlanModeState } from "@/features/chat/lib/plan-state";

function planStateWithTodos(todos: PlanModeState["todos"], extras: Partial<PlanModeState> = {}): PlanModeState {
	return {
		enabled: true,
		executing: false,
		todos,
		pendingDecision: true,
		...extras,
	};
}

describe("Plan-mode presentation state", () => {
	it("creates a single typed PlanWrite payload from explicit plan todos", () => {
		const planMode = planStateWithTodos([
			{ step: 1, text: "Review existing documentation.", completed: false },
			{ step: 2, text: "Compare terminology across guides.", completed: false },
			{ step: 3, text: "Report recommended corrections.", completed: false },
		]);
		const part = createPlanToolPart("assistant-42", planMode);

		expect(part).toMatchObject({
			type: "tool-PlanWrite",
			toolCallId: "plan-mode-decision-assistant-42",
			state: "output-available",
			input: {
				pendingDecision: true,
				completed: 0,
				total: 3,
				plan: {
					id: "assistant-42",
					status: "awaiting_approval",
				},
			},
		});
	});

	it("does not invent a PlanWrite part without typed todos", () => {
		expect(
			createPlanToolPart("assistant-43", {
				enabled: false,
				executing: false,
				todos: [],
			}),
		).toBeUndefined();
	});
});
