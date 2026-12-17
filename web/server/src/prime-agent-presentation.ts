import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type {
	PrimeAgentArtifact,
	PrimeAgentArtifactRun,
	PrimeAgentKernelDiagnostics,
	PrimeAgentSessionPresentation,
} from "@prime-agent/web-protocol";
import { PrimeAgentSessionPresentationSchema } from "@prime-agent/web-protocol/chat-protocol.zod";

export function createEmptyPrimeAgentSessionPresentation(
	initial: Partial<PrimeAgentSessionPresentation> = {},
): PrimeAgentSessionPresentation {
	return {
		revision: 0,
		userBash: [],
		rlmChildren: [],
		refinements: [],
		artifactRuns: [],
		...initial,
	};
}

/** Stable, non-secret identifier for browser presentation records. */
export function stablePresentationId(seed: string): string {
	let hash = 2166136261;
	for (let index = 0; index < seed.length; index += 1) {
		hash ^= seed.charCodeAt(index);
		hash = Math.imul(hash, 16777619);
	}
	return `${seed.replace(/[^a-zA-Z0-9:_-]+/g, "-").slice(0, 96)}-${(hash >>> 0).toString(36)}`;
}

export function upsertArtifact(
	presentation: PrimeAgentSessionPresentation,
	artifact: PrimeAgentArtifact,
): PrimeAgentSessionPresentation {
	const existingRunIndex = presentation.artifactRuns.findIndex((run) => run.runId === artifact.runId);
	const nextRuns = presentation.artifactRuns.map((run) => ({
		...run,
		artifacts: [...run.artifacts],
	}));
	if (existingRunIndex < 0) {
		const nextRun: PrimeAgentArtifactRun = {
			id: stablePresentationId(`artifact-run:${artifact.runId}`),
			runId: artifact.runId,
			artifacts: [artifact],
			startedAt: artifact.timestamp,
		};
		nextRuns.push(nextRun);
	} else {
		const run = nextRuns[existingRunIndex]!;
		const artifactIndex = run.artifacts.findIndex((item) => item.id === artifact.id);
		if (artifactIndex < 0) run.artifacts.push(artifact);
		else run.artifacts[artifactIndex] = artifact;
		if (artifact.status !== "running") run.endedAt = artifact.timestamp;
	}
	return { ...presentation, artifactRuns: nextRuns };
}

type ManagedPresentationSession = {
	sessionPath: string;
};

export function managedSessionArtifactDirectory(sessionPath: string): string | undefined {
	if (!sessionPath) return undefined;
	return join(dirname(dirname(sessionPath)), "session-artifacts", basename(sessionPath, ".jsonl"));
}

function presentationPath(session: ManagedPresentationSession): string | undefined {
	const directory = managedSessionArtifactDirectory(session.sessionPath);
	return directory ? join(directory, "presentation.json") : undefined;
}

export async function deleteManagedPrimePresentationForSession(sessionPath: string): Promise<void> {
	const directory = managedSessionArtifactDirectory(sessionPath);
	if (!directory) return;
	await rm(directory, { recursive: true, force: true });
}

/** Maximum bytes of kernel stderr surfaced to the browser per hydration. */
export const MAX_KERNEL_STDERR_TAIL_BYTES = 65_536;

/**
 * Read the capped tail of the upstream kernel process stderr log sitting
 * beside the managed presentation record. Returns undefined when the kernel
 * never started (no log file). The tail is a point-in-time hydration snapshot;
 * live stream frames do not refresh it. Same sensitivity class as the cell
 * stdout already shown in the browser: the user's own local session output.
 */
export async function readKernelStderrTail(
	session: ManagedPresentationSession,
	maxBytes: number = MAX_KERNEL_STDERR_TAIL_BYTES,
): Promise<PrimeAgentKernelDiagnostics | undefined> {
	const directory = presentationPath(session);
	if (!directory) return undefined;
	try {
		const content = await readFile(join(dirname(directory), "kernel-stderr.log"), "utf8");
		if (!content) return undefined;
		if (Buffer.byteLength(content, "utf8") <= maxBytes) return { truncated: false, tail: content };
		const tail = Buffer.from(content, "utf8").subarray(-maxBytes).toString("utf8");
		return { truncated: true, tail };
	} catch {
		return undefined;
	}
}

