# Releasing Fleet

Fleet releases publish the `@qredence/fleet` launcher/distribution package and its GitHub release artifacts. The package version is read from `packages/fleet-web/package.json`; Changesets owns versioning and release notes.

## Before the release PR

For a user-visible package change, add a Changeset. Documentation-only, CI-only, and internal changes that do not affect the published package do not need one.

Run the checks relevant to the change, normally:

~~~bash
pnpm run check
pnpm run check:changeset
pnpm run test:release
~~~

Packaging changes should also pass:

~~~bash
pnpm run build:web:release
pnpm run check:package
pnpm run check:web:release
~~~

Use `pnpm run release:pack <output-directory>` to create the release tarball, not a direct `npm pack` of the workspace package. The staging step bundles the stock legacy SDK and its locked runtime dependencies from a frozen pnpm install while retaining the source workspace's checksum-pinned dependency specs. CI installs the resulting archive by name with npm 12 against a local test registry, then runs the existing Node 22.12 launcher smoke on Linux and macOS against that same archive. The native daemon pin and release-publisher credentials are unchanged.

Do not publish or create a release as a local validation step.

## Automated release flow

1. Changes land on `main` with the required CI checks green.
2. The `release-prepare` job runs with the release-automation credentials, computes the next version, and runs `pnpm run release:prepare`. It creates the Changesets release pull request, resumes one whose branch an earlier run already created, or reuses an open one. When Changesets have no release for `@qredence/fleet` — no Changeset files, or only Changesets for other packages — the job logs a no-op and succeeds. A Changeset that names `@qredence/fleet` but produces no release plan still fails the job. When it creates the version commit, it also adds anyone new among the authors of the pull requests merged since the previous release tag to the README's Contributors list (see [Contributors](#contributors)).
3. Review and merge the generated release pull request through the normal protected-branch process.
4. After the release commit passes CI, the `release-publish` job is the production Smart Deployment: it plans a CircleCI deploy marker, publishes the immutable npm version, and creates the matching GitHub release with notes derived from the changelog.
5. Publication uses npm Trusted Publishing (CircleCI OIDC) plus the `github-release` context for the GitHub tag and assets. The job verifies package metadata and checksums, waits for registry visibility, then marks the CircleCI deployment `SUCCESS` or `FAILED`.

Each release lane has a serial group, publication waits for the verified CI artifact, and the guarded scripts handle reruns against the existing release version and artifact expectations. A successful publication is a CircleCI Smart Deployment of `@qredence/fleet` in `production`.

## Release notes

The GitHub release body is derived, never hand-maintained, so it cannot drift from the changelog that Changesets already owns. `scripts/release-notes.mjs` builds it from four sources:

