// check-required-checks.mjs - fail when the live repository rulesets stop
// requiring every ubuntu leg of the build-and-test matrix.
//
// WHY. `build-and-test (22)` — the minimum supported Node leg (package.json
// engines >= 22) — was silently dropped from main's required contexts (#615),
// so a pull request failing that leg stayed mergeable and the breakage would
// have shipped to every Node 22 user. Classic branch protection holds those
// contexts, but it is a live setting the CI token cannot read: GITHUB_TOKEN
// has no administration permission, and GET /branches/{branch}/protection
// needs one. Repository rulesets are the readable half of the same mechanism
// (they layer on top of classic protection, aggregated, most restrictive
// wins), so the enforcement this checks lives in a ruleset an admin applies
// once from the checked-in .github/rulesets/required-checks.json, and this
// script can compare it with the matrix every night.
//
// WHAT IT READS. argv[1] is a JSON array of detailed ruleset responses from
// `gh api repos/{repo}/rulesets/{id}`. The list endpoint only returns
// summaries. argv[2] optionally overrides the ci.yml to read the expected
// names from (tests pass a fixture); the default is the repository's own
// .github/workflows/ci.yml.
//
// VERDICTS. A ruleset counts only when it is enforced (active), targets
// branches, and its ref_name conditions cover refs/heads/main (no conditions
// means every branch; ~DEFAULT_BRANCH and ~ALL match because main is this
// repository's default branch). Required contexts are the union across all
// such rulesets — extra contexts from other rulesets are not drift, missing
// matrix legs are. Ref patterns support the fnmatch subset ci.yml-style
// conditions use (`*`, `?`, `[...]`); anything else fails the run instead of
// being guessed at, so an unreadable pattern can never quietly under-match.
//
// Usage: node scripts/check-required-checks.mjs <rulesets.json> [ci.yml]
//
// Exit 0 = every ubuntu leg of the matrix is required by an active ruleset
//          covering main.
// Exit 1 = drift: at least one leg is not required. Apply
//          .github/rulesets/required-checks.json (runbooks/required-checks-drift.md).
// Exit 2 = the input could not be read or understood; the run says nothing
//          about the live setting.

import { readFileSync } from 'node:fs';
import { ubuntuCheckNames } from './ci-matrix-lib.mjs';

const ROOT = new URL('../', import.meta.url);
const DEFAULT_BRANCH = 'main';
const DEFAULT_REF = `refs/heads/${DEFAULT_BRANCH}`;

function usage() {
  console.error('usage: node scripts/check-required-checks.mjs <rulesets.json> [ci.yml]');
  process.exit(2);
}

function inputError(message) {
  console.error(`could not read the required-checks input: ${message}`);
  process.exit(2);
}

if (process.argv.length < 3 || process.argv.length > 4) usage();

let rulesets;
try {
  rulesets = JSON.parse(readFileSync(process.argv[2], 'utf8'));
} catch (error) {
  inputError(`${process.argv[2]}: ${error.message}`);
}
if (!Array.isArray(rulesets)) {
  inputError(`${process.argv[2]}: expected a JSON array (the GET /rulesets/{id} responses), got ${typeof rulesets}`);
}

let expected;
try {
  const ci = readFileSync(process.argv[3] ?? new URL('.github/workflows/ci.yml', ROOT), 'utf8');
  expected = ubuntuCheckNames(String(ci));
} catch (error) {
  inputError(`the build-and-test matrix could not be evaluated: ${error.message}`);
}

// A fnmatch subset: `*` matches any run of characters (including `/`, the way
// GitHub documents ruleset ref_name patterns), `?` one character, `[...]` a
// character class. `!` and `\` are refused rather than approximated.
function globToRegExp(pattern) {
  let source = '^';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '*') source += '.*';
    else if (ch === '?') source += '.';
    else if (ch === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end === -1) inputError(`unsupported ref pattern (unterminated character class): ${pattern}`);
      source += pattern.slice(i, end + 1);
      i = end;
    } else if (ch === '!' || ch === '\\') {
      inputError(`unsupported ref pattern: ${pattern}`);
    } else {
      source += ch.replace(/[.^$()+{}|]/g, '\\$&');
    }
  }
  return new RegExp(`${source}$`);
}

function patternCoversMain(pattern) {
  if (pattern === '~DEFAULT_BRANCH' || pattern === '~ALL') return true; // main is the default branch
  return globToRegExp(pattern).test(DEFAULT_REF);
}

// No conditions: the ruleset applies to every ref of its target. Conditions
// with an empty include list are treated the same way rather than as "covers
// nothing", so a degenerate definition cannot hide an enforced ruleset.
function coversMain(ruleset) {
  const conditions = ruleset.conditions?.ref_name;
  if (!conditions || (conditions.include ?? []).length === 0) return true;
  if ((conditions.exclude ?? []).some(patternCoversMain)) return false;
  return conditions.include.some(patternCoversMain);
}

function requiredContexts() {
  const contexts = new Set();
  for (const ruleset of rulesets) {
    if (ruleset.enforcement !== 'active') continue;
    if (ruleset.target !== 'branch') continue;
    if (!coversMain(ruleset)) continue;
    for (const rule of ruleset.rules ?? []) {
      if (rule.type !== 'required_status_checks') continue;
      for (const check of rule.parameters?.required_status_checks ?? []) {
        if (typeof check.context !== 'string' || check.context === '') {
          inputError('a required_status_checks rule has an entry without a context');
        }
        contexts.add(check.context);
      }
    }
  }
  return contexts;
}

const live = requiredContexts();
const missing = expected.filter((name) => !live.has(name));

if (missing.length > 0) {
  console.error(
    `::error title=Required checks drift::${missing.length} ubuntu leg(s) of the build-and-test matrix ` +
      `are not required by any active ruleset on ${DEFAULT_BRANCH}: ${missing.join(', ')}. ` +
      'Apply .github/rulesets/required-checks.json — runbooks/required-checks-drift.md.',
  );
  process.exit(1);
}

console.log(
  `ok: every ubuntu leg of the build-and-test matrix is required by an active ruleset on ${DEFAULT_BRANCH} ` +
    `(${expected.join(', ')})`,
);
