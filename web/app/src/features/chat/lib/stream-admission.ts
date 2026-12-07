/**
 * Coordination primitives for chat stream admission and recovery waits.
 *
 * Extracted from the messaging hook so the hook file holds only React wiring:
 * these are plain values with no React or store dependency.
 */

export type StreamAdmission = {
	sessionId?: string;
	promise: Promise<void>;
	resolve: () => void;
	reject: (reason?: unknown) => void;
};

/**
 * Builds a one-shot admission gate for a stream submission.
 *
 * A stream can fail before any queued submission starts waiting on it, so the
 * promise's rejection is observed eagerly to avoid an unhandled rejection.
 */
export function createStreamAdmission(): StreamAdmission {
	let resolvePromise!: () => void;
	let rejectPromise!: (reason?: unknown) => void;
	let settled = false;
	const promise = new Promise<void>((resolve, reject) => {
		resolvePromise = resolve;
		rejectPromise = reject;
	});
	promise.catch(() => undefined);
	return {
		promise,
		resolve: () => {
			if (settled) return;
			settled = true;
			resolvePromise();
		},
		reject: (reason) => {
			if (settled) return;
			settled = true;
			rejectPromise(reason);
		},
	};
}

/**
 * Waits for a recovery attempt to settle, or for the caller to abort it.
 *
 * @param signal - The abort signal owned by the recovery attempt
 * @returns A promise that resolves on abort or after the 2-second poll delay
 */
export function waitForRecovery(signal: AbortSignal): Promise<void> {
	if (signal.aborted) return Promise.resolve();
	return new Promise((resolve) => {
		const finish = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", finish);
			resolve();
		};
		const timer = setTimeout(finish, 2_000);
		signal.addEventListener("abort", finish, { once: true });
	});
}

export const RESOLVED_PROMISE: Promise<void> = Promise.resolve();