- **What changed** — the `## <version>` section of `packages/fleet-web/CHANGELOG.md`, with the `- <commit>:` prefix stripped from each bullet. Because those entries are the changeset bodies, **the changeset body you write is the release note users read.** Write it for someone deciding whether to upgrade, not for a reviewer reading the diff.
- **Contributors** — the human authors of the pull requests merged into `main` since the previous release tag, one bullet per person with their pull request numbers (`- @Zochory (#304, #305)`). See [Contributors](#contributors).
- **Upgrading** — whether `PRIME_AGENT_RUNTIME.json` moved since the previous release, read by comparing the pin at the previous release tag with the pin in this one.
- **Artifacts** — the two uploaded files, the npm publication and its provenance caveat, and the instruction to verify `SHA256SUMS`.

Notes are written only when the release is created. `release-publish` never patches an existing release body, so editing the notes on GitHub afterwards is safe from a later re-run — which is what the rollback procedure above relies on when it asks you to record an incident in the release notes.

If the changelog records no section for the version being released, the job logs a warning and the notes say the changes could not be derived instead of failing. That is deliberate: notes are written after the npm publish, which cannot be undone, so a missing section must not fail a release that has already shipped.

## Contributors

`scripts/release-contributors.mjs` derives who to credit from GitHub: it compares the previous release tag with the release commit, looks up the pull request that introduced each commit, and keeps merged pull requests into `main` by human authors. Release pull requests (`release/fleet-*`) are skipped, as are bots and automation or AI identities such as Dependabot, GitHub Actions, CodeRabbit, Claude, Codex, Cursor, and Gitar; extend `NON_HUMAN_LOGINS` when a new one appears.

The same contributors feed two places:

- **GitHub release body** — `release-publish` adds a `## Contributors` section before `## Upgrading`. Like the rest of the notes it is written after the npm publish, so a failed lookup logs a warning and omits the section rather than failing a shipped release.
- **README** — `release-prepare` folds new contributors into the list between the `<!-- contributors:start -->` and `<!-- contributors:end -->` markers in `README.md`, so the release pull request carries the README change for review. The list only grows and stays in alphabetical order. A failed lookup leaves the README unchanged with a warning; the next release adds anyone it missed. To credit someone by hand, add a `- [@login](https://github.com/login)` line between the markers.

The release version commit may therefore touch `README.md` alongside the manifest, changelog, and consumed Changesets; `isReleaseVersionFile` in `scripts/release-utils.mjs` is the one list of files that release preparation, the Changeset policy, and the publish gate all accept.

## One-time CircleCI and npm setup

Create these least-privilege contexts in CircleCI:

1. `release-automation`: `GITHUB_TOKEN` with only the repository permissions needed to create or update the release pull request. It is used only by `release-prepare`.
2. `github-release`: `GITHUB_TOKEN` with repository Contents read/write for the release tag, release, and two assets, plus Pull requests read to credit contributors. It is used only after npm has been verified.
3. `npm-dist-tag-deploy`: `NPM_TOKEN` with only the scoped npm dist-tag permission needed to promote an already-published version to `latest`. Restrict it to this project and `main`.
4. `npm-dist-tag-rollback`: `NPM_TOKEN` with only the scoped npm dist-tag permission needed to restore `latest`. Restrict it to this project and `main`.

Restrict both contexts to this project and `main`; for the publishing context, also disallow SSH reruns with the CircleCI expression `pipeline.git.branch == "main" and not job.ssh.enabled`.

Before enabling either release job, verify the context metadata without printing secret values:

~~~bash
circleci context get release-automation --json
circleci context get github-release --json
~~~

Confirm that each response names only `GITHUB_TOKEN`, includes the `fleet-prime-agent` project restriction, and restricts the branch to `main`. Confirm that `github-release` also includes `not job.ssh.enabled`. The release-automation token needs the repository Pull requests and Contents read/write access required to create the generated release PR; the publishing token needs Contents read/write for the tag, release, and assets, and `Pull requests: Read` to credit contributors in the release notes (without it the notes are published without a Contributors section). The release-automation token must be a fine-grained token granted `Pull requests: Read and write` and `Contents: Read and write`. `Pull requests: Read` alone is enough to list pull requests, so a token missing only the write permission fails late, after the job has already created the release branch, and leaves that branch behind.

Configure npm Trusted Publishing for `@qredence/fleet` with the CircleCI organization, project, pipeline-definition, context, and repository details from `.circleci/info.yml` and CircleCI Project Settings. Enable direct `npm publish` and do not use staged publishing in CI. npm's current Trusted Publisher UI always lists staged publishing as allowed; the editable control is direct publish. Do not store `NPM_TOKEN` for publication; the publish job uses the CircleCI OIDC exchange. Dist-tag promotion and rollback remain separate token-authenticated operations. npm package access should require trusted publishing and two-factor authentication as available.

The publish job uses the Node 22.23.2 LTS executor and pins npm 11.15.0. This is separate from the package's minimum runtime of Node 22.12.0 because npm trusted publishing requires npm 11.15.0 and Node 22.14.0 or later.

Which release job failed decides the remedy, because the two recover differently.

`release-publish` failures resume against npm. If a versioning commit passed validation before the publish configuration was fixed, rerun the failed `ci` workflow on that same versioning commit; the job sees the already-published version, verifies the tarball, and continues to the GitHub release. The `release_retry=true` parameter remains accepted for compatibility, but it does not bypass the package-version commit gate or permit publication from a later fix commit.

`release-prepare` failures can strand a branch, because the job creates the release branch before it creates the pull request. A failure in between — a token that cannot write pull requests, a transient API error — leaves `release/fleet-v<version>` on origin with no pull request. Rerunning the same commit now resumes it: the job recognizes its own version commit and opens the pull request for the existing branch. It resumes only a branch whose tip is the version commit this automation created for that version *and* that base, so a leftover branch from a release that already merged, or a branch someone else pushed to, is never adopted. When it refuses, the error names the ref to delete; deleting it and rerunning prepares the version again from scratch.

Because the version-commit subject is matched and not only written, changing its generated shape makes existing release branches unresumable. Closing a release pull request does not abandon the release either: the next run resumes the same branch and opens a new pull request, so stop a release by removing its Changesets or deleting the branch, not by closing the PR.

## Branch protection

Pull requests should report the CircleCI aggregate status `ci/circleci: ci-success`. Keep that status required on `main`.

## Failure and retry handling

Never republish a published version with a different tarball checksum. The publication script refuses that state. Investigate the artifact, tag, registry metadata, and job output; use the release workflow's retry path only after the expected version and checksum are confirmed.

`npm publish` resolves as soon as npm accepts the tarball, but npm processes the version asynchronously afterwards and can take several minutes to expose it in the package metadata document. The publish job therefore polls for visibility for 15 minutes, retrying transient registry failures, before it gives up. A version that never becomes visible fails the job with the budget it used and the resume instruction, but the npm publish has already succeeded, so the version is live and immutable regardless. Re-run the failed `ci` workflow to verify the published tarball and create the GitHub release.

To widen that wait on a slow release, set `FLEET_REGISTRY_VISIBILITY_TIMEOUT_MS` (milliseconds) on the `release-publish` job. It only extends the wait; it never changes which version is published or bypasses the checksum verification.

Do not manually edit generated changelogs or release tags to bypass Changesets. If the release is not ready, fix the source change or release PR and let the guarded job run again.

## CircleCI Smart Deployments

npm publication is a CircleCI Smart Deployment, not a laptop `npm publish`. The Deploys timeline is the source of truth for what shipped:

<https://app.circleci.com/deploys/circleci/SomxVLJYMpo86z6XUrZBUq>

Each deploy records:

- component: `@qredence/fleet`
- environment: `production`
- version: the exact stable `@qredence/fleet` package version

`release-prepare` is not a production deployment. Only `release-publish` plans and updates the `fleet-release` marker around the npm/GitHub publication.

The project has three CircleCI pipeline definitions for this:

| Pipeline | Config | Role |
| --- | --- | --- |
| `fleet-prime-agent` | `.circleci/config.yml` | CI, Changesets prepare, and the production npm Smart Deployment (`release-publish`) |
| `fleet-prime-agent-deploy` | `.circleci/deploy.yml` | Deploys UI deploy pipeline: promote an already-published version to npm `latest` (`fleet-deploy` marker, `type: release` job) |
| `fleet-prime-agent-rollback` | `.circleci/rollback.yml` | Deploys UI rollback pipeline: restore npm `latest` to an older published version (`fleet-rollback` marker) |

The deploy pipeline validates the CircleCI current-version fence and target version before mutating the dist-tag. It never republishes a tarball.

Protection level is Smart Deployments **deploy tracking**: deploy markers plus the deploy and rollback pipelines. There is no `validation` block on the release job, so CircleCI does not run continuous validation or automatic rollback. Operators promote and roll back from the Deploys UI.

Manual rollback from that UI is equivalent to:

~~~bash
circleci deploy rollback <target-version> \
  --component @qredence/fleet \
  --environment production \
  --from <current-version> \
  --reason "<incident reason>"
~~~

The rollback pipeline verifies that npm `latest` still equals `<current-version>` and that `<target-version>` is an already-published older version before running `npm dist-tag add @qredence/fleet@<target-version> latest`. It never unpublishes or repackages an npm version. Publication, dist-tag promotion, and rollback share the `fleet-release-operations` serial group so they cannot race.

For a non-mutating rollback check, run the helper with `ROLLBACK_DRY_RUN=1` and a verified current/target pair. The helper still reads npm metadata and enforces the current-version fence and target validation, but skips `npm dist-tag add`.

## Rollback

Published npm versions are immutable. Do not unpublish a production version as a routine rollback. Use the CircleCI Deploys rollback control, which runs `.circleci/rollback.yml` and moves only the npm `latest` dist-tag.

If the Deploys UI cannot run, pause the release context, identify the last known-good stable version from the Deploys timeline, and move only `latest`:

~~~bash
npm dist-tag add @qredence/fleet@<known-good-version> latest
npm view @qredence/fleet dist-tags versions
~~~

Consumers pinned to the bad version are not rewritten, and existing local installs are unaffected. Fix the source, add a Changeset, and publish a new version after the incident. Record the incident, affected version, restored tag, and follow-up release in the GitHub release notes.

Runtime upgrades are a separate operation; follow `docs/guides/upstream-runtime.md` before releasing a new runtime pin.
