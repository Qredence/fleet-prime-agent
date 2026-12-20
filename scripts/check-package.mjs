#!/usr/bin/env node

import { deepStrictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundledSdk, packFleet, releaseManifest } from "./pack-fleet.mjs";
import { pnpmInvocation } from "./pnpm-command.mjs";
import { compareVersions, NPM_REGISTRY, parseStableVersion } from "./release-utils.mjs";
import { execFileTrusted } from "./trusted-exec-env.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const packageRoot = join(root, "packages", "fleet-web");
const packageManifestPath = join(packageRoot, "package.json");
const REQUIRED_BINS = {
	"fleet-agent": "bin/fleet-prime.mjs",
	"fleet-prime": "bin/fleet-prime.mjs",
};
const ALLOWED_PACKAGE_ROOTS = ["bin/", "dist/"];
const ALLOWED_PACKAGE_FILES = new Set(["package.json", "README.md", "CHANGELOG.md", "LICENSE", "THIRD_PARTY_NOTICES"]);
const EXPECTED_FILES = ["bin", "dist", "CHANGELOG.md", "LICENSE", "README.md", "THIRD_PARTY_NOTICES"];

/**
 * Parses package verification command-line options.
 * @param {string[]} argv - Command-line arguments to parse.
 * @returns {{packagePath: string|undefined, outputDirectory: string|undefined, skipBuild: boolean}} The resolved paths and build option.
 * @throws {Error} If an option is unknown or lacks a required path.
 */
function parseArgs(argv) {
	let packagePath;
	let outputDirectory;
	let skipBuild = false;
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (arg === "--skip-build") {
			skipBuild = true;
			continue;
		}
		if (arg === "--package") {
			const value = argv[++index];
			if (!value || value.startsWith("-")) throw new Error("--package requires a tarball path");
			packagePath = resolve(value);
			continue;
		}
		if (arg.startsWith("--package=")) {
			packagePath = resolve(arg.slice("--package=".length));
			continue;
		}
		if (arg === "--out-dir") {
			const value = argv[++index];
			if (!value || value.startsWith("-")) throw new Error("--out-dir requires a directory path");
			outputDirectory = resolve(value);
			continue;
		}
		if (arg.startsWith("--out-dir=")) {
			outputDirectory = resolve(arg.slice("--out-dir=".length));
			continue;
		}
		if (arg === "--help" || arg === "-h") {
			console.log("Usage: node scripts/check-package.mjs [--package path] [--out-dir directory] [--skip-build]");
			console.log("--skip-build packs an existing release build; all package and smoke checks still run.");
			process.exit(0);
		}
		throw new Error(`Unknown option: ${arg}`);
	}
	return { packagePath, outputDirectory, skipBuild };
}

/**
 * Loads and validates the Fleet package manifest.
 * @param {Object} [options] - Validation options.
 * @param {boolean} [options.requireGeneratedBuild=true] - Whether to require the generated web launcher.
 * @returns {Object} The validated package manifest.
 * @throws {Error} If the manifest or required generated build is invalid or missing.
 */
function readManifest({ requireGeneratedBuild = true } = {}) {
	const manifest = JSON.parse(readFileSync(packageManifestPath, "utf8"));
	if (manifest.name !== "@qredence/fleet") throw new Error(`Unexpected package name: ${manifest.name}`);
	parseStableVersion(manifest.version);
	if (JSON.stringify(Object.keys(manifest.bin ?? {}).sort()) !== JSON.stringify(Object.keys(REQUIRED_BINS).sort())) {
		throw new Error(`Unexpected public bins: ${Object.keys(manifest.bin ?? {}).join(", ")}`);
	}
	for (const [name, path] of Object.entries(REQUIRED_BINS)) {
		if (manifest.bin?.[name] !== path) throw new Error(`Unexpected ${name} bin path: ${manifest.bin?.[name]}`);
	}
	if (manifest.private === true) throw new Error("The public Fleet package must not be private");
	if (manifest.publishConfig?.access !== "public") throw new Error("Fleet must publish with public access");
	if (manifest.publishConfig?.registry !== NPM_REGISTRY) {
		throw new Error(`Fleet must publish only to ${NPM_REGISTRY}`);
	}
	if (
		!Array.isArray(manifest.files) ||
		JSON.stringify([...manifest.files].sort()) !== JSON.stringify([...EXPECTED_FILES].sort())
	) {
		throw new Error(`Unexpected package files allowlist: ${JSON.stringify(manifest.files)}`);
	}
	if (!Array.isArray(manifest.os) || JSON.stringify([...manifest.os].sort()) !== JSON.stringify(["darwin", "linux"])) {
		throw new Error(`Fleet must explicitly support only darwin and linux: ${JSON.stringify(manifest.os)}`);
	}
	if (requireGeneratedBuild && !existsSync(join(packageRoot, "dist", "web", "launcher.mjs"))) {
		throw new Error("Missing generated dist/web/launcher.mjs; build the release runtime first");
	}
	return manifest;
}

/**
 * Validates that a package path is permitted for publication and contains no development artifacts.
 * @param {string} path - The package-relative path to validate.
 * @throws {Error} If the path is not allowed or identifies a development file.
 */
