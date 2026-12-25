import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { assertAllowedPath } from "../check-package.mjs";
import { bundledSdk, releaseManifest } from "../pack-fleet.mjs";
import { pnpmInvocation } from "../pnpm-command.mjs";
import {
	createVersionPullRequest,
	isResumableVersionCommit,
	prepareRelease,
	releasePlanFromStatus,
	releaseTargetBaselineVersion,
	releaseVersionFromStatus,
	resolveReleaseVersion,
	run as runPrepareRelease,
	syncReadmeContributors,
	versionCommitMessage,
} from "../prepare-release.mjs";
import {
	isPackageVersionCommit,
	publishRelease,
	readRemoteChecksum,
	releaseDecision,
	sha256,
	waitForPublishedVersion,
} from "../publish-release.mjs";
import { releaseMarkerArgs, runReleaseMarker } from "../release-marker.mjs";
import { assertReleaseVersion, compareVersions, isReleaseVersionFile, parseStableVersion } from "../release-utils.mjs";
import { reconcileRollbackMarker, resolveRollbackMarker, rollbackMarkerArgs } from "../rollback-marker.mjs";
import { promoteRelease, rollbackRelease, validateRollback } from "../rollback-release.mjs";

const packageManifest = JSON.parse(
	readFileSync(new URL("../../packages/fleet-web/package.json", import.meta.url), "utf8"),
);
test("the release pins bundled SDK packages without changing workspace specs", () => {
	const source = structuredClone(packageManifest);
	const staged = releaseManifest(source, "0.9.8");
	assert.deepEqual(source, packageManifest);
	assert.deepEqual(staged.bundleDependencies, bundledSdk);
	for (const name of bundledSdk) {
		assert.match(source.dependencies[name], /^https:/);
		assert.equal(staged.dependencies[name], "0.9.8");
	}
	assert.equal(staged.dependencies.react, source.dependencies.react);
	assert.equal(staged.dependencies["react-dom"], source.dependencies["react-dom"]);
	const missing = { ...source, dependencies: {} };
	assert.throws(() => releaseManifest(missing, "0.9.8"), /Missing legacy SDK dependency/);
});

const packageVersion = packageManifest.version;
const [packageMajor, packageMinor, packagePatch] = parseStableVersion(packageVersion);
const nextPatchVersion = `${packageMajor}.${packageMinor}.${packagePatch + 1}`;
const expectedReleaseVersion = resolveReleaseVersion(packageVersion, nextPatchVersion);

function releaseStatus() {
	return { releases: [{ name: "@qredence/fleet", oldVersion: packageVersion, newVersion: nextPatchVersion }] };
}

function response(status, payload = undefined) {
	const body = payload instanceof Uint8Array ? Buffer.from(payload) : payload;
	return {
		status,
		ok: status >= 200 && status < 300,
		async json() {
			if (body && typeof body === "object" && !Buffer.isBuffer(body)) return body;
			return JSON.parse(Buffer.from(body ?? "").toString("utf8"));
		},
		async arrayBuffer() {
			return Buffer.from(body ?? "");
		},
	};
}

test("compares stable versions numerically", () => {
	assert.equal(compareVersions("0.5.10", "0.5.2"), 1);
	assert.equal(compareVersions("0.5.1", "0.5.1"), 0);
	assert.deepEqual(parseStableVersion("0.5.1"), [0, 5, 1]);
});

test("uses CircleCI's pinned pnpm launcher for child processes", () => {
	const previous = process.env.FLEET_PNPM_BIN;
	process.env.FLEET_PNPM_BIN = "/tmp/fleet-pnpm/bin/pnpm.cjs";
	try {
		assert.deepEqual(pnpmInvocation(["run", "check"]), {
			command: process.execPath,
			args: ["/tmp/fleet-pnpm/bin/pnpm.cjs", "run", "check"],
		});
	} finally {
		if (previous === undefined) delete process.env.FLEET_PNPM_BIN;
		else process.env.FLEET_PNPM_BIN = previous;
	}
});

test("rejects a release that is not newer than npm latest", () => {
	assert.throws(
		() => assertReleaseVersion({ packageName: "@qredence/fleet", packageVersion: "0.5.1", publishedLatest: "0.5.1" }),
		/not newer/,
	);
});

test("publishes a new version and resumes an identical already-published version", () => {
	assert.equal(
		releaseDecision({ packageVersion: "0.5.1", latestVersion: "0.5.0", localChecksum: "local" }),
		"publish",
	);
	assert.equal(
		releaseDecision({
			packageVersion: "0.5.1",
			latestVersion: "0.5.1",
			publishedVersion: "0.5.1",
			localChecksum: "same",
			publishedChecksum: "same",
		}),
		"resume",
	);
	assert.throws(
		() =>
			releaseDecision({
				packageVersion: "0.5.1",
				latestVersion: "0.5.1",
				publishedVersion: "0.5.1",
				localChecksum: "local",
				publishedChecksum: "different",
			}),
		/immutable version/,
	);
});

