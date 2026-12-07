#!/usr/bin/env node

// Shape ratchet for web/app.
//
// The incremental refactor removes four kinds of structural debt: Next.js-only
// "use client" directives, oversized source files, manual memoization that the
// React Compiler already covers, and tests living outside their owner's
// tests/ directory. Each metric may only go down. Run `--update` after an
// intentional reduction to lock the new baseline in; an update that raises a
// count is rejected so the ratchet cannot be loosened by accident.

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcRoot = join(appRoot, "src");
const baselinePath = join(appRoot, "app-shape.baseline.json");
const update = process.argv.includes("--update");
const unexpectedArguments = process.argv.slice(2).filter((argument) => argument !== "--update");

const LARGE_FILE_LINES = 700;

if (unexpectedArguments.length > 0) {
	console.error(`Unknown option: ${unexpectedArguments[0]}`);
	process.exit(1);
}

/** @param {string} path */
function isTestFile(path) {
	return /\.(test|spec)\.[cm]?tsx?$/.test(path);
}

/** @param {string} path */
function isSourceFile(path) {
	return /\.[cm]?tsx?$/.test(path) && !isTestFile(path) && !path.endsWith("routeTree.gen.ts");
}

/** @param {string} directory */
function walk(directory) {
	/** @type {Array<string>} */
	const files = [];
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			files.push(...walk(path));
		} else if (isSourceFile(path) || isTestFile(path)) {
			files.push(path);
		}
	}
	return files;
}

/** @param {string} source */
function newlineCount(source) {
	let count = 0;
	for (const character of source) {
		if (character === "\n") count += 1;
	}
	return count;
}

/**
 * @param {string} path
 * @returns {string}
 */
function relativePath(path) {
	return relative(appRoot, path).split(sep).join("/");
}

const files = walk(srcRoot);
const metrics = {
	useClientFiles: 0,
	filesOver700Lines: 0,
	manualMemoHooks: 0,
	testsOutsideTestsDirs: 0,
};
/** @type {Array<string>} */
const useClientPaths = [];
/** @type {Array<{ path: string, lines: number }>} */
const largeFiles = [];
/** @type {Array<{ path: string, count: number }>} */
const memoFiles = [];
/** @type {Array<string>} */
const misplacedTests = [];

for (const path of files) {
	const source = readFileSync(path, "utf8");
	const relativeFile = relativePath(path);

	if (isTestFile(path)) {
		const inTestsDirectory = relativeFile.split("/").includes("tests") || relativeFile.startsWith("src/test/");
		if (!inTestsDirectory) {
			metrics.testsOutsideTestsDirs += 1;
			misplacedTests.push(relativeFile);
		}
		continue;
	}

	if (/^\s*["']use client["'];?\s*$/m.test(source)) {
		metrics.useClientFiles += 1;
		useClientPaths.push(relativeFile);
	}

	const lines = newlineCount(source);
	if (lines > LARGE_FILE_LINES) {
		metrics.filesOver700Lines += 1;
		largeFiles.push({ path: relativeFile, lines });
	}

	const memoCount = (source.match(/\buse(?:Callback|Memo)\s*\(/g) ?? []).length;
	if (memoCount > 0) {
		metrics.manualMemoHooks += memoCount;
		memoFiles.push({ path: relativeFile, count: memoCount });
	}
}

let baseline;
try {
	baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
} catch (error) {
	if (!update) {
		console.error(`Missing or unreadable ${relativePath(baselinePath)}. Run with --update to create it.`);
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	}
}

if (update) {
	const previous = baseline?.metrics;
	if (previous) {
		for (const [name, value] of Object.entries(metrics)) {
			const allowed = previous[name];
			if (typeof allowed === "number" && value > allowed) {
				console.error(`Refusing to raise ${name} from ${allowed} to ${value}. Split or remove code instead.`);
				process.exit(1);
			}
		}
	}
	writeFileSync(
		baselinePath,
		`${JSON.stringify(
			{
				description:
					"web/app structural debt ratchet. Each metric may only decrease. Update with `node scripts/check-app-shape.mjs --update` after a reduction.",
				metrics,
			},
			null,
			2,
		)}\n`,
	);
	console.log(`Updated ${relativePath(baselinePath)}.`);
}

const previousMetrics = baseline?.metrics ?? {};
const labels = {
	useClientFiles: "use client files",
	filesOver700Lines: `files over ${LARGE_FILE_LINES} lines`,
	manualMemoHooks: "manual memo hooks",
	testsOutsideTestsDirs: "tests outside tests/",
};
const failures = [];

console.log("web/app shape:");
for (const [name, value] of Object.entries(metrics)) {
	const allowed = previousMetrics[name];
	const baselineLabel = typeof allowed === "number" ? String(allowed) : "unset";
	console.log(`  ${labels[name].padEnd(26)} ${String(value).padStart(4)}   baseline ${baselineLabel}`);
	if (typeof allowed === "number" && value > allowed) {
		failures.push(`${labels[name]} grew from ${allowed} to ${value}`);
	}
}

if (failures.length > 0) {
	for (const failure of failures) console.error(`FAIL: ${failure}`);
	for (const file of largeFiles.filter((entry) => entry.lines > LARGE_FILE_LINES)) {
		console.error(`  large: ${file.path} (${file.lines} lines)`);
	}
	for (const file of memoFiles.sort((left, right) => right.count - left.count).slice(0, 10)) {
		console.error(`  memo:  ${file.path} (${file.count})`);
	}
	for (const file of misplacedTests.slice(0, 10)) console.error(`  test:  ${file}`);
	console.error("\nApp shape ratchet failed.");
	process.exit(1);
}

let improved = false;
for (const [name, value] of Object.entries(metrics)) {
	const allowed = previousMetrics[name];
	if (typeof allowed === "number" && value < allowed) {
		improved = true;
		console.log(`  improved: ${labels[name]} ${allowed} -> ${value}; run --update to lock it in.`);
	}
}

console.log(improved ? "\nApp shape ratchet passed with improvements." : "\nApp shape ratchet passed.");