export function assertAllowedPath(path) {
	if (!ALLOWED_PACKAGE_FILES.has(path) && !ALLOWED_PACKAGE_ROOTS.some((prefix) => path.startsWith(prefix))) {
		throw new Error(`Unexpected file in npm package: ${path}`);
	}
	if (/(^|\/)(node_modules|src|test|tests|\.git)(\/|$)|\.(test|spec)\.[^/]+$|\.map$/.test(path)) {
		throw new Error(`Development file leaked into npm package: ${path}`);
	}
}

/**
 * Validates the contents and embedded manifest of a package tarball.
 * @param {string} tarball - The path to the package tarball.
 * @param {object} manifest - The expected source package manifest.
 * @throws {Error} If the tarball contains disallowed paths or its manifest does not match the source manifest.
 */
function inspectTarball(tarball, manifest) {
	const entries = execFileTrusted("/usr/bin/tar", ["-tzf", tarball], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 })
		.trim()
		.split("\n")
		.filter(Boolean)
		.map((entry) => entry.replace(/^package\//, ""));
	for (const path of entries) {
		if (path.startsWith("node_modules/")) {
			// Stock bundled dependencies carry their own published files; keep workspace
			// implementation files and pnpm's private layout out of that exception.
			if (/(^|\/)(?:\.pnpm|\.git|\.bin|\.cache|\.env)(?:\/|$)/.test(path)) {
				throw new Error(`Unexpected file in bundled dependencies: ${path}`);
			}
			continue;
		}
		if (path.endsWith("/")) continue;
		assertAllowedPath(path);
	}
	if (!entries.includes("THIRD_PARTY_NOTICES")) throw new Error("Missing bundled SDK notice");
	const packedManifest = JSON.parse(
		execFileTrusted("/usr/bin/tar", ["-xOf", tarball, "package/package.json"], { encoding: "utf8" }),
	);
	if (
		packedManifest.name !== manifest.name ||
		packedManifest.version !== manifest.version ||
		JSON.stringify(packedManifest.bin ?? {}) !== JSON.stringify(manifest.bin ?? {}) ||
		JSON.stringify([...(packedManifest.os ?? [])].sort()) !== JSON.stringify([...(manifest.os ?? [])].sort()) ||
		packedManifest.publishConfig?.access !== "public" ||
		packedManifest.publishConfig?.registry !== NPM_REGISTRY
	) {
		throw new Error("Tarball package.json does not match the source manifest");
	}
	const { version: sdkVersion } = JSON.parse(readFileSync(join(root, "PRIME_AGENT_RUNTIME.json"), "utf8"));
	const expected = releaseManifest(manifest, sdkVersion);
	deepStrictEqual(packedManifest.dependencies, expected.dependencies, "Unexpected packed dependencies");
	deepStrictEqual(
		packedManifest.optionalDependencies,
		expected.optionalDependencies,
		"Unexpected optional dependencies",
	);
	deepStrictEqual(packedManifest.bundleDependencies, bundledSdk, "Unexpected bundled dependencies");

	const readBundledVersion = (path) =>
		JSON.parse(execFileTrusted("/usr/bin/tar", ["-xOf", tarball, `package/${path}`], { encoding: "utf8" })).version;
	for (const name of [...bundledSdk, "@earendil-works/pi-tui"]) {
		const path = `node_modules/${name}/package.json`;
		if (!entries.includes(path) || readBundledVersion(path) !== sdkVersion) {
			throw new Error(`Missing or mismatched bundled SDK package: ${name}`);
		}
	}
	for (const [name, version] of [
		["glob", "14.0.6"],
		["minimatch", "11.0.10"],
	]) {
		const matches = entries.filter(
			(path) => path.startsWith("node_modules/") && path.endsWith(`node_modules/${name}/package.json`),
		);
		if (matches.length === 0 || matches.some((path) => compareVersions(readBundledVersion(path), version) < 0)) {
			throw new Error(`The bundled ${name} graph is missing or below ${version}`);
		}
	}
	const checksum = createHash("sha256").update(readFileSync(tarball)).digest("hex");
	console.log(`Packed ${basename(tarball)} (${checksum})`);
}

/**
 * Runs the web release smoke test against a package tarball.
 * @param {string} tarball - Path to the package tarball to test.
 */
function runSmoke(tarball) {
	execFileTrusted(process.execPath, [join(root, "scripts", "check-web-release.mjs"), "--package", tarball], {
		cwd: root,
		stdio: "inherit",
	});
}

/**
 * Verifies the package manifest, contents, tarball, and web release smoke test.
 */
function main() {
	const { packagePath: requestedPackage, outputDirectory, skipBuild } = parseArgs(process.argv.slice(2));
	const temporaryDirectory = mkdtempSync(join(tmpdir(), "fleet-package-check-"));
	const destination = outputDirectory ?? temporaryDirectory;
	try {
		mkdirSync(destination, { recursive: true });
		if (!requestedPackage && !skipBuild) {
			const pnpm = pnpmInvocation(["run", "build:web:release"]);
			execFileTrusted(pnpm.command, pnpm.args, { cwd: root, stdio: "inherit" });
		}
		const manifest = readManifest({ requireGeneratedBuild: !requestedPackage });
		const tarball = requestedPackage ?? packFleet(destination);
		if (!existsSync(tarball)) throw new Error(`Package tarball not found: ${tarball}`);
		inspectTarball(tarball, manifest);
		runSmoke(tarball);
		console.log(`Package verification passed for ${manifest.name}@${manifest.version}.`);
	} finally {
		if (!outputDirectory) rmSync(temporaryDirectory, { recursive: true, force: true });
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main();
}
