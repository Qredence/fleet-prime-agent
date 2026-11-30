/**
 * Rust v0.10.5 daemon fixtures (fixtures/daemon-frames/rust-v0.10.5/).
 *
 * The hello and the failing bash tool are live scripted captures. `abort-mid-tool`
 * keeps that capture and applies the real agent loop's abort settle (`agent_end.aborted`
 * plus tool text `Tool execution aborted` and `details.status` `"aborted"`), because
 * the scripted engine never sets the marker.
 * `catalog-serving` is a source-derived catalog response. See the set README.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ChatStreamEvent, ChatToolPart } from "@prime-agent/web-protocol";
import { describe, expect, it } from "vitest";
import { isDaemonModel } from "../daemon-protocol";
import { DAEMON_FRAMES_ROOT, readDaemonFrameScenario, replayDaemonFrameScenario } from "./daemon-frame-replay";
import { replayThroughFleetAdapter } from "./daemon-frame-replay-fleet";

const SET = "rust-v0.10.5";

function toolParts(events: readonly ChatStreamEvent[], toolCallId: string): ChatToolPart[] {
	return events.flatMap((event) =>
		event.type === "tool" && event.part.toolCallId === toolCallId ? [event.part] : [],
	);
}

describe(`daemon-frames/${SET}`, () => {
	const errorScenario = readDaemonFrameScenario(SET, "tool-execution-error");

	it("was recorded from a v0.10.5 protocol-7 daemon", () => {
		const hello = errorScenario.frames.find((frame) => frame.type === "daemon_hello") as
			| {
					appVersion?: unknown;
					runtime?: { buildId?: unknown };
					protocol?: { version?: unknown };
					schemaId?: unknown;
					schemaRevision?: unknown;
			  }
			| undefined;
		expect(hello?.appVersion).toBe("0.10.5");
		expect(hello?.runtime?.buildId).toBe("pa-daemon-rs-0.10.5");
		expect(hello?.protocol?.version).toBe(7);
		expect(hello?.schemaRevision).toBe(30);
		expect(hello?.schemaId).toBe("protocol-7-schema-30-8e4b17c2a9f5");
	});

	it("maps a scripted tool error to output-error", async () => {
		const { events } = await replayDaemonFrameScenario(errorScenario);
		const last = toolParts(events, "call-bash-err-1").at(-1);
		expect(last?.toolName).toBe("bash");
		expect(last?.state).toBe("output-error");
		expect(last?.error).toMatchObject({ message: "cat: missing.txt: No such file or directory" });
	});

	it("cancels the in-flight tool on agent_end.aborted and keeps one abort notice", async () => {
		const scenario = readDaemonFrameScenario(SET, "abort-mid-tool");
		const agentEnd = scenario.frames
			.map((frame) => frame.event as { type?: unknown; aborted?: unknown } | undefined)
			.find((event) => event?.type === "agent_end");
		expect(agentEnd?.aborted).toBe(true);

		const { events } = await replayDaemonFrameScenario(scenario);
		const done = [...events].reverse().find((event) => event.type === "done");
		if (done?.type !== "done") throw new Error("expected a done event");
		const settled = done.message.parts.find((part) => "toolCallId" in part && part.toolCallId === "call-bash-slow-1");
		expect((settled as ChatToolPart | undefined)?.state).toBe("cancelled");
		expect(done.message.parts.filter((part) => part.type === "error")).toEqual([
			{ type: "error", title: "Operation aborted", message: "Request was aborted" },
		]);
	});

	it("FleetDaemonAgentConnection maps the aborted run the same way", async () => {
		const scenario = readDaemonFrameScenario(SET, "abort-mid-tool");
		const attach = scenario.frames.find(
			(frame) => frame.type === "response" && frame.command === "attach" && frame.success === true,
		) as { data?: unknown } | undefined;
		expect(attach).toBeDefined();
		const { events } = await replayThroughFleetAdapter({
			frames: scenario.frames,
			activeSessionId: scenario.activeSessionId,
			attachData: attach?.data,
		});
		expect(events).toEqual(scenario.expectedEvents);
		const done = [...events].reverse().find((event) => event.type === "done");
		const settled =
			done?.type === "done"
				? done.message.parts.find((part) => "toolCallId" in part && part.toolCallId === "call-bash-slow-1")
				: undefined;
		expect((settled as ChatToolPart | undefined)?.state).toBe("cancelled");
	});

	it("accepts hosted and gateway serving on the source-derived catalog rows", () => {
		const [frame] = readFileSync(join(DAEMON_FRAMES_ROOT, SET, "catalog-serving.jsonl"), "utf8")
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as { data?: { models?: unknown[] } });
		const models = frame?.data?.models ?? [];
		expect(models.map((model) => (isDaemonModel(model) ? model.serving : undefined))).toEqual(["hosted", "gateway"]);
	});
});
