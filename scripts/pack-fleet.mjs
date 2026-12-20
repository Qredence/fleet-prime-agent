#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runtimeFamilyDependencies } from "./check-prime-agent-runtime.mjs";
import { pnpmInvocation } from "./pnpm-command.mjs";
import { execFileTrusted } from "./trusted-exec-env.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const packageRoot = join(root, "packages", "fleet-web");
const workspaceInputs = [
	"package.json",
	"packages/fleet-web/package.json",
	"web/app/package.json",
	"web/protocol/package.json",
	"web/server/package.json",
	"pnpm-lock.yaml",
];
export const bundledSdk = runtimeFamilyDependencies
	.map(({ dependency }) => dependency)
	.sort((left, right) => left.localeCompare(right, "en"));

export function releaseManifest(manifest, sdkVersion) {
	const dependencies = { ...manifest.dependencies };
	for (const name of bundledSdk) {
		if (!dependencies[name]) throw new Error(`Missing legacy SDK dependency: ${name}`);
		dependencies[name] = sdkVersion;
	}
	return { ...manifest, dependencies, bundleDependencies: bundledSdk };
}

// npm pack only includes real directories, so materialize a hoisted production
// tree from the same frozen lock. This does not ship the workspace, run SDK
// install scripts at build time, or modify the stock SDK package contents.
export function packFleet(destination) {
	const stage = mkdtempSync(join(tmpdir(), "fleet-npm-stage-"));
	try {
		for (const file of workspaceInputs) {
			const target = join(stage, file);
			mkdirSync(dirname(target), { recursive: true });
			cpSync(join(root, file), target);
		}
		const settings = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
		writeFileSync(
			join(stage, "pnpm-workspace.yaml"),
			`${settings}\nnodeLinker: hoisted\nsupportedArchitectures:\n  os: [darwin, linux]\n  cpu: [arm64, x64]\n  libc: [glibc, musl]\n`,
		);
		const pnpm = pnpmInvocation([
			"--filter",
			"@qredence/fleet",
			"install",
			"--prod",
			"--frozen-lockfile",
			"--ignore-scripts",
		]);
		execFileTrusted(pnpm.command, pnpm.args, { cwd: stage, stdio: "inherit" });

		const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
		const { version } = JSON.parse(readFileSync(join(root, "PRIME_AGENT_RUNTIME.json"), "utf8"));
		for (const { dependency, lockPackage } of runtimeFamilyDependencies) {
			const installed = JSON.parse(readFileSync(join(stage, "node_modules", dependency, "package.json"), "utf8"));
			// The R2 tarballs keep Prime's package names under the workspace's Pi import aliases.
			if (installed.name !== lockPackage || installed.version !== version) {
				throw new Error(`Staged SDK dependency ${dependency} must be ${lockPackage}@${version}`);
			}
		}
		for (const file of manifest.files) {
			cpSync(join(packageRoot, file), join(stage, file), { recursive: true });
		}
		writeFileSync(join(stage, "package.json"), JSON.stringify(releaseManifest(manifest, version), null, 2));
		mkdirSync(destination, { recursive: true });
		execFileTrusted("npm", ["pack", "--ignore-scripts", "--silent", "--pack-destination", destination], {
			cwd: stage,
			stdio: "inherit",
		});
		const tarball = join(destination, `qredence-fleet-${manifest.version}.tgz`);
		if (!existsSync(tarball)) throw new Error(`npm pack did not produce ${tarball}`);
		return tarball;
	} finally {
		rmSync(stage, { recursive: true, force: true });
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	console.log(packFleet(resolve(process.argv[2] ?? ".")));
}
