import { lstatSync, mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";

/** Reserve a private run directory without clearing or reusing an existing run. */
export function createFixtureScratch(base: string): string {
	mkdirSync(base, { recursive: true, mode: 0o700 });
	const stat = lstatSync(base);
	if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || (process.getuid && stat.uid !== process.getuid())) {
		throw new Error("CONTRACT_FIXTURE_SCRATCH must be a private directory owned by the current user.");
	}
	return mkdtempSync(join(base, "run-"));
}