test("detects only package-version commits on main", () => {
	assert.equal(
		isPackageVersionCommit({
			branch: "main",
			readChangedPaths: () => [
				"packages/fleet-web/package.json",
				"packages/fleet-web/CHANGELOG.md",
				".changeset/release.md",
			],
		}),
		true,
	);
	assert.equal(
		isPackageVersionCommit({
			branch: "main",
			readChangedPaths: () => ["packages/fleet-web/package.json", "README.md"],
		}),
		false,
	);
	assert.equal(
		isPackageVersionCommit({
			branch: "main",
			readChangedPaths: () => [
				"packages/fleet-web/package.json",
				"packages/fleet-web/CHANGELOG.md",
				".changeset/release.md",
				"README.md",
			],
		}),
		true,
		"a release commit that credits a new contributor in the README must still publish",
	);
	assert.equal(
		isPackageVersionCommit({
			branch: "main",
			readChangedPaths: () => [
				"packages/fleet-web/package.json",
				"packages/fleet-web/CHANGELOG.md",
				"README.md",
				"docs/README.md",
			],
		}),
		false,
	);
	assert.equal(
		isPackageVersionCommit({
			branch: "feature/release",
			readChangedPaths: () => ["packages/fleet-web/package.json"],
		}),
		false,
	);
	assert.equal(
		isPackageVersionCommit({
			branch: "feature/release",
			forceRelease: true,
			readChangedPaths: () => ["packages/fleet-web/package.json", "packages/fleet-web/CHANGELOG.md"],
		}),
		false,
	);
});

test("builds deploy marker commands for the Fleet production component", () => {
	assert.deepEqual(releaseMarkerArgs({ action: "plan", version: "0.5.9" }), [
		"run",
		"release",
		"plan",
		"fleet-release",
		"--environment-name=production",
		"--component-name=@qredence/fleet",
		"--target-version=0.5.9",
	]);
	assert.deepEqual(
		releaseMarkerArgs({ action: "update", status: "FAILED", failureReason: "release-publish failed" }),
		["run", "release", "update", "fleet-release", "--status=FAILED", "--failure-reason=release-publish failed"],
	);
});

test("does not create a deploy marker for a non-release commit", () => {
	const calls = [];
	assert.equal(
		runReleaseMarker("plan", {}, { isVersionCommitImpl: () => false, execImpl: (args) => calls.push(args) }),
		false,
	);
	assert.deepEqual(calls, []);
});

test("validates npm rollback fencing and published target versions", () => {
	assert.deepEqual(
		validateRollback({
			currentVersion: "0.5.8",
			targetVersion: "0.5.7",
			latestVersion: "0.5.8",
			targetMetadata: { version: "0.5.7" },
		}),
		{ currentVersion: "0.5.8", targetVersion: "0.5.7" },
	);
	assert.throws(
		() =>
			validateRollback({
				currentVersion: "0.5.8",
				targetVersion: "0.5.7",
				latestVersion: "0.5.9",
				targetMetadata: { version: "0.5.7" },
			}),
		/npm latest is 0.5.9/,
	);
	assert.throws(
		() =>
			validateRollback({
				currentVersion: "0.5.8",
				targetVersion: "0.5.7",
				latestVersion: "0.5.8",
				targetMetadata: undefined,
			}),
		/not published/,
	);
	assert.throws(
		() =>
			validateRollback({
				currentVersion: "0.5.8",
				targetVersion: "0.5.8",
				latestVersion: "0.5.8",
				targetMetadata: { version: "0.5.8" },
			}),
		/already active/,
	);
});

test("moves only the npm latest dist-tag after rollback verification", async () => {
	const calls = [];
	const result = await rollbackRelease({
		currentVersion: "0.5.8",
		targetVersion: "0.5.7",
		fetchImpl: async () =>
			response(200, {
				"dist-tags": { latest: "0.5.8" },
				versions: { "0.5.7": { version: "0.5.7" } },
			}),
		distTagAddImpl: async (version) => calls.push(version),
	});
	assert.deepEqual(result, { currentVersion: "0.5.8", targetVersion: "0.5.7" });
	assert.deepEqual(calls, ["0.5.7"]);
});

test("supports a fenced forward npm latest promotion", async () => {
	const calls = [];
	const result = await promoteRelease({
		currentVersion: "0.5.8",
		targetVersion: "0.5.9",
		fetchImpl: async () =>
			response(200, {
				"dist-tags": { latest: "0.5.8" },
				versions: { "0.5.9": { version: "0.5.9" } },
			}),
		distTagAddImpl: async (version) => calls.push(version),
	});
	assert.deepEqual(result, { currentVersion: "0.5.8", targetVersion: "0.5.9" });
	assert.deepEqual(calls, ["0.5.9"]);
});

