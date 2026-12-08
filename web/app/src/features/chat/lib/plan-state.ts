import type { ChatMode, ChatPlanState, ChatPlanTodo } from "@prime-agent/web-protocol/chat-protocol";
import type { ChatToolPart } from "@prime-agent/web-protocol/chat-types";

const PLAN_DECISION_TOOL_PREFIX = "plan-mode-decision";

export type PlanModeState = {
	enabled: boolean;
	executing: boolean;
	todos: Array<ChatPlanTodo>;
	pendingDecision?: boolean;
	pendingDecisionToolCallId?: string;
};

function planStateFromChatPlanState(state: ChatPlanState, assistantId: string): PlanModeState {
	return {
		enabled: state.mode === "plan",
		executing: state.executing,
		todos: state.todos.map((todo) => ({ ...todo })),
		pendingDecision: state.pendingDecision,
		pendingDecisionToolCallId: state.pendingDecision ? `${PLAN_DECISION_TOOL_PREFIX}-${assistantId}` : undefined,
	};
}

export function createPlanToolPartFromChatPlanState(assistantId: string, state: ChatPlanState) {
	return createPlanToolPart(assistantId, planStateFromChatPlanState(state, assistantId));
}
export function createPlanToolPart(assistantId: string, state: PlanModeState): ChatToolPart | undefined {
	if (state.todos.length === 0) return undefined;

	const snapshot = toChatPlanState(state);
	const status = state.pendingDecision
		? "awaiting_approval"
		: snapshot.total > 0 && snapshot.completed === snapshot.total
			? "completed"
			: "approved";

	return {
		type: "tool-PlanWrite",
		toolCallId: state.pendingDecisionToolCallId ?? `${PLAN_DECISION_TOOL_PREFIX}-${assistantId}`,
		state: "output-available",
		input: {
			action: state.pendingDecision ? "create" : "update",
			pendingDecision: state.pendingDecision,
			executing: state.executing,
			completed: snapshot.completed,
			total: snapshot.total,
			presentation: snapshot,
			plan: {
				id: assistantId,
				title: snapshot.executing ? "Executing plan" : "Execution plan",
				summary: formatPlanSummary(state),
				status,
				todos: snapshot.todos,
			},
		},
	};
}

export function isPlanDecisionToolCall(toolCallId?: string) {
	return Boolean(toolCallId?.startsWith(PLAN_DECISION_TOOL_PREFIX));
}

function toChatPlanState(state: PlanModeState): ChatPlanState {
	const completed = state.todos.filter((todo) => todo.completed).length;
	const total = state.todos.length;
	const mode: ChatMode = state.enabled ? "plan" : "agent";
	const message = state.executing
		? total > 0
			? `Plan progress ${completed}/${total}`
			: "Executing plan"
		: state.pendingDecision
			? "Plan ready for review"
			: state.enabled
				? "Plan mode"
				: undefined;

	return {
		mode,
		executing: state.executing,
		pendingDecision: Boolean(state.pendingDecision),
		completed,
		total,
		todos: state.todos.map((todo) => ({ ...todo })),
		message,
	};
}

function formatPlanSummary(state: PlanModeState) {
	const snapshot = toChatPlanState(state);
	const lines = snapshot.todos.map((todo) => `${todo.completed ? "- [x]" : "- [ ]"} ${todo.step}. ${todo.text}`);

	if (state.pendingDecision) {
		lines.push("", "Review the steps, then execute, stay in plan mode, or refine.");
	} else if (snapshot.executing) {
		lines.push("", `Progress: ${snapshot.completed}/${snapshot.total} completed.`);
	} else if (snapshot.total > 0 && snapshot.completed === snapshot.total) {
		lines.push("", "All plan steps are complete.");
	}

	return lines.join("\n");
}
