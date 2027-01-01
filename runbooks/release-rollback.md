# Release and rollback runbook

How a release of `@hivecommons/promptargs` ships, and how to back out a bad one.

## How a release ships

1. A PR bumps `version` in `package.json` and merges to `main`.
2. `auto-release.yml` creates the GitHub release `v<version>` if none exists.
3. `auto-release.yml` explicitly dispatches `release.yml` with the release tag, which builds, verifies `dist/` is in sync with `src/`, runs the tests, checks the tag matches `package.json`, and runs `npm publish --provenance`.

Human-published GitHub releases also trigger the same `release.yml` publish path. Releases created with `GITHUB_TOKEN` do not trigger release-event workflows, so the automatic path needs the explicit dispatch and `actions: write` permission.

A green `Auto Release` run only means the GitHub release was created and the publish was dispatched. The npm publish happens in the `Release` run it starts, so check that run (or `npm view @hivecommons/promptargs version`) before calling the release live — see [Verify a release](#verify-a-release).

After publishing, `release.yml` checks the exact tagged version on the public npm registry up to 12 times, waiting 30 seconds between attempts (about 6 minutes), because npm can report the package as "being processed" for a few minutes after a successful publish. A successful run confirms that version is available.

A failure in step 3 can leave a GitHub release without a matching npm version. When a `release.yml` run fails, its `report-failure` job opens (or comments on) a `Release publish failed: <tag>` issue pointing at the failed run — the dispatched run is owned by `github-actions[bot]`, so GitHub itself notifies no one and that issue is the signal. If `auto-release.yml` itself fails (including a rejected `release.yml` dispatch), no `Release` run exists to report it, so its own `report-failure` job opens (or comments on) an `Auto Release failed: <tag>` issue instead. If only the post-publish verification failed, check the registry before retrying: publication may have succeeded, and npm versions cannot be republished.

## Verify a release

```bash
npm view @hivecommons/promptargs version dist-tags
(cd "$(mktemp -d)" && npx --yes @hivecommons/promptargs@<version> --help)
gh release view v<version> --repo hivecommons/promptargs
gh run list --workflow release.yml --repo hivecommons/promptargs --limit 3
```

Keep the `cd` in the `npx` line. Inside a promptargs checkout at that same version, `npx` resolves the spec to the checkout instead of the registry and fails with `promptargs: not found`, which says nothing about the published package.

## Roll back a bad release

npm versions are immutable. Never try to republish the same version.

The `npm dist-tag` and `npm deprecate` commands below run against the live npm registry under a package owner's own `npm login` on their machine. `release.yml` publishes through npm Trusted Publishing and holds no npm token, so there is no workflow that can run them for you; a responder who is not a package owner needs one who is to run them.

1. **Stop new installs of the bad version.** Point `latest` at the last good version:
   ```bash
   npm dist-tag add @hivecommons/promptargs@<good-version> latest
   ```
   Pointing `latest` below 0.11.3 also reverts the tool lookup change (#549): `git` and `gh` are again run by bare name through a shell, so relative and empty `PATH` entries are searched for them and, on Windows, so is the working directory. Choose 0.11.3 or later as the good version when one works. If none does, say so in the incident issue and ship the fix forward (step 3) soon.
2. **Mark the bad version.** Users who pin it see the warning at install time:
   ```bash
   npm deprecate @hivecommons/promptargs@<bad-version> "Broken release, use <good-version> or later"
   ```
   Use `npm unpublish` only within npm's unpublish window and only if the package contains something that must not be distributed.
3. **Ship the fix forward.** Revert or fix on `main`, bump to a new patch version, and let the release flow publish it. Move `latest` to the fixed version once verified.
4. **Update the GitHub release.** Edit the bad release's notes to say it is superseded, or mark it as a pre-release. Do not delete the tag; `auto-release.yml` would recreate a release for the current `package.json` version.
5. **Record it.** Add a `changelog.d` entry describing the regression and the fixed version.

## Failed publish (release exists, npm version missing)

A failed run leaves a `Release publish failed: <tag>` issue (opened by the `report-failure` job in `release.yml`); start from that issue's link to the failed run. The issue closes itself when a later `Release` run for the same tag succeeds; if the fix shipped as a new patch version instead, close it by hand.

If no `Release` run exists (including the original `v0.7.0` release), or the dispatch failed after creating the release (an `Auto Release failed: <tag>` issue is open; re-running the failed `Auto Release` run does not help, because it skips the now-existing release), check that the version is absent from npm, then dispatch the publish workflow after the workflow fix has merged:

```bash
npm view @hivecommons/promptargs versions --json
GH_TOKEN="$GH_TOKEN" gh workflow run release.yml --repo hivecommons/promptargs --ref main -f tag=v0.7.0
```

Replace `v0.7.0` with the missing release tag. Run the workflow from `main` so it uses the updated workflow even for older tags; it checks out `refs/tags/<tag>` and validates that tag against the checked-out package version before publishing. Do not move or recreate the existing tag. The auto-release workflow skips existing releases, so it will not retry this publication automatically. A successful `Release` run for the tag closes the `Auto Release failed: <tag>` issue.

This dispatch can only publish a version higher than everything already on npm. `release.yml` runs `npm publish` with no `--tag`, and the npm it requires (>= 11.5.1) refuses to implicitly apply `latest` to a version lower than the highest non-deprecated, non-prerelease version on the registry, so the publish step fails with `Cannot implicitly apply the "latest" tag ...` once a higher version exists. Backfilling an older missing version needs a package owner to publish it locally from the tagged checkout with an explicit non-`latest` `--tag`, then manage dist-tags as in the rollback steps above.

1. Open the failed `Release` run and read the failing step (dist drift, tests, tag/version mismatch, npm auth, or a misconfigured npm Trusted Publisher).
2. If the cause was in the repository, fix it on `main` and bump the patch version. The tag already points at the broken commit.
3. If the cause was transient (npm outage) or npm rejected the OIDC token, check the Trusted Publisher on npmjs.com for `@hivecommons/promptargs` (Settings → Trusted Publisher → GitHub Actions: owner `hivecommons`, repository `promptargs`, workflow filename `release.yml`, environment `npm-publish`), then re-run the failed `Release` run. No `NPM_TOKEN` secret is used. The tag matches `package.json` at that commit, so the version check passes.

## Checks before cutting a release

- `npm run lint && npm run build && npm test` pass, and `git status --porcelain -- dist/` is empty.
- `package.json` version is greater than the latest published version.
- The npm Trusted Publisher for `release.yml` is configured and the run can reach the npm registry.