test("validates a rollback dry run without changing npm", async () => {
	let mutationCalled = false;
	const result = await rollbackRelease({
		currentVersion: "0.5.8",
		targetVersion: "0.5.7",
		dryRun: true,
		fetchImpl: async () =>
			response(200, {
				"dist-tags": { latest: "0.5.8" },
				versions: { "0.5.7": { version: "0.5.7" } },
			}),
		distTagAddImpl: async () => {
			mutationCalled = true;
		},
	});
	assert.deepEqual(result, { currentVersion: "0.5.8", targetVersion: "0.5.7" });
	assert.equal(mutationCalled, false);
});

test("rejects incomplete or failed rollback mutations", async () => {
	await assert.rejects(() => rollbackRelease({ currentVersion: "0.5.8" }), /requires current and target versions/);
	await assert.rejects(
		() =>
			rollbackRelease({
				currentVersion: "0.5.8",
				targetVersion: "0.5.7",
				fetchImpl: async () =>
					response(200, {
						"dist-tags": { latest: "0.5.8" },
						versions: { "0.5.7": { version: "0.5.7" } },
					}),
				distTagAddImpl: async () => {
					throw new Error("dist-tag service unavailable");
				},
			}),
		/dist-tag service unavailable/,
	);
});

test("resolves rollback marker status from the npm latest version", () => {
	assert.deepEqual(rollbackMarkerArgs({ status: "CANCELED" }), [
		"run",
		"release",
		"update",
		"fleet-rollback",
		"--status=CANCELED",
	]);
	assert.deepEqual(rollbackMarkerArgs({ status: "FAILED", failureReason: "npm dist-tag rollback failed" }), [
		"run",
		"release",
		"update",
		"fleet-rollback",
		"--status=FAILED",
		"--failure-reason=npm dist-tag rollback failed",
	]);
	assert.deepEqual(
		resolveRollbackMarker({
			requestedStatus: "CANCELED",
			currentVersion: "0.5.8",
			targetVersion: "0.5.7",
			latestVersion: "0.5.7",
		}),
		{ status: "SUCCESS" },
	);
	assert.deepEqual(
		resolveRollbackMarker({
			requestedStatus: "CANCELED",
			currentVersion: "0.5.8",
			targetVersion: "0.5.7",
			latestVersion: "0.5.8",
		}),
		{ status: "CANCELED" },
	);
	assert.deepEqual(
		resolveRollbackMarker({
			requestedStatus: "SUCCESS",
			currentVersion: "0.5.8",
			targetVersion: "0.5.7",
			latestVersion: "0.5.6",
		}),
		{
			status: "FAILED",
			failureReason: "npm latest is 0.5.6; expected 0.5.7 (rollback target) or 0.5.8 (current version)",
		},
	);
});

test("reconciles rollback markers and skips a second terminal update", async () => {
	const statePath = join(mkdtempSync(join(tmpdir(), "fleet-rollback-marker-")), "state.json");
	const calls = [];
	const options = {
		currentVersion: "0.5.8",
		targetVersion: "0.5.7",
		requestedStatus: "FAILED",
		fetchImpl: async () =>
			response(200, {
				"dist-tags": { latest: "0.5.7" },
				versions: { "0.5.7": { version: "0.5.7" } },
			}),
		execImpl: async (args) => calls.push(args),
		statePath,
	};
	try {
		assert.deepEqual(await reconcileRollbackMarker(options), {
			status: "SUCCESS",
			latestVersion: "0.5.7",
			skipped: false,
		});
		assert.deepEqual(calls, [rollbackMarkerArgs({ status: "SUCCESS" })]);
		assert.deepEqual(await reconcileRollbackMarker(options), {
			status: "SUCCESS",
			latestVersion: "0.5.7",
			skipped: true,
		});
		assert.deepEqual(calls, [rollbackMarkerArgs({ status: "SUCCESS" })]);
	} finally {
		rmSync(statePath, { force: true });
		rmSync(statePath.replace(/\/state\.json$/, ""), { recursive: true, force: true });
	}
});

