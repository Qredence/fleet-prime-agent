#!/usr/bin/env node

// Publishes the GitHub release for a Fleet release from the CircleCI release
// job: creates the release for the pushed tag (reusing it on re-runs) and
// uploads the packed tarball plus SHA256SUMS. Requires GITHUB_TOKEN,
// RELEASE_VERSION, and CIRCLE_SHA1 from the CircleCI environment; the
// canonical repository is pinned in release-utils.mjs. The release notes are
// derived from the changelog, the runtime pin, and the pull requests merged
// since the previous tag by release-notes.mjs and release-contributors.mjs.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sanitizeLogField } from "./log-safety.mjs";
import { githubApiUrl, githubReleaseUploadUrl } from "./network-guards.mjs";
import { collectContributors, describeLookupError } from "./release-contributors.mjs";
import {
	extractVersionSection,
	previousVersion,
	readChangelog,
	readRuntimeVersion,
	releaseNotes,
} from "./release-notes.mjs";
import { RELEASE_REPOSITORY } from "./release-utils.mjs";

const REQUIRED_ENV = ["GITHUB_TOKEN", "RELEASE_VERSION", "CIRCLE_SHA1"];

/**
 * Sends an authenticated request to the GitHub API.
 * @param {string} path - GitHub API path or absolute URL.
 * @param {string} token - GitHub access token.
 * @param {RequestInit} [options] - Fetch options; `body` may be a Buffer.
 * @returns {Promise<Response>} The successful GitHub API response.
 * @throws {Error} If the GitHub API returns a non-success response.
 */
async function githubFetch(path, token, options = {}) {
	const url = githubApiUrl(path);
	const init = {
		...options,
		redirect: "error",
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
			...(options.headers ?? {}),
		},
	};
	// codeql[js/file-access-to-http] githubApiUrl only returns https://api.github.com URLs
	const response = await fetch(url, init); // NOSONAR path is confined to https://api.github.com
	if (!response.ok) {
		const detail = await response.text();
		throw new Error(`GitHub API ${sanitizeLogField(path)} -> HTTP ${response.status}: ${sanitizeLogField(detail)}`);
	}
	return response;
}

/**
 * Resolves a lightweight or annotated Git tag to its commit SHA.
 * @param {string} token - GitHub token with contents read access.
 * @param {string} owner - Repository owner.
 * @param {string} repo - Repository name.
 * @param {string} tag - Tag name without `refs/tags/`.
 * @returns {Promise<string>} The commit SHA targeted by the tag.
 * @throws {Error} If the tag does not resolve to a commit or contains too many annotated-tag indirections.
 */
async function resolveTagCommit(token, owner, repo, tag) {
	const refResponse = await githubFetch(`/repos/${owner}/${repo}/git/ref/tags/${encodeURIComponent(tag)}`, token);
	let object = (await refResponse.json()).object;
	for (let depth = 0; depth < 3; depth += 1) {
		if (object?.type === "commit") return object.sha;
		if (object?.type !== "tag" || !object.sha) {
			throw new Error(`GitHub tag v${tag.replace(/^v/, "")} does not resolve to a commit`);
		}
		const tagResponse = await githubFetch(`/repos/${owner}/${repo}/git/tags/${object.sha}`, token);
		object = (await tagResponse.json()).object;
	}
	throw new Error(`GitHub tag ${tag} contains too many annotated-tag indirections`);
}

/**
 * Verifies that a GitHub release tag points to the expected commit.
 * @param {string} token - GitHub authentication token.
 * @param {string} owner - Repository owner.
 * @param {string} repo - Repository name.
 * @param {string} tag - GitHub tag to verify.
 * @param {string} expectedSha - Commit SHA the tag must reference.
 * @throws {Error} If the tag does not point to the expected commit.
 */
async function assertTagTarget(token, owner, repo, tag, expectedSha) {
	const actualSha = await resolveTagCommit(token, owner, repo, tag);
	if (actualSha !== expectedSha) {
		throw new Error(`GitHub tag ${tag} points to ${actualSha}; expected CircleCI commit ${expectedSha}`);
	}
}

