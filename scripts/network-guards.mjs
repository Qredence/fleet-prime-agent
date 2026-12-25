import { parseStableVersion } from "./release-utils.mjs";

const GITHUB_API_ORIGIN = "https://api.github.com";
const NPM_REGISTRY_ORIGIN = "https://registry.npmjs.org";
const FLEET_PINNED_RELEASE_HOST = "pub-728493de92a943e2a9b2d17b4719f318.r2.dev";
const FLEET_PINNED_RELEASE_ORIGIN = `https://${FLEET_PINNED_RELEASE_HOST}`;

/**
 * Builds a GitHub REST URL from a repository-relative API path.
 * @param {string} path - Path beginning with `/repos/...`.
 * @returns {string} Absolute GitHub API URL.
 */
export function githubApiUrl(path) {
	if (path.startsWith("http://") || path.startsWith("https://")) {
		const url = new URL(path);
		if (url.origin !== GITHUB_API_ORIGIN || url.username || url.password) {
			throw new Error(`Refusing GitHub request outside ${GITHUB_API_ORIGIN}`);
		}
		return url.href;
	}
	if (!path.startsWith("/")) throw new Error(`GitHub API path must start with /: ${path}`);
	return `${GITHUB_API_ORIGIN}${path}`;
}

/**
 * @param {string} url - npm tarball URL from registry metadata.
 * @param {string} [expectedVersion] - Version being published or resumed.
 */
export function assertNpmRegistryTarballUrl(url, expectedVersion) {
	const parsed = new URL(url);
	if (parsed.origin !== NPM_REGISTRY_ORIGIN || parsed.username || parsed.password || parsed.search || parsed.hash) {
		throw new Error(`Refusing tarball download outside ${NPM_REGISTRY_ORIGIN}`);
	}
	const version = expectedVersion ?? parsed.pathname.match(/^\/@qredence\/fleet\/-\/fleet-(.+)\.tgz$/)?.[1];
	parseStableVersion(version);
	const canonical = `${NPM_REGISTRY_ORIGIN}/@qredence/fleet/-/fleet-${version}.tgz`;
	if (parsed.href !== canonical)
		throw new Error("Refusing tarball download outside the requested Fleet package version");
	return canonical;
}

/**
 * @param {string} tarballUrl - Legacy TypeScript runtime tarball URL from the manifest.
 */
export function assertPinnedLegacyTarballUrl(tarballUrl) {
	const parsed = new URL(tarballUrl);
	if (
		parsed.origin !== FLEET_PINNED_RELEASE_ORIGIN ||
		parsed.username ||
		parsed.password ||
		parsed.search ||
		parsed.hash
	) {
		throw new Error("Runtime tarball URL is not a pinned Fleet release host");
	}
	if (!parsed.pathname.includes("/releases/") || !parsed.pathname.endsWith(".tgz")) {
		throw new Error("Runtime tarball URL must point at a versioned release archive");
	}
}

/**
 * @param {string} uploadUrl - GitHub asset upload URL from the release metadata.
 * @param {string} owner - Expected repository owner.
 * @param {string} repo - Expected repository name.
 * @param {number} releaseId - Release selected or created by the publishing job.
 * @returns {string} Normalized upload URL without template query parameters.
 */
export function githubReleaseUploadUrl(uploadUrl, owner, repo, releaseId) {
	const brace = uploadUrl.indexOf("{");
	const normalized = brace === -1 ? uploadUrl : uploadUrl.slice(0, brace);
	const parsed = new URL(normalized);
	if (
		parsed.origin !== "https://uploads.github.com" ||
		parsed.username ||
		parsed.password ||
		parsed.search ||
		parsed.hash
	) {
		throw new Error("Refusing release asset upload outside uploads.github.com");
	}
	if (
		!Number.isSafeInteger(releaseId) ||
		releaseId <= 0 ||
		parsed.pathname !== `/repos/${owner}/${repo}/releases/${releaseId}/assets`
	) {
		throw new Error("Refusing release asset upload for an unexpected release");
	}
	return parsed.href;
}

/**
 * @param {string} version - npm dist-tag value written to local marker state.
 */
export function assertStableVersionString(version) {
	parseStableVersion(version);
}