test("does not retry a rollback marker after a terminal update error", async () => {
	const stateDirectory = mkdtempSync(join(tmpdir(), "fleet-rollback-marker-terminal-"));
	const statePath = join(stateDirectory, "state.json");
	const calls = [];
	const options = {
		currentVersion: "0.5.8",
		targetVersion: "0.5.7",
		requestedStatus: "FAILED",
		fetchImpl: async () =>
			response(200, {
				"dist-tags": { latest: "0.5.8" },
				versions: { "0.5.7": { version: "0.5.7" } },
			}),
		execImpl: async (args) => {
			calls.push(args);
			throw new Error("release is already terminal");
		},
		statePath,
	};
	try {
		await assert.rejects(() => reconcileRollbackMarker(options), /already terminal/);
		assert.deepEqual(await reconcileRollbackMarker(options), {
			status: "FAILED",
			latestVersion: "0.5.8",
			skipped: true,
		});
		assert.equal(calls.length, 1);
	} finally {
		rmSync(stateDirectory, { recursive: true, force: true });
	}
});

test("enforces the packed artifact allowlist", () => {
	assert.doesNotThrow(() => assertAllowedPath("bin/fleet-prime.mjs"));
	assert.doesNotThrow(() => assertAllowedPath("dist/web/server/server.js"));
	assert.throws(() => assertAllowedPath("src/server.ts"), /Unexpected file/);
	assert.throws(() => assertAllowedPath("dist/test/fixture.js"), /Development file/);
	assert.throws(() => assertAllowedPath("dist/client/app.js.map"), /Development file/);
});

test("reuses an existing release pull request without versioning again", async () => {
	const calls = [];
	const result = await createVersionPullRequest("token", "0.5.1", "base-sha", {
		githubRequestImpl: async (path) => {
			calls.push(path);
			return [{ html_url: "https://github.com/Qredence/fleet-prime-agent/pull/1" }];
		},
	});
	assert.equal(result, undefined);
	assert.deepEqual(calls, [
		"/repos/Qredence/fleet-prime-agent/pulls?state=open&head=Qredence%3Arelease%2Ffleet-v0.5.1&per_page=1",
	]);
});

test("does not create a second release pull request while another is open", async () => {
	const calls = [];
	const result = await createVersionPullRequest("token", "0.5.2", "base-sha", {
		githubRequestImpl: async (path) => {
			calls.push(path);
			if (path.includes("head=")) return [];
			return [
				{
					html_url: "https://github.com/Qredence/fleet-prime-agent/pull/1",
					head: {
						ref: "release/fleet-v0.5.1",
						repo: { full_name: "Qredence/fleet-prime-agent" },
					},
				},
			];
		},
		githubRequestAllow404Impl: async () => {
			throw new Error("branch lookup should not run while another release PR is open");
		},
	});
	assert.equal(result, undefined);
	assert.deepEqual(calls, [
		"/repos/Qredence/fleet-prime-agent/pulls?state=open&head=Qredence%3Arelease%2Ffleet-v0.5.2&per_page=1",
		"/repos/Qredence/fleet-prime-agent/pulls?state=open&base=main&per_page=100",
	]);
});

test("pins the release version commit subject", () => {
	assert.equal(versionCommitMessage("0.5.1"), "chore(release): version @qredence/fleet 0.5.1");
});

test("resumes a release branch this automation created for this version and base", async () => {
	const calls = [];
	const branchLookups = [];
	const pullRequests = [];
	const result = await createVersionPullRequest("token", "0.5.1", "base-sha", {
		githubRequestImpl: async (path, _token, options) => {
			calls.push(path);
			if (path.includes("head=")) return [];
			if (path.includes("base=main")) return [];
			if (path.endsWith("/git/commits/tip-sha")) {
				return { message: versionCommitMessage("0.5.1"), parents: [{ sha: "base-sha" }] };
			}
			pullRequests.push(JSON.parse(options.body));
			return { html_url: "https://github.com/Qredence/fleet-prime-agent/pull/7" };
		},
		githubRequestAllow404Impl: async (path) => {
			branchLookups.push(path);
			return { ref: "refs/heads/release/fleet-v0.5.1", object: { sha: "tip-sha", type: "commit" } };
		},
	});
	assert.equal(result, undefined);
	assert.deepEqual(branchLookups, ["/repos/Qredence/fleet-prime-agent/git/ref/heads/release%2Ffleet-v0.5.1"]);
	// The ordered calls prove the early return: no tree, commit or ref was re-created.
	assert.deepEqual(calls, [
		"/repos/Qredence/fleet-prime-agent/pulls?state=open&head=Qredence%3Arelease%2Ffleet-v0.5.1&per_page=1",
		"/repos/Qredence/fleet-prime-agent/pulls?state=open&base=main&per_page=100",
		"/repos/Qredence/fleet-prime-agent/git/commits/tip-sha",
		"/repos/Qredence/fleet-prime-agent/pulls",
	]);
	assert.deepEqual(pullRequests, [
		{
			title: "chore(release): @qredence/fleet@0.5.1",
			head: "release/fleet-v0.5.1",
			base: "main",
			body: "This release PR was generated from the accumulated Changesets.\n\nAfter merge, CircleCI will build, verify, and publish @qredence/fleet@0.5.1.",
		},
	]);
});