/**
 * Reads the upstream runtime version pinned at an earlier release tag.
 * A missing or unreadable pin degrades to the generic upgrading note rather than failing the release.
 * @param {string} token - GitHub token with contents read access.
 * @param {string} owner - Repository owner.
 * @param {string} repo - Repository name.
 * @param {string|undefined} version - The earlier release version, when it is known.
 * @returns {Promise<string|undefined>} The pinned runtime version, or `undefined` when unavailable.
 */
async function readRuntimeVersionAtTag(token, owner, repo, version) {
	if (!version) return undefined;
	try {
		const response = await githubFetch(
			`/repos/${owner}/${repo}/contents/PRIME_AGENT_RUNTIME.json?ref=v${encodeURIComponent(version)}`,
			token,
		);
		const contents = await response.json();
		if (!contents?.content) return undefined;
		return JSON.parse(Buffer.from(contents.content, "base64").toString("utf8")).version;
	} catch (error) {
		// Degrade to the generic upgrading note, but say so: silently losing the runtime comparison
		// should be visible in the job log.
		console.warn(
			`Warning: could not read the ${sanitizeLogField(version)} runtime pin; the upgrading note will be generic. ` +
				sanitizeLogField(error instanceof Error ? error.message : String(error)),
		);
		return undefined;
	}
}

/**
 * Reads the human contributors of the pull requests merged since an earlier release tag.
 * Credits are a courtesy: these notes are written after the irreversible npm publish, so a failed
 * lookup omits the section with a warning rather than failing a release that has already shipped.
 * @param {string} token - GitHub token with contents and pull request read access.
 * @param {string} owner - Repository owner.
 * @param {string} repo - Repository name.
 * @param {string|undefined} version - The earlier release version, when it is known.
 * @param {string} sha - The commit being released.
 * @returns {Promise<Array<{login: string, pullRequests: number[]}>|undefined>} The contributors, or `undefined` when unavailable.
 */
async function readContributorsSinceTag(token, owner, repo, version, sha) {
	if (!version) return undefined;
	try {
		return await collectContributors({
			owner,
			repo,
			base: `v${version}`,
			head: sha,
			request: async (path) => (await githubFetch(path, token)).json(),
		});
	} catch (error) {
		console.warn(
			`Warning: could not read the pull requests merged since v${version}; the release notes will not credit ` +
				`contributors. ${describeLookupError(error)}`,
		);
		return undefined;
	}
}

/**
 * Uploads a release asset to GitHub's uploads host after validating the upload URL.
 */
async function githubUploadFetch(base, token, { name, method = "POST", headers = {}, body }) {
	const url = name ? `${base}?name=${encodeURIComponent(name)}` : base;
	const init = {
		method,
		redirect: "error",
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
			...headers,
		},
		body,
	};
	// codeql[js/file-access-to-http] githubReleaseUploadUrl only returns https://uploads.github.com for this repo
	const response = await fetch(url, init); // NOSONAR upload host and repository path are checked before fetch
	if (!response.ok) {
		const detail = await response.text();
		throw new Error(`GitHub upload -> HTTP ${response.status}: ${sanitizeLogField(detail)}`);
	}
	return response;
}

/**
 * Finds the release for a version, creating it when necessary and verifying that its tag targets the expected commit.
 * @param {string} token - GitHub token with contents write access.
 * @param {string} version - Release version without the leading `v`.
 * @param {string} owner - Repository owner.
 * @param {string} repo - Repository name.
 * @param {string} sha - Expected commit SHA for the release tag.
 * @returns {{id: number, uploadUrl: string, assets: Array<{id: number, name: string}>}} Release metadata.
 */
