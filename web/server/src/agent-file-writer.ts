/**
 * Writes Prime Agent's own JSON files (`settings.json`, `auth.json`,
 * `models.json`) without corrupting them.
 *
 * Two guarantees, and one honest limit:
 *
 * 1. **Atomic.** Content goes to a uniquely named temporary file in the same
 *    directory, then `rename`s over the target. A reader never observes a
 *    half-written file, and a crash mid-write leaves the original intact.
 * 2. **Serialized.** Writes take a lock directory beside the target, so Fleet's own
 *    concurrent requests (two settings tabs, a retry racing a save) cannot
 *    interleave a read-merge-write and lose an update.
 * 3. **Limited.** The Prime Agent daemon coordinates its writes with
 *    in-process mutexes only, so it does not observe this lock. Fleet cannot
 *    corrupt the file, but a write the daemon performs at the same instant can
 *    still be lost. Callers surface that consequence rather than claiming
 *    cross-process safety the runtime does not offer.
 */
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

export type JsonObject = Record<string, unknown>;

/** A parsed file, or why it could not be parsed. */
export type ReadJsonResult =
	| { kind: "missing" }
	| { kind: "invalid"; error: string }
	| { kind: "ok"; value: JsonObject };

/**
 * Runtime files Fleet writes hold credentials or model routing, so they are
 * owner-only, matching what the runtime itself creates.
 */
export const RUNTIME_FILE_MODE = 0o600;

/** How long to wait for another Fleet writer before giving up. */
const LOCK_TIMEOUT_MS = 5_000;
const LOCK_RETRY_MS = 25;

function isJsonObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorCode(error: unknown): string | undefined {
	return isJsonObject(error) && typeof error.code === "string" ? error.code : undefined;
}

/** Reads a JSON object without throwing on absence or corrupt content. */
export async function readJsonObjectFile(
	path: string,
	parse: (raw: string) => unknown = JSON.parse,
): Promise<ReadJsonResult> {
	let raw: string;
	try {
		raw = await readFile(path, "utf8");
	} catch (error) {
		if (errorCode(error) === "ENOENT") return { kind: "missing" };
		return { kind: "invalid", error: error instanceof Error ? error.message : "unreadable" };
	}
	try {
		const parsed = parse(raw);
		if (!isJsonObject(parsed)) return { kind: "invalid", error: "expected a JSON object" };
		return { kind: "ok", value: parsed };
	} catch (error) {
		return { kind: "invalid", error: error instanceof Error ? error.message : "invalid JSON" };
	}
}

type LockHandle = { release: () => void };

function isProcessAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// Only ESRCH establishes that the recorded process does not exist.
		// EPERM and unexpected probe failures must fail closed.
		return errorCode(error) !== "ESRCH";
	}
}

/**
 * A nonempty lock directory is published atomically by renaming a prepared
 * directory. Its uniquely named owner marker is the only entry a holder or
 * reclaimer may remove. If another writer has replaced the directory, it
 * contains a different marker, so neither unlink nor rmdir removes its lock.
 */
function releaseOwner(lockPath: string, marker: string): void {
	try {
		unlinkSync(join(lockPath, marker));
	} catch (error) {
		if (errorCode(error) !== "ENOENT") throw error;
		return;
	}
	try {
		rmdirSync(lockPath);
	} catch (error) {
		// An empty directory can already have been replaced by a new owner's
		// nonempty directory. Never remove the replacement recursively.
		if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(errorCode(error) ?? "")) throw error;
	}
}