test("refuses to resume a version commit built on a different base", async () => {
	const calls = [];
	await assert.rejects(
		createVersionPullRequest("token", "0.5.2", "base-sha", {
			githubRequestImpl: async (path) => {
				calls.push(path);
				if (path.includes("head=")) return [];
				if (path.includes("base=main")) return [];
				return { message: versionCommitMessage("0.5.2"), parents: [{ sha: "older-sha" }] };
			},
			githubRequestAllow404Impl: async () => ({ object: { sha: "tip-sha" } }),
		}),
		/already exists without an open pull request; refusing to overwrite it/,
	);
	assert.deepEqual(calls, [
		"/repos/Qredence/fleet-prime-agent/pulls?state=open&head=Qredence%3Arelease%2Ffleet-v0.5.2&per_page=1",
		"/repos/Qredence/fleet-prime-agent/pulls?state=open&base=main&per_page=100",
		"/repos/Qredence/fleet-prime-agent/git/commits/tip-sha",
	]);
});

test("refuses a merge tip left by an already-merged release branch", async () => {
	await assert.rejects(
		createVersionPullRequest("token", "0.5.3", "base-sha", {
			githubRequestImpl: async (path) => {
				if (path.includes("head=")) return [];
				if (path.includes("base=main")) return [];
				return { message: versionCommitMessage("0.5.3"), parents: [{ sha: "base-sha" }, { sha: "other" }] };
			},
			githubRequestAllow404Impl: async () => ({ object: { sha: "tip-sha" } }),
		}),
		/refusing to overwrite it/,
	);
});

test("refuses a release branch whose ref body carries no tip", async () => {
	await assert.rejects(
		createVersionPullRequest("token", "0.5.4", "base-sha", {
			githubRequestImpl: async (path) => {
				if (path.includes("head=")) return [];
				if (path.includes("base=main")) return [];
				throw new Error(`no commit lookup expected: ${path}`);
			},
			githubRequestAllow404Impl: async () => ({ ref: "refs/heads/release/fleet-v0.5.4" }),
		}),
		/could not be read/,
	);
});

test("accepts only an exact subject match when resuming", () => {
	const parents = [{ sha: "base-sha" }];
	assert.equal(
		isResumableVersionCommit({
			commit: { message: versionCommitMessage("0.5.1"), parents },
			version: "0.5.1",
			baseSha: "base-sha",
		}),
		true,
	);
	// The Git Data API stores a bare subject; a locally created commit ends in a newline.
	assert.equal(
		isResumableVersionCommit({
			commit: { message: `${versionCommitMessage("0.5.1")}\n`, parents },
			version: "0.5.1",
			baseSha: "base-sha",
		}),
		true,
	);
	assert.equal(
		isResumableVersionCommit({
			commit: { message: versionCommitMessage("0.5.2"), parents },
			version: "0.5.1",
			baseSha: "base-sha",
		}),
		false,
	);
	assert.equal(
		isResumableVersionCommit({
			commit: { message: versionCommitMessage("0.5.1"), parents: [] },
			version: "0.5.1",
			baseSha: "base-sha",
		}),
		false,
	);
	assert.equal(isResumableVersionCommit({ commit: undefined, version: "0.5.1", baseSha: "base-sha" }), false);
});

test("dry-runs release preparation without requiring GitHub credentials", async () => {
	const previousBranch = process.env.CIRCLE_BRANCH;
	process.env.CIRCLE_BRANCH = "main";
	try {
		const result = await prepareRelease({
			baseSha: "base-sha",
			status: releaseStatus(),
			dryRun: true,
		});
		assert.deepEqual(result, {
			prepared: false,
			dryRun: true,
			plan: { packageName: "@qredence/fleet", currentVersion: packageVersion, version: expectedReleaseVersion },
		});
	} finally {
		if (previousBranch === undefined) delete process.env.CIRCLE_BRANCH;
		else process.env.CIRCLE_BRANCH = previousBranch;
	}
});

test("treats no pending Changesets as a release-preparation no-op", async () => {
	const result = await prepareRelease({ status: null, branch: "main" });
	assert.deepEqual(result, { prepared: false });
});

test("treats Changesets for other packages as a release-preparation no-op", async () => {
	const webChangeset = '---\n"@qredence/web": patch\n---\n\nPrivate package note.\n';
	assert.equal(
		releaseVersionFromStatus({ releases: [{ name: "@qredence/web", oldVersion: "0.0.1", newVersion: "0.0.2" }] }, [
			webChangeset,
		]),
		undefined,
	);
	const result = await prepareRelease({
		status: { releases: [{ name: "@qredence/web", oldVersion: "0.0.1", newVersion: "0.0.2" }] },
		changesetSources: [webChangeset],
		branch: "main",
	});
	assert.deepEqual(result, { prepared: false });
});