async function findOrCreateRelease(token, version, owner, repo, sha) {
	const tag = `v${version}`;
	const lookup = await fetch(githubApiUrl(`/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`), {
		redirect: "error",
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
		},
	});
	if (lookup.ok) {
		const existing = await lookup.json();
		await assertTagTarget(token, owner, repo, tag, sha);
		return {
			id: existing.id,
			uploadUrl: existing.upload_url,
			assets: existing.assets.map((asset) => ({ id: asset.id, name: asset.name })),
		};
	}
	if (lookup.status !== 404) {
		throw new Error(`GitHub release lookup for ${tag} -> HTTP ${lookup.status}: ${await lookup.text()}`);
	}
	const tagLookup = await fetch(githubApiUrl(`/repos/${owner}/${repo}/git/ref/tags/${encodeURIComponent(tag)}`), {
		redirect: "error",
		headers: {
			Authorization: `Bearer ${token}`,
			Accept: "application/vnd.github+json",
			"X-GitHub-Api-Version": "2022-11-28",
		},
	});
	if (tagLookup.ok) {
		await assertTagTarget(token, owner, repo, tag, sha);
	} else if (tagLookup.status !== 404) {
		throw new Error(`GitHub tag lookup for ${tag} -> HTTP ${tagLookup.status}: ${await tagLookup.text()}`);
	}
	// Derived only when a release is actually created, so a re-run does not spend an API call on notes
	// it will not use. findOrCreateRelease never patches an existing release body, which leaves the
	// published notes editable by hand afterwards without a re-run clobbering them.
	const changelog = readChangelog();
	if (!extractVersionSection(changelog, version)) {
		console.warn(
			`Warning: packages/fleet-web/CHANGELOG.md records no "## ${version}" section; ` +
				"the release notes will not describe the changes in this release.",
		);
	}
	const previous = previousVersion(changelog, version);
	const releaseBody = releaseNotes({
		version,
		changelog,
		currentRuntimeVersion: readRuntimeVersion(),
		previousRuntimeVersion: await readRuntimeVersionAtTag(token, owner, repo, previous),
		contributors: await readContributorsSinceTag(token, owner, repo, previous, sha),
	});
	const created = await githubFetch(`/repos/${owner}/${repo}/releases`, token, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			tag_name: tag,
			target_commitish: sha,
			name: `Fleet Prime v${version}`,
			body: releaseBody,
			prerelease: version.includes("-"),
		}),
	});
	const release = await created.json();
	await assertTagTarget(token, owner, repo, tag, sha);
	return {
		id: release.id,
		uploadUrl: release.upload_url,
		assets: [],
	};
}

/**
 * Uploads a release asset, replacing any existing asset with the same name.
 * @param {string} token - GitHub token with contents write access.
 * @param {{id: number, uploadUrl: string, assets: Array<{id: number, name: string}>}} release - The release to attach the asset to.
 * @param {string} owner - Repository owner for upload URL validation.
 * @param {string} repo - Repository name for upload URL validation.
 * @param {string} name - The asset file name.
 * @param {string} path - Path to the asset file.
 */
export async function uploadAsset(token, release, owner, repo, name, path) {
	// Validate the destination and read the intended local asset before any
	// release mutation, including the replacement of an existing asset.
	const base = githubReleaseUploadUrl(release.uploadUrl, owner, repo, release.id);
	const body = readFileSync(path);
	const existing = release.assets.find((asset) => asset.name === name);
	if (existing) {
		await githubFetch(`/releases/assets/${existing.id}`, token, { method: "DELETE" });
	}
	const uploaded = await githubUploadFetch(base, token, {
		name,
		headers: {
			"Content-Type": "application/octet-stream",
			"Content-Length": body.length,
		},
		body,
	});
	const asset = await uploaded.json();
	const safeName = String(asset.name ?? "")
		.replaceAll("\n", "")
		.replaceAll("\r", "");
	console.log(`Uploaded ${safeName} (${Number(asset.size) || 0} bytes) to the release.`);
}

/**
 * Publishes the Fleet GitHub release and its artifact files.
 * @throws {Error} If a required environment variable is missing.
 */
async function main() {
	for (const name of REQUIRED_ENV) {
		if (!process.env[name]) {
			throw new Error(`Missing environment variable ${name}.`);
		}
	}
	const token = process.env.GITHUB_TOKEN;
	const version = process.env.RELEASE_VERSION;
	const { owner, repo } = RELEASE_REPOSITORY;
	const sha = process.env.CIRCLE_SHA1;

	const release = await findOrCreateRelease(token, version, owner, repo, sha);
	const artifactPath = process.env.RELEASE_ARTIFACT ?? `dist-release/qredence-fleet-${version}.tgz`;
	const checksumsPath = process.env.RELEASE_CHECKSUMS ?? "dist-release/SHA256SUMS";
	await uploadAsset(token, release, owner, repo, `qredence-fleet-${version}.tgz`, artifactPath);
	await uploadAsset(token, release, owner, repo, "SHA256SUMS", checksumsPath);
	console.log(`GitHub release v${version} published with the release artifacts.`);
}

// Guarded so importing this module for its behaviour cannot publish anything.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(1);
	});
}
