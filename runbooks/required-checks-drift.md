# Required checks drifted on main

`.github/workflows/required-checks-drift.yml` runs every night. It lists the repository rulesets with `gh api repos/hivecommons/promptargs/rulesets`, fetches each ruleset's detail response from `gh api repos/hivecommons/promptargs/rulesets/{id}`, and runs `node scripts/check-required-checks.mjs` on the detailed array, comparing the required contexts of every active branch ruleset covering `main` with the ubuntu legs of the `build-and-test` matrix in `ci.yml` — the checks that must be merge-blocking. The list endpoint is only a summary and does not contain the rules or conditions the checker evaluates. The failed run opens (or comments on) an issue titled `Required checks drifted on main`; a later green nightly closes it.

The guard exists because the required contexts are otherwise invisible to CI: classic branch protection holds them as a live repository setting, and the workflow token cannot read it (`GITHUB_TOKEN` has no administration permission, and `GET /repos/.../branches/main/protection` needs one). That is how `build-and-test (22)` — the minimum supported Node leg, `package.json` declares `engines: ">=22"` — was dropped from the setting without anything failing (#615; the same drift class as #217 and #216 before it). Repository rulesets are readable, and they layer on top of classic branch protection (rules aggregate, most restrictive wins), so the enforcement the guard verifies lives in a ruleset applied from the checked-in `.github/rulesets/required-checks.json`.

## Check

1. Open the run linked from the issue and read the "Compare the live rulesets with the matrix" step. A drift verdict names the missing context or contexts, for example `build-and-test (22)`; an input error instead means the run says nothing about the live setting — fix that first and re-run.
2. Confirm what the repository actually enforces: list the rulesets with `gh api repos/hivecommons/promptargs/rulesets`, then read the candidate's detail response with `gh api repos/hivecommons/promptargs/rulesets/{id}` and look for an `active` ruleset targeting `refs/heads/main` with a `required_status_checks` rule.
3. If the matrix itself changed (a Node leg added or removed in `ci.yml`), the expected names moved too: `scripts/ci-matrix.test.mjs` pins `.github/rulesets/required-checks.json` to the new names, so the PR that renamed the legs also updated the definition — only the live ruleset lags.

## Act

Apply the checked-in definition with an account that has administration permission on the repository (one command; run it from a checkout of `main` so `--input` resolves):

```bash
gh api -X POST repos/hivecommons/promptargs/rulesets --input .github/rulesets/required-checks.json
```

If a ruleset named `required-checks` already exists but drifted (a context removed, enforcement lowered, conditions retargeted), update it in place instead of creating a second one:

```bash
id=$(gh api repos/hivecommons/promptargs/rulesets --jq '.[] | select(.name == "required-checks") | .id')
gh api -X PUT "repos/hivecommons/promptargs/rulesets/$id" --input .github/rulesets/required-checks.json
```

Then re-run the guard with `workflow_dispatch` (Actions → Required checks drift → Run workflow) and confirm the run is green; the next scheduled run closes the tracking issue.

Classic branch protection on `main` (`required_status_checks`) is the older, CI-invisible half of the same gate. The ruleset makes it harmless — the union of both applies — but keeping the classic contexts in sync is still worthwhile; the one command is in #615. Do not loosen either layer to make a red nightly green: the red is the finding.