test("fails when a @qredence/fleet Changeset is missing from the release plan", async () => {
	const fleetChangeset = '---\n"@qredence/fleet": patch\n---\n\nMissing from the plan.\n';
	assert.throws(
		() => releaseVersionFromStatus({ releases: [] }, [fleetChangeset]),
		/no release plan for @qredence\/fleet/,
	);
	await assert.rejects(
		prepareRelease({
			status: { releases: [] },
			changesetSources: [fleetChangeset],
			branch: "main",
		}),
		/no release plan for @qredence\/fleet/,
	);
});

test("prints no version for an empty release plan and the planned version for a patch plan", async () => {
	const noVersionOutput = [];
	await runPrepareRelease(["--print-version"], {
		readStatus: () => undefined,
		log: (message) => noVersionOutput.push(message),
	});
	assert.deepEqual(noVersionOutput, []);

	const versionOutput = [];
	await runPrepareRelease(["--print-version"], {
		readStatus: releaseStatus,
		log: (message) => versionOutput.push(message),
	});
	assert.deepEqual(versionOutput, [expectedReleaseVersion]);
	assert.equal(releaseVersionFromStatus(undefined), undefined);
	assert.equal(releaseVersionFromStatus(releaseStatus()), expectedReleaseVersion);
});

test("uses the Changesets planned version", () => {
	assert.equal(resolveReleaseVersion("0.5.1", "0.5.2"), "0.5.2");
	assert.equal(resolveReleaseVersion("0.5.2", "0.5.3"), "0.5.3");
	assert.equal(releaseTargetBaselineVersion("0.5.5"), "0.5.4");
});

test("requires CircleCI to provide the release version before creating a release PR", async () => {
	const previousVersion = process.env.FLEET_RELEASE_VERSION;
	delete process.env.FLEET_RELEASE_VERSION;
	try {
		await assert.rejects(
			prepareRelease({
				token: "token",
				baseSha: "base-sha",
				branch: "main",
				status: releaseStatus(),
			}),
			/FLEET_RELEASE_VERSION is required/,
		);
	} finally {
		if (previousVersion === undefined) delete process.env.FLEET_RELEASE_VERSION;
		else process.env.FLEET_RELEASE_VERSION = previousVersion;
	}
});

test("rejects release preparation from a non-main branch", async () => {
	await assert.rejects(
		prepareRelease({
			baseSha: "base-sha",
			branch: "feature/release",
			status: releaseStatus(),
			dryRun: true,
		}),
		/must run on main, found feature\/release/,
	);
});

test("verifies a registry tarball with an injected fetch implementation", async () => {
	const bytes = Buffer.from("published tarball");
	const calls = [];
	const checksum = await readRemoteChecksum({
		version: "0.5.1",
		metadata: { dist: { tarball: "https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.1.tgz" } },
		fetchImpl: async (url, options) => {
			calls.push(url);
			assert.equal(options.redirect, "error");
			return response(200, bytes);
		},
	});
	assert.equal(checksum, "1d7164eca77a618c053944fada94250e17034176840053af8b02962792abd89a");
	assert.deepEqual(calls, ["https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.1.tgz"]);
});

test("waits for registry visibility with deterministic polling", async () => {
	let calls = 0;
	const requestHeaders = [];
	const metadata = {
		version: "0.5.1",
		dist: { tarball: "https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.1.tgz" },
	};
	const result = await waitForPublishedVersion({
		version: "0.5.1",
		fetchImpl: async (_url, options) => {
			calls += 1;
			requestHeaders.push(options.headers);
			return calls === 1 ? response(404) : response(200, { versions: { "0.5.1": metadata } });
		},
		sleepImpl: async () => {},
	});
	assert.deepEqual(result, metadata);
	assert.equal(calls, 2);
	assert.deepEqual(requestHeaders, [
		{ Accept: "application/json", "Cache-Control": "no-cache" },
		{ Accept: "application/json", "Cache-Control": "no-cache" },
	]);
});

test("retries transient registry failures until the version becomes visible", async () => {
	let calls = 0;
	const metadata = {
		version: "0.5.1",
		dist: { tarball: "https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.1.tgz" },
	};
	const result = await waitForPublishedVersion({
		version: "0.5.1",
		fetchImpl: async () => {
			calls += 1;
			if (calls === 1) return response(503);
			if (calls === 2) throw new Error("socket hang up");
			return response(200, { versions: { "0.5.1": metadata } });
		},
		sleepImpl: async () => {},
	});
	assert.deepEqual(result, metadata);
	assert.equal(calls, 3);
});

