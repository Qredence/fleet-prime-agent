import assert from "node:assert/strict";
import test from "node:test";
import { githubApiUrl, githubReleaseUploadUrl, assertPinnedLegacyTarballUrl } from "../network-guards.mjs";

test("release upload URL is restricted to the canonical repository assets endpoint", () => {
	const base = "https://uploads.github.com/repos/Qredence/fleet-prime-agent/releases/123/assets";
	const validate = (url) => githubReleaseUploadUrl(url, "Qredence", "fleet-prime-agent", 123);
	assert.equal(validate(base + "{?name,label}"), base);
	assert.throws(() => validate(base.replace("uploads.github.com", "uploads.github.com:444")));
	assert.throws(() => validate(base.replace("/assets", "/other")));
	assert.throws(() => validate(base.replace("/123/", "/456/")));
	assert.throws(() => validate(base.replace("Qredence", "other")));
	assert.throws(() => validate(base + "?unexpected=1"));
});

test("API and legacy tarball URLs reject alternate origins and credentials", () => {
	assert.equal(
		githubApiUrl("/repos/Qredence/fleet-prime-agent"),
		"https://api.github.com/repos/Qredence/fleet-prime-agent",
	);
	assert.throws(() => githubApiUrl("https://user@api.github.com/repos/Qredence/fleet-prime-agent"));
	assert.throws(() => githubApiUrl("https://api.github.com:444/repos/Qredence/fleet-prime-agent"));
	assert.throws(() =>
		assertPinnedLegacyTarballUrl(
			"https://pub-728493de92a943e2a9b2d17b4719f318.r2.dev:444/releases/v1.2.3/prime-agent-1.2.3.tgz",
		),
	);
});

test("an invalid upload destination cannot mutate an existing release", async (t) => {
	const fetch = t.mock.method(globalThis, "fetch", () => {
		throw new Error("unexpected network request");
	});
	const { uploadAsset } = await import("../publish-github-release.mjs");
	const release = {
		id: 123,
		uploadUrl: "https://uploads.github.com/repos/Qredence/fleet-prime-agent/releases/456/assets{?name,label}",
		assets: [{ id: 1, name: "SHA256SUMS" }],
	};
	await assert.rejects(
		uploadAsset("unused", release, "Qredence", "fleet-prime-agent", "SHA256SUMS", "unused"),
		/unexpected release/,
	);
	assert.equal(fetch.mock.callCount(), 0);
});
