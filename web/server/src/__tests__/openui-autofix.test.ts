import { afterEach, describe, expect, it } from "vitest";
import { repairSettledOpenUIMessage, setOpenUIAutofixForTests } from "../openui-autofix";

const valid = "root = Root([])";
const invalid = "root = NoSuch([])";

function message(first: string, second: string): string {
	return `Intro\n\`\`\`openui\n${first}\n\`\`\`\n\`\`\`openui\n${second}\n\`\`\``;
}

describe("settled OpenUI autofix", () => {
	afterEach(() => {
		setOpenUIAutofixForTests(undefined);
	});

	it("replaces one invalid fence and leaves a valid one untouched", async () => {
		const calls: string[] = [];
		setOpenUIAutofixForTests(async ({ generation }) => {
			calls.push(generation);
			return { status: "fixed", content: 'root = Text("ok")' };
		});
		const repaired = await repairSettledOpenUIMessage(message(invalid, valid));
		expect(calls).toEqual([invalid]);
		expect(repaired).toContain('root = Text("ok")');
		expect(repaired).toContain(valid);
		expect(repaired).not.toContain("NoSuch");
	});

	it("does not call Autofix when every fence parses", async () => {
		let calls = 0;
		setOpenUIAutofixForTests(async () => {
			calls += 1;
			return { status: "fixed", content: 'root = Text("no")' };
		});
		const content = message(valid, valid);
		expect(await repairSettledOpenUIMessage(content)).toBe(content);
		expect(calls).toBe(0);
	});

	it("repairs a program whose state declarations come before root", async () => {
		const calls: string[] = [];
		setOpenUIAutofixForTests(async ({ generation }) => {
			calls.push(generation);
			return { status: "fixed", content: 'root = Text("ok")' };
		});
		const content = '```openui\n$note = ""\nroot = NoSuch([])\n```';
		const repaired = await repairSettledOpenUIMessage(content);
		expect(calls).toEqual(['$note = ""\nroot = NoSuch([])']);
		expect(repaired).toContain('root = Text("ok")');
		expect(repaired).not.toContain("NoSuch");
	});

	it("keeps the fence when the repair still does not parse", async () => {
		setOpenUIAutofixForTests(async () => ({ status: "fixed", content: "root = NoSuch([])" }));
		const content = "```openui\nroot = Missing([])\n```";
		expect(await repairSettledOpenUIMessage(content)).toBe(content);
	});

	it("keeps the fence when Autofix cannot fix it", async () => {
		setOpenUIAutofixForTests(async () => ({ status: "fix_failed", content: null }));
		const content = `\`\`\`openui\n${invalid}\n\`\`\``;
		expect(await repairSettledOpenUIMessage(content)).toBe(content);
	});
});
