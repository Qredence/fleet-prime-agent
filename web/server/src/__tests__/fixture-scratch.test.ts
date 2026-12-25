import { chmod, lstat, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFixtureScratch } from "../../scripts/contract-fixtures/scratch";

let root: string;
beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "fleet-fixture-test-"));
});
afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("fixture scratch isolation", () => {
	it("creates private independent run directories without removing previous contents", async () => {
		const first = createFixtureScratch(root);
		await writeFile(join(first, "marker"), "retained");
		const second = createFixtureScratch(root);
		expect(second).not.toBe(first);
		expect((await lstat(second)).mode & 0o777).toBe(0o700);
		expect(await readFile(join(first, "marker"), "utf8")).toBe("retained");
	});

	it("rejects a shared or symlinked scratch base", async () => {
		await chmod(root, 0o777);
		expect(() => createFixtureScratch(root)).toThrow("private directory");
		await chmod(root, 0o700);
		const alias = join(root, "alias");
		await symlink(root, alias);
		expect(() => createFixtureScratch(alias)).toThrow("private directory");
	});
});
