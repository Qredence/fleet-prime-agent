import type { ChatMessage } from "@prime-agent/web-protocol";
import { describe, expect, it } from "vitest";
import { applyOpenUIRepairs, type OpenUIRepair } from "../openui-repairs";

function assistant(parts: ChatMessage["parts"]): ChatMessage {
	return { id: "a1", role: "assistant", parts, createdAt: 0 };
}

describe("OpenUI repair hydration", () => {
	it("matches a repair stored from concatenated text blocks", () => {
		const fence = '```openui\nroot = Text("ok")\n```';
		const repairs: OpenUIRepair[] = [{ original: `Intro\n${fence}`, text: `Intro\n${fence}` }];
		const hydrated = assistant([
			{ type: "text", text: "Intro\n" },
			{ type: "text", text: fence },
		]);
		const [message] = applyOpenUIRepairs([hydrated], repairs);
		expect(message?.parts.filter((part) => part.type === "text")).toEqual([
			{ type: "text", text: `Intro\n${fence}` },
		]);
	});
});