test("reports the real visibility budget and the resume path when the registry stays silent", async () => {
	await assert.rejects(
		waitForPublishedVersion({
			version: "0.5.1",
			fetchImpl: async () => response(404),
			sleepImpl: async () => {},
			timeoutMs: 3000,
		}),
		(error) => {
			assert.match(error.message, /did not expose @qredence\/fleet@0\.5\.1 within 3 seconds of publishing/);
			assert.match(error.message, /re-run the release-publish job to verify it and resume the GitHub release/);
			assert.doesNotMatch(error.message, /30 seconds/);
			return true;
		},
	);
});

test("surfaces the last registry error when the visibility wait expires", async () => {
	await assert.rejects(
		waitForPublishedVersion({
			version: "0.5.1",
			fetchImpl: async () => {
				throw new Error("registry unavailable");
			},
			sleepImpl: async () => {},
			timeoutMs: 3000,
		}),
		/last registry error: registry unavailable/,
	);
});

test("honors a registry visibility timeout override and rejects an invalid one", async () => {
	assert.deepEqual(
		await waitForPublishedVersion({
			version: "0.5.1",
			fetchImpl: async () => response(200, { versions: { "0.5.1": { version: "0.5.1" } } }),
			sleepImpl: async () => {},
		}),
		{ version: "0.5.1" },
	);
	process.env.FLEET_REGISTRY_VISIBILITY_TIMEOUT_MS = "soon";
	try {
		await assert.rejects(
			waitForPublishedVersion({ version: "0.5.1", fetchImpl: async () => response(404) }),
			/FLEET_REGISTRY_VISIBILITY_TIMEOUT_MS must be a positive number of milliseconds, received soon/,
		);
	} finally {
		delete process.env.FLEET_REGISTRY_VISIBILITY_TIMEOUT_MS;
	}
});

