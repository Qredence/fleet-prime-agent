/**
 * Repairs a settled chat OpenUI fence when it does not parse.
 *
 * Autofix runs on the finished program string. It does not wrap the daemon
 * stream. A program that already parses is left alone. When the key is missing,
 * Autofix fails, or the call errors, the fence stays so the repair button can
 * send another Prime turn.
 */
import { createParser, type LibraryJSONSchema, type LibrarySpec } from "@openuidev/lang-core";
import { OpenUIClient } from "@openuidev/server";
import librarySpecJson from "./openui-library-spec.json" with { type: "json" };

const AUTOFIX_TIMEOUT_MS = 45_000;

const OPENUI_FENCE = /```(?:openui|openui-lang)(?:[ \t]*\r?\n|[ \t]+)([\s\S]*?)```/gi;

type ChatLibrarySpec = LibrarySpec & { schema: LibraryJSONSchema };

const librarySpec = librarySpecJson as ChatLibrarySpec;
const parser = createParser(librarySpec.schema, librarySpec.root);

type OpenUIFixResult = { status: "already_valid" | "fixed"; content: string } | { status: "fix_failed"; content: null };

type OpenUIFix = (input: { generation: string; signal?: AbortSignal }) => Promise<OpenUIFixResult>;

type OpenUIFence = {
	body: string;
	bodyStart: number;
	bodyEnd: number;
};

let testFixer: OpenUIFix | null | undefined;

/** Test seam. `null` skips Autofix. `undefined` uses the live client. */
export function setOpenUIAutofixForTests(fixer: OpenUIFix | null | undefined): void {
	testFixer = fixer;
}

function isChatOpenUIProgram(body: string): boolean {
	return body.split("\n").some((line) => line.trimStart().startsWith("root ="));
}

function openUIFences(content: string): OpenUIFence[] {
	const fences: OpenUIFence[] = [];
	for (const match of content.matchAll(OPENUI_FENCE)) {
		const raw = match[1] ?? "";
		const body = raw.trim();
		if (!isChatOpenUIProgram(body)) continue;
		const index = match.index ?? 0;
		const offset = match[0].indexOf(raw);
		fences.push({ body, bodyStart: index + offset, bodyEnd: index + offset + raw.length });
	}
	return fences;
}

function fenceHasHardErrors(body: string): boolean {
	try {
		const result = parser.parse(body);
		return result.meta.errors.some((error) => error.severity !== "warning") || result.meta.unresolved.length > 0;
	} catch {
		return true;
	}
}

function brokenFences(content: string): OpenUIFence[] {
	return openUIFences(content).filter((fence) => fenceHasHardErrors(fence.body));
}

/** True when a settled message has an `openui` fence Autofix should see. */
export function openUIMessageNeedsRepair(content: string): boolean {
	return brokenFences(content).length > 0;
}

function liveFixer(apiKey: string): OpenUIFix {
	const autofix = new OpenUIClient({ apiKey }).chat.createAutofix({ library: librarySpec });
	return (input) => autofix.fix(input);
}

/**
 * Replace invalid `openui` fences in a settled assistant message.
 *
 * Valid fences are not sent to Autofix. Dashboard fences are a different
 * language and are not matched here.
 */
export async function repairSettledOpenUIMessage(content: string, options?: { apiKey?: string }): Promise<string> {
	const fences = brokenFences(content);
	if (fences.length === 0) return content;
	const fixer = testFixer !== undefined ? testFixer : options?.apiKey ? liveFixer(options.apiKey) : null;
	if (!fixer) return content;

	let next = content;
	for (const fence of [...fences].reverse()) {
		try {
			const result = await fixer({ generation: fence.body, signal: AbortSignal.timeout(AUTOFIX_TIMEOUT_MS) });
			if (result.status !== "fixed") continue;
			const program = result.content.trim();
			if (!program || program === fence.body || !isChatOpenUIProgram(program) || fenceHasHardErrors(program)) {
				continue;
			}
			next = `${next.slice(0, fence.bodyStart)}${program}\n${next.slice(fence.bodyEnd)}`;
		} catch {
			// Leave this fence. The chat repair button remains.
		}
	}
	return next;
}
