import type { ChatQuestionAnswer } from "@prime-agent/web-protocol/chat-protocol";
import { useCallback, type MutableRefObject } from "react";
import type { SendMessageInput } from "@/features/chat/hooks/use-pi-chat";
import type { ChatClient } from "@/features/chat/lib/chat-client";
import { planPresentationForToolCall } from "@/features/chat/lib/plan-presentation";
import { isPlanDecisionToolCall } from "@/features/chat/lib/plan-state";
import { resolvePlanDecisionMessages } from "@/features/chat/hooks/use-pi-chat-plan-decisions";
import type { ChatDispatch, ChatState } from "@/features/chat/model/chat-session-reducer";

type QuestionAnswerOptions = {
	client: ChatClient;
	dispatch: ChatDispatch;
	sendMessageRef: MutableRefObject<(input: SendMessageInput) => Promise<boolean>>;
	stateRef: MutableRefObject<ChatState>;
};

/**
 * Answers pending questions: plan-decision tool calls resolve locally (and
 * may trigger the follow-up send), everything else is answered through the
 * runtime's question endpoint.
 */
export function useQuestionAnswer({ client, dispatch, sendMessageRef, stateRef }: QuestionAnswerOptions) {
	const answerQuestion = useCallback(
		async ({ toolCallId, answer }: { toolCallId?: string; answer: ChatQuestionAnswer }) => {
			if (isPlanDecisionToolCall(toolCallId)) {
				const nextMessages = resolvePlanDecisionMessages(stateRef.current.stream.messages, toolCallId, answer);
				dispatch({ type: "messages/set", messages: nextMessages });
				const presentation = planPresentationForToolCall(nextMessages, toolCallId);
				if (presentation && stateRef.current.stream.sessionMetadata.sessionId) {
					await client
						.upsertPlanPresentation({
							sessionId: stateRef.current.stream.sessionMetadata.sessionId,
							presentation,
						})
						.catch(() => undefined);
				}
				const selected = answer.selectedIds?.[0];
				if (selected === "execute") {
					await sendMessageRef.current({
						text: "Execute the approved plan.",
						mode: "agent",
						planAction: "execute",
						openUI: true,
					});
					// The run settled; drop the persisted "executing" state so reloads
					// do not show a stale in-flight plan card.
					const settledPresentation = planPresentationForToolCall(stateRef.current.stream.messages, toolCallId);
					if (settledPresentation && stateRef.current.stream.sessionMetadata.sessionId) {
						await client
							.upsertPlanPresentation({
								sessionId: stateRef.current.stream.sessionMetadata.sessionId,
								presentation: {
									...settledPresentation,
									state: { ...settledPresentation.state, executing: false },
								},
							})
							.catch(() => undefined);
					}
					if (settledPresentation) {
						// Keep the visible card in sync with the settled record: without
						// this the in-memory presentation keeps showing "executing".
						dispatch({
							type: "messages/set",
							messages: (current) =>
								current.map((message) => {
									if (message.role !== "assistant") return message;
									return {
										...message,
										parts: message.parts.map((part) => {
											if (
												part.type !== "tool-PlanWrite" ||
												part.toolCallId !== toolCallId ||
												!part.input ||
												typeof part.input !== "object"
											) {
												return part;
											}
											const input = part.input as Record<string, unknown>;
											const presentation = input.presentation;
											if (!presentation || typeof presentation !== "object") return part;
											return {
												...part,
												input: {
													...input,
													executing: false,
													presentation: { ...presentation, executing: false },
												},
											};
										}),
									};
								}),
						});
					}
				} else if (selected === "refine" || answer.text?.trim()) {
					await sendMessageRef.current({
						text: answer.text?.trim() || "Refine the plan.",
						mode: "plan",
						planAction: "refine",
						openUI: true,
					});
				}
				return { ok: true };
			}
			const result = await client.answerQuestion({
				sessionId: stateRef.current.stream.sessionMetadata.sessionId,
				toolCallId,
				answer,
			});

			if (result.message) {
				await sendMessageRef.current({
					text: result.message,
					planAction: result.planAction,
				});
			}

			return result;
		},
		[client, dispatch, sendMessageRef, stateRef],
	);
	return answerQuestion;
}