export async function loadManagedPrimePresentation(
	session: ManagedPresentationSession,
	options?: { includeKernelDiagnostics?: boolean },
): Promise<PrimeAgentSessionPresentation | undefined> {
	const path = presentationPath(session);
	if (!path) return undefined;
	try {
		const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
		const validated = PrimeAgentSessionPresentationSchema.safeParse(parsed);
		if (!validated.success) return undefined;
		const kernelDiagnostics =
			options?.includeKernelDiagnostics === false ? undefined : await readKernelStderrTail(session);
		return kernelDiagnostics ? { ...validated.data, kernelDiagnostics } : validated.data;
	} catch {
		return undefined;
	}
}

export async function writeManagedPrimePresentation(
	session: ManagedPresentationSession,
	presentation: PrimeAgentSessionPresentation,
): Promise<void> {
	const path = presentationPath(session);
	if (!path) return;
	const validated = PrimeAgentSessionPresentationSchema.parse(presentation);
	const directory = dirname(path);
	await mkdir(directory, { recursive: true });
	const temporaryPath = join(
		directory,
		`.presentation-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`,
	);
	try {
		await writeFile(temporaryPath, `${JSON.stringify(validated)}\n`, "utf8");
		await rename(temporaryPath, path);
	} finally {
		await rm(temporaryPath, { force: true }).catch(() => undefined);
	}
}

export class PresentationPersistenceQueue {
	readonly #writes = new Map<string, Promise<void>>();
	readonly #pending = new Map<
		string,
		{ sessionPath: string; presentation: PrimeAgentSessionPresentation; generation: number }
	>();
	readonly #generations = new Map<string, number>();
	readonly #warnings = new Set<string>();
	readonly #writePresentation: typeof writeManagedPrimePresentation;
	readonly #isCurrentSessionPath: (sessionId: string, sessionPath: string) => boolean;
	readonly #onWriteWarning: (sessionId: string) => void;

	constructor(options: {
		writePresentation?: typeof writeManagedPrimePresentation;
		isCurrentSessionPath: (sessionId: string, sessionPath: string) => boolean;
		onWriteWarning: (sessionId: string) => void;
	}) {
		this.#writePresentation = options.writePresentation ?? writeManagedPrimePresentation;
		this.#isCurrentSessionPath = options.isCurrentSessionPath;
		this.#onWriteWarning = options.onWriteWarning;
	}

	persist(sessionId: string, sessionPath: string, presentation: PrimeAgentSessionPresentation): Promise<void> {
		const generation = this.#generations.get(sessionId) ?? 0;
		this.#pending.set(sessionId, { sessionPath, presentation, generation });
		const existing = this.#writes.get(sessionId);
		if (existing) return existing;

		// The drain unregisters itself in the same tick it observes an empty
		// pending slot. A persist that arrives after the loop returns therefore
		// starts a new drain instead of receiving an already-settled promise and
		// having its presentation silently dropped.
		const registration: { drain?: Promise<void> } = {};
		let finishedSynchronously = false;
		const drain = (async () => {
			while (true) {
				const next = this.#pending.get(sessionId);
				if (!next) {
					const registered = registration.drain;
					if (registered !== undefined && this.#writes.get(sessionId) === registered) {
						this.#writes.delete(sessionId);
					} else if (registered === undefined) {
						finishedSynchronously = true;
					}
					return;
				}
				this.#pending.delete(sessionId);
				if (
					!this.#isCurrentSessionPath(sessionId, next.sessionPath) ||
					(this.#generations.get(sessionId) ?? 0) !== next.generation
				) {
					continue;
				}
				try {
					await this.#writePresentation({ sessionPath: next.sessionPath }, next.presentation);
					this.#warnings.delete(sessionId);
				} catch {
					if (!this.#warnings.has(sessionId)) {
						this.#warnings.add(sessionId);
						this.#onWriteWarning(sessionId);
					}
				}
			}
		})();
		registration.drain = drain;
		if (!finishedSynchronously) this.#writes.set(sessionId, drain);
		return drain;
	}

	hasPending(sessionId: string): boolean {
		return this.#writes.has(sessionId) || this.#pending.has(sessionId) || this.#warnings.has(sessionId);
	}

	async cancelAndDrain(sessionId: string): Promise<void> {
		this.#generations.set(sessionId, (this.#generations.get(sessionId) ?? 0) + 1);
		this.#pending.delete(sessionId);
		const pendingWrite = this.#writes.get(sessionId);
		await pendingWrite?.catch(() => undefined);
		if (this.#writes.get(sessionId) === pendingWrite) {
			this.#writes.delete(sessionId);
		}
		this.#generations.delete(sessionId);
		this.#warnings.delete(sessionId);
	}

	clear(): void {
		this.#writes.clear();
		this.#pending.clear();
		this.#generations.clear();
		this.#warnings.clear();
	}
}