async function acquireLock(lockPath: string): Promise<LockHandle> {
	const deadline = Date.now() + LOCK_TIMEOUT_MS;
	await mkdir(dirname(lockPath), { recursive: true });
	const marker = `owner-${process.pid}-${randomUUID()}`;
	const prepared = mkdtempSync(`${lockPath}.`);
	let acquired = false;
	try {
		writeFileSync(join(prepared, marker), "", { flag: "wx", mode: 0o600 });
		for (;;) {
			try {
				renameSync(prepared, lockPath);
				acquired = true;
				return { release: () => releaseOwner(lockPath, marker) };
			} catch (error) {
				if (!["EEXIST", "ENOTEMPTY", "ENOTDIR", "EISDIR"].includes(errorCode(error) ?? "")) throw error;
			}
			let entries: string[];
			try {
				entries = readdirSync(lockPath);
			} catch (error) {
				if (errorCode(error) === "ENOENT") continue;
				if (errorCode(error) === "ENOTDIR") {
					throw new Error(
						"A legacy Fleet write lock exists. Stop all Fleet writers before removing the old lock file.",
					);
				}
				throw error;
			}
			const owner = entries.length === 1 ? entries[0] : undefined;
			const holder = owner?.match(/^owner-([1-9]\d*)-[0-9a-f-]{36}$/)?.[1];
			if (owner && holder && !isProcessAlive(Number(holder))) {
				releaseOwner(lockPath, owner);
				continue;
			}
			if (Date.now() >= deadline) {
				throw new Error("Timed out waiting for another Fleet write.");
			}
			await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
		}
	} finally {
		if (!acquired) rmSync(prepared, { recursive: true, force: true });
	}
}

function currentMode(path: string): number | undefined {
	try {
		return statSync(path).mode & 0o777;
	} catch {
		return undefined;
	}
}

/**
 * Replaces a file's contents atomically, preserving existing permissions when
 * the file already exists and falling back to `mode` when it does not.
 */
export async function writeJsonObjectFile(
	path: string,
	value: JsonObject,
	options: { mode?: number } = {},
): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	// A shared temporary name lets one writer rename the file out from under
	// another, which surfaces as ENOENT on the loser.
	const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
	const mode = currentMode(path) ?? options.mode ?? 0o644;
	const handle = await open(temporary, "wx", mode);
	try {
		try {
			await handle.writeFile(`${JSON.stringify(value, null, "\t")}\n`, "utf8");
			// Preserve the existing mode despite the process umask.
			await handle.chmod(mode);
		} finally {
			await handle.close();
		}
		await rename(temporary, path);
	} catch (error) {
		await rm(temporary, { force: true });
		throw error;
	}
}

export type UpdateJsonFileResult<T> =
	| { status: "written"; value: T }
	| { status: "unchanged"; value: T }
	| { status: "refused"; reason: string };

/**
 * A path Fleet cannot write to, carrying the underlying filesystem reason.
 *
 * Distinct from a refusal caused by on-disk content: this one is about the
 * location itself, and its remedy is a directory or permission change.
 */
export class UnwritablePathError extends Error {
	constructor(
		readonly path: string,
		readonly cause: unknown,
	) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		super(`${path}: ${detail}`);
		this.name = "UnwritablePathError";
	}
}

/**
 * Read-merge-write under the lock.
 *
 * `mutate` receives the current object (an empty object when the file is
 * absent) and returns the next one. Returning `{ unchanged }` skips the write;
 * returning `{ refuse }` aborts with a reason, which is how unrecognized or
 * newer on-disk shapes stay untouched.
 */
export async function updateJsonObjectFile<T>(
	path: string,
	mutate: (current: JsonObject) => { next: JsonObject; result: T } | { unchanged: T } | { refuse: string },
	options: { mode?: number; parse?: (raw: string) => unknown } = {},
): Promise<UpdateJsonFileResult<T>> {
	const lock = await acquireLock(`${path}.lock`).catch((error: unknown) => {
		// An agent dir Fleet cannot write to (read-only mount, a path whose parent
		// is a file, a permissions problem) is a deployment condition with a
		// documented remedy, not an internal fault. Refusing with the reason lets
		// the caller surface guidance instead of a bare 500.
		throw new UnwritablePathError(path, error);
	});
	try {
		const current = await readJsonObjectFile(path, options.parse);
		if (current.kind === "invalid") {
			return { status: "refused", reason: `${path} is not a readable JSON object: ${current.error}` };
		}
		const outcome = mutate(current.kind === "ok" ? current.value : {});
		if ("refuse" in outcome) return { status: "refused", reason: outcome.refuse };
		if ("unchanged" in outcome) return { status: "unchanged", value: outcome.unchanged };
		try {
			await writeJsonObjectFile(path, outcome.next, { mode: options.mode });
		} catch (error) {
			throw new UnwritablePathError(path, error);
		}
		return { status: "written", value: outcome.result };
	} finally {
		lock.release();
	}
}