test("publishes a new version once and verifies the post-publish tarball", async () => {
	const directory = mkdtempSync(join(tmpdir(), "fleet-release-test-"));
	const artifact = join(directory, "qredence-fleet-0.5.1.tgz");
	const bytes = Buffer.from("verified release artifact");
	writeFileSync(artifact, bytes);
	let versionLookups = 0;
	let npmPublishes = 0;
	let githubReleaseEnvironment;
	const publishedMetadata = {
		version: "0.5.1",
		dist: { tarball: "https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.1.tgz" },
	};
	try {
		const result = await publishRelease({
			manifest: {
				name: "@qredence/fleet",
				version: "0.5.1",
				publishConfig: { registry: "https://registry.example.test" },
			},
			artifact,
			isPackageVersionCommitImpl: () => true,
			fetchImpl: async (url) => {
				if (url === "https://registry.npmjs.org/%40qredence%2Ffleet") {
					versionLookups += 1;
					return versionLookups < 3
						? response(200, { "dist-tags": { latest: "0.5.0" }, versions: {} })
						: response(200, { "dist-tags": { latest: "0.5.0" }, versions: { "0.5.1": publishedMetadata } });
				}
				if (url === publishedMetadata.dist.tarball) return response(200, bytes);
				throw new Error(`Unexpected registry request: ${url}`);
			},
			publishToNpmImpl: () => {
				npmPublishes += 1;
			},
			publishGithubReleaseImpl: (environment) => {
				githubReleaseEnvironment = environment;
			},
			waitForPublishedVersionImpl: async ({ fetchImpl, version }) =>
				waitForPublishedVersion({ fetchImpl, version, sleepImpl: async () => {} }),
		});
		assert.deepEqual(result, { published: true, skipped: false, version: "0.5.1" });
		assert.equal(npmPublishes, 1);
		assert.equal(
			readFileSync(githubReleaseEnvironment.RELEASE_CHECKSUMS, "utf8"),
			`${sha256(artifact)}  qredence-fleet-0.5.1.tgz\n`,
		);
		assert.equal(githubReleaseEnvironment.RELEASE_VERSION, "0.5.1");
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("resumes an already-published version without a second npm publish", async () => {
	const directory = mkdtempSync(join(tmpdir(), "fleet-release-resume-test-"));
	const artifact = join(directory, "qredence-fleet-0.5.1.tgz");
	const bytes = Buffer.from("verified release artifact");
	writeFileSync(artifact, bytes);
	const publishedMetadata = {
		version: "0.5.1",
		dist: { tarball: "https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.1.tgz" },
	};
	let githubReleaseCalls = 0;
	try {
		const result = await publishRelease({
			manifest: {
				name: "@qredence/fleet",
				version: "0.5.1",
				publishConfig: { registry: "https://registry.example.test" },
			},
			artifact,
			isPackageVersionCommitImpl: () => true,
			fetchImpl: async (url) => {
				if (url === "https://registry.npmjs.org/%40qredence%2Ffleet")
					return response(200, { "dist-tags": { latest: "0.5.1" }, versions: { "0.5.1": publishedMetadata } });
				if (url === publishedMetadata.dist.tarball) return response(200, bytes);
				throw new Error(`Unexpected registry request: ${url}`);
			},
			publishToNpmImpl: () => {
				throw new Error("immutable version was republished");
			},
			publishGithubReleaseImpl: () => {
				githubReleaseCalls += 1;
			},
		});
		assert.deepEqual(result, { published: false, skipped: false, version: "0.5.1" });
		assert.equal(githubReleaseCalls, 1);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test("derives the single-package release plan from Changesets status", () => {
	assert.deepEqual(releasePlanFromStatus(releaseStatus()), {
		packageName: "@qredence/fleet",
		currentVersion: packageVersion,
		version: expectedReleaseVersion,
	});
	assert.throws(() => releasePlanFromStatus({ releases: [] }), /no release plan/);
});

test("classifies the files a release version commit may touch", () => {
	for (const path of [
		"packages/fleet-web/package.json",
		"packages/fleet-web/CHANGELOG.md",
		"README.md",
		".changeset/brave-owls-sing.md",
	]) {
		assert.equal(isReleaseVersionFile(path), true, path);
	}
	for (const path of [
		".changeset/README.md",
		".changeset/config.json",
		"docs/README.md",
		"packages/fleet-web/README.md",
	]) {
		assert.equal(isReleaseVersionFile(path), false, path);
	}
});

test("credits the contributors merged since the previous release tag in the README", async () => {
	const lookups = [];
	const written = [];
	const changed = await syncReadmeContributors({
		token: "token",
		previousVersion: "0.10.1",
		baseSha: "base-sha",
		githubRequestImpl: async (path, token) => {
			lookups.push([path, token]);
			return {};
		},
		collectContributorsImpl: async ({ owner, repo, base, head, request }) => {
			assert.deepEqual(
				{ owner, repo, base, head },
				{
					owner: "Qredence",
					repo: "fleet-prime-agent",
					base: "v0.10.1",
					head: "base-sha",
				},
			);
			await request("/probe");
			return [{ login: "alice", pullRequests: [320] }];
		},
		writeReadmeImpl: (contributors) => {
			written.push(contributors);
			return true;
		},
	});
	assert.equal(changed, true);
	assert.deepEqual(lookups, [["/probe", "token"]]);
	assert.deepEqual(written, [[{ login: "alice", pullRequests: [320] }]]);
});

test("leaves the README alone when contributors cannot be read", async () => {
	const changed = await syncReadmeContributors({
		token: "token",
		previousVersion: "0.10.1",
		baseSha: "base-sha",
		githubRequestImpl: async () => ({}),
		collectContributorsImpl: async () => {
			throw new Error("HTTP 403");
		},
		writeReadmeImpl: () => {
			throw new Error("the README must not be written after a failed lookup");
		},
	});
	assert.equal(changed, false);
	assert.equal(
		await syncReadmeContributors({
			token: "token",
			previousVersion: undefined,
			baseSha: "base-sha",
			githubRequestImpl: async () => {
				throw new Error("no lookup without a previous release");
			},
			writeReadmeImpl: () => {
				throw new Error("no write without a previous release");
			},
		}),
		false,
	);
});

test("published tarball verification is bound to the exact registry and Fleet version", async () => {
	for (const tarball of [
		"https://example.invalid/@qredence/fleet/-/fleet-0.5.1.tgz",
		"https://registry.npmjs.org:444/@qredence/fleet/-/fleet-0.5.1.tgz",
		"https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.2.tgz",
		"https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.1.tgz?extra=1",
	]) {
		await assert.rejects(
			() =>
				readRemoteChecksum({
					version: "0.5.1",
					metadata: { version: "0.5.1", dist: { tarball } },
					fetchImpl: async () => assert.fail("Unvalidated download should not execute"),
				}),
			/Refusing tarball download/,
		);
	}
	await assert.rejects(
		readRemoteChecksum({
			version: "0.5.1",
			metadata: {
				version: "0.5.2",
				dist: { tarball: "https://registry.npmjs.org/@qredence/fleet/-/fleet-0.5.2.tgz" },
			},
			fetchImpl: async () => assert.fail("Unvalidated download should not execute"),
		}),
		/Refusing tarball download/,
	);
});

test("non-string or noncanonical registry versions are rejected", () => {
	for (const latestVersion of [["0.5.7"], "0.5.7\n"]) {
		assert.throws(
			() =>
				resolveRollbackMarker({
					requestedStatus: "SUCCESS",
					currentVersion: "0.5.8",
					targetVersion: "0.5.7",
					latestVersion,
				}),
			/Expected a stable semver version/,
		);
	}
});
