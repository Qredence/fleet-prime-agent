#!/usr/bin/env node

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileTrusted, trustedPathString } from "./trusted-exec-env.mjs";

const [archive, cli] = process.argv.slice(2);
if (!archive || !cli) throw new Error("Usage: node scripts/check-npm12-install.mjs <tarball> <npm-cli.js>");
const tarball = resolve(archive);
const npmCli = resolve(cli);
const manifest = JSON.parse(
	execFileTrusted("/usr/bin/tar", ["-xOf", tarball, "package/package.json"], { encoding: "utf8" }),
);
if (manifest.name !== "@qredence/fleet") throw new Error("Expected the Fleet release tarball");
const hash = createHash("sha512");
for await (const chunk of createReadStream(tarball)) hash.update(chunk);
const integrity = `sha512-${hash.digest("base64")}`;
const temp = mkdtempSync(join(tmpdir(), "fleet-npm12-"));
const prefix = join(temp, "prefix");
const filename = "/fleet.tgz";
const installSpec = `${manifest.name}@${manifest.version}`;
let origin;
let downloaded = false;
const server = createServer((request, response) => {
	switch (request.url?.toLowerCase()) {
		case "/@qredence%2ffleet":
			response.setHeader("content-type", "application/json");
			response.end(
				JSON.stringify({
					name: manifest.name,
					"dist-tags": { latest: manifest.version },
					versions: { [manifest.version]: { ...manifest, dist: { tarball: origin + filename, integrity } } },
				}),
			);
			return;
		case filename:
			downloaded = true;
			response.setHeader("content-type", "application/octet-stream");
			response.setHeader("content-length", statSync(tarball).size);
			createReadStream(tarball).pipe(response);
			return;
		default:
			response.writeHead(404).end();
	}
});

async function npm(args, env) {
	const proc = spawn(process.execPath, [npmCli, ...args], { cwd: temp, env, stdio: "inherit", timeout: 180_000 });
	const [code, signal] = await once(proc, "exit");
	if (code !== 0) throw new Error(`npm ${args[0]} failed: ${signal ?? code}`);
}

try {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	origin = `http://127.0.0.1:${server.address().port}`;
	const userConfig = join(temp, "user.npmrc");
	const globalConfig = join(temp, "global.npmrc");
	writeFileSync(userConfig, `@qredence:registry=${origin}/\n`);
	writeFileSync(globalConfig, "");
	const env = {
		PATH: trustedPathString(),
		HOME: temp,
		NPM_CONFIG_USERCONFIG: userConfig,
		NPM_CONFIG_GLOBALCONFIG: globalConfig,
		NPM_CONFIG_CACHE: join(temp, "cache"),
	};
	const query = (args) =>
		execFileSync(process.execPath, [npmCli, ...args], { cwd: temp, env, encoding: "utf8" }).trim();
	const npmVersion = query(["--version"]);
	if (!npmVersion.startsWith("12.") || query(["config", "get", "allow-remote"]) !== "none") {
		throw new Error("The release smoke requires npm 12 with its default remote dependency policy");
	}
	console.log(
		`Installing ${installSpec} from a loopback registry with npm ${npmVersion} on Node ${process.versions.node}`,
	);
	await npm(
		["install", "--global", "--prefix", prefix, "--ignore-scripts", "--no-audit", "--no-fund", installSpec],
		env,
	);
	if (!downloaded) throw new Error("npm did not fetch the candidate archive from the fixture registry");
	const installed = join(prefix, "lib", "node_modules", "@qredence", "fleet");
	const installedManifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
	if (installedManifest.version !== manifest.version)
		throw new Error("Installed Fleet version did not match the candidate");
	execFileTrusted(
		process.execPath,
		[
			"--input-type=module",
			"-e",
			"await import(process.argv[1])",
			join(installed, "dist", "web", "server", "server.js"),
		],
		{ cwd: temp, env, stdio: "inherit", timeout: 30_000 },
	);
	console.log("npm 12 named install and packaged server import passed");
} finally {
	server.closeAllConnections();
	server.close();
	rmSync(temp, { recursive: true, force: true });
}
