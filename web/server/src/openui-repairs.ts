/**
 * Remembers an Autofix repair beside the presentation sidecar.
 *
 * The daemon owns the transcript, so the repaired text is stored here and
 * applied when messages are read. The live turn also sends it on the settled
 * message the client already applies. Matching is by the original text because
 * the stream id and the reloaded transcript id are not the same.
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import type { ChatMessage } from "@prime-agent/web-protocol";
import { managedSessionArtifactDirectory } from "./prime-agent-presentation";

const REPAIR_LIMIT = 40;

export type OpenUIRepair = {
	original: string;
	text: string;
};

const memory = new Map<string, OpenUIRepair[]>();

function repairsPath(sessionPath: string): string | undefined {
	const directory = managedSessionArtifactDirectory(sessionPath);
	return directory ? join(directory, "openui-repairs.json") : undefined;
}

function parseRepairs(value: unknown): OpenUIRepair[] {
	if (!Array.isArray(value)) return [];
	const repairs: OpenUIRepair[] = [];
	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const record = item as { original?: unknown; text?: unknown };
		if (typeof record.original !== "string" || typeof record.text !== "string") continue;
		if (!record.original || record.original === record.text) continue;
		repairs.push({ original: record.original, text: record.text });
	}
	return repairs.slice(-REPAIR_LIMIT);
}

export function replaceAssistantText(message: ChatMessage, text: string): ChatMessage {
	let written = false;
	const parts: ChatMessage["parts"] = [];
	for (const part of message.parts) {
		if (part.type !== "text") {
			parts.push(part);
			continue;
		}
		if (written) continue;
		written = true;
		parts.push({ ...part, text });
	}
	if (!written) parts.unshift({ type: "text", text });
	return { ...message, parts };
}

function assistantTextKeys(parts: ChatMessage["parts"]): string[] {
	const blocks = parts.filter((part) => part.type === "text").map((part) => part.text);
	// The live mapper concatenates text blocks. Hydration keeps them separate and
	// joins with a newline, so both keys have to find the stored original.
	return [...new Set([blocks.join("\n"), blocks.join("")])];
}

export function applyOpenUIRepairs(messages: readonly ChatMessage[], repairs: readonly OpenUIRepair[]): ChatMessage[] {
	if (repairs.length === 0) return [...messages];
	const byOriginal = new Map(repairs.map((repair) => [repair.original, repair.text]));
	return messages.map((message) => {
		if (message.role !== "assistant") return message;
		const text = assistantTextKeys(message.parts)
			.map((key) => byOriginal.get(key))
			.find((value) => value !== undefined);
		return text ? replaceAssistantText(message, text) : message;
	});
}

export async function loadOpenUIRepairs(sessionPath: string): Promise<readonly OpenUIRepair[]> {
	const key = resolve(sessionPath);
	const cached = memory.get(key);
	if (cached) return cached;
	const path = repairsPath(key);
	let loaded: OpenUIRepair[] = [];
	if (path) {
		try {
			loaded = parseRepairs(JSON.parse(await readFile(path, "utf8")) as unknown);
		} catch {
			loaded = [];
		}
	}
	memory.set(key, loaded);
	return loaded;
}

export async function rememberOpenUIRepair(sessionPath: string, original: string, text: string): Promise<void> {
	if (!sessionPath || !original || original === text) return;
	const key = resolve(sessionPath);
	const next = [
		...(await loadOpenUIRepairs(key)).filter((repair) => repair.original !== original),
		{ original, text },
	];
	const capped = next.slice(-REPAIR_LIMIT);
	memory.set(key, capped);
	const path = repairsPath(key);
	if (!path) return;
	const directory = dirname(path);
	await mkdir(directory, { recursive: true });
	const temporaryPath = join(
		directory,
		`.openui-repairs-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`,
	);
	try {
		await writeFile(temporaryPath, `${JSON.stringify(capped)}\n`, "utf8");
		await rename(temporaryPath, path);
	} finally {
		await rm(temporaryPath, { force: true }).catch(() => undefined);
	}
}
