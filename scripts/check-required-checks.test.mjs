import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// check-required-checks.mjs is the nightly verdict behind the
// "Required checks drifted on main" tracking issue, so its reading of the
// Detailed GET /rulesets/{id} responses are pinned here against fixtures: the #615 shape
// (the minimum-supported Node leg missing), the enforcement/target/condition
// gates that decide whether a ruleset counts, and the fail-closed behaviour
// on input it does not understand.

const SCRIPT = fileURLToPath(new URL('./check-required-checks.mjs', import.meta.url));

// The same shape as the real ci.yml matrix (jobBlock scopes to the
// build-and-test job, so a second job proves the scoping).
const CI_YML = `name: CI
on: [push]
jobs:
  build-and-test:
    name: build-and-test (\${{ matrix.node-version }})\${{ matrix.os == 'macos-latest' && ' macos' || '' }}
    runs-on: \${{ matrix.os }}
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-latest]
        node-version: [22, 24, 26]
    steps:
      - run: echo ok
  release:
    runs-on: ubuntu-latest
`;

function ruleset(overrides = {}) {
  return {
    name: 'required-checks',
    target: 'branch',
    enforcement: 'active',
    conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } },
    rules: [
      {
        type: 'required_status_checks',
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [
            { context: 'build-and-test (22)' },
            { context: 'build-and-test (24)' },
            { context: 'build-and-test (26)' },
          ],
        },
      },
    ],
    ...overrides,
  };
}

function run(rulesets, { ci = CI_YML, raw } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'promptargs-required-checks-'));
  try {
    const rulesetsFile = join(dir, 'rulesets.json');
    writeFileSync(rulesetsFile, raw ?? JSON.stringify(rulesets));
    const ciFile = join(dir, 'ci.yml');
    writeFileSync(ciFile, ci);
    return spawnSync(process.execPath, [SCRIPT, rulesetsFile, ciFile], {
      encoding: 'utf8',
      timeout: 30_000,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('required-checks: an active main ruleset requiring every ubuntu leg is green', () => {
  const result = run([ruleset()]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /ok: every ubuntu leg .*build-and-test \(22\), build-and-test \(24\), build-and-test \(26\)/);
});

test('required-checks: the #615 shape — the minimum-supported leg missing — is drift', () => {
  const result = run([
    ruleset({
      rules: [
        {
          type: 'required_status_checks',
          parameters: {
            strict_required_status_checks_policy: true,
            required_status_checks: [{ context: 'build-and-test (24)' }, { context: 'build-and-test (26)' }],
          },
        },
      ],
    }),
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /build-and-test \(22\)/);
  assert.match(result.stderr, /runbooks\/required-checks-drift\.md/);
});

test('required-checks: no rulesets at all (the pre-fix live state) is drift naming every leg', () => {
  const result = run([]);
  assert.equal(result.status, 1);
  for (const leg of ['build-and-test (22)', 'build-and-test (24)', 'build-and-test (26)']) {
    assert.match(result.stderr, new RegExp(leg.replace(/[()]/g, '\\$&')));
  }
});

test('required-checks: evaluate and disabled enforcement do not count as enforcement', () => {
  for (const enforcement of ['evaluate', 'disabled']) {
    const result = run([ruleset({ enforcement })]);
    assert.equal(result.status, 1, `${enforcement} ruleset must not satisfy the guard`);
  }
});

test('required-checks: a ruleset targeting tags, or other branches, does not count', () => {
  const tag = run([ruleset({ target: 'tag' })]);
  assert.equal(tag.status, 1, 'a tag ruleset must not satisfy the guard');
  const otherBranch = run([ruleset({ conditions: { ref_name: { include: ['refs/heads/release/*'], exclude: [] } } })]);
  assert.equal(otherBranch.status, 1, 'a release-branch ruleset must not satisfy the guard');
});

test('required-checks: glob, ~DEFAULT_BRANCH and condition-less rulesets cover main', () => {
  for (const conditions of [
    { ref_name: { include: ['refs/heads/*'], exclude: [] } },
    { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    undefined,
  ]) {
    const result = run([ruleset({ conditions })]);
    assert.equal(result.status, 0, `conditions ${JSON.stringify(conditions)} must cover main`);
  }
});

test('required-checks: an exclude of main wins over a matching include', () => {
  const result = run([ruleset({ conditions: { ref_name: { include: ['~ALL'], exclude: ['refs/heads/main'] } } })]);
  assert.equal(result.status, 1);
});

test('required-checks: extra required contexts from other rulesets are not drift', () => {
  const result = run([
    ruleset(),
    ruleset({
      name: 'other-checks',
      rules: [{ type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: 'DCO' }] } }],
    }),
    ruleset({ name: 'non-checks', rules: [{ type: 'commit_message_pattern', parameters: { operator: 'includes', pattern: 'x' } }] }),
  ]);
  assert.equal(result.status, 0, result.stderr);
});

test('required-checks: a ruleset requiring some legs can be completed by another', () => {
  const partial = (contexts) =>
    ruleset({
      name: `partial-${contexts.length}`,
      rules: [
        {
          type: 'required_status_checks',
          parameters: { strict_required_status_checks_policy: true, required_status_checks: contexts.map((context) => ({ context })) },
        },
      ],
    });
  const result = run([partial(['build-and-test (22)']), partial(['build-and-test (24)', 'build-and-test (26)'])]);
  assert.equal(result.status, 0, result.stderr);
});

test('required-checks: unsupported ref patterns and missing contexts fail closed, not open', () => {
  const negation = run([ruleset({ conditions: { ref_name: { include: ['refs/!heads/main'], exclude: [] } } })]);
  assert.equal(negation.status, 2);
  assert.match(negation.stderr, /unsupported ref pattern/);

  const contextless = run([
    ruleset({
      rules: [{ type: 'required_status_checks', parameters: { strict_required_status_checks_policy: true, required_status_checks: [{}] } }],
    }),
  ]);
  assert.equal(contextless.status, 2);
  assert.match(contextless.stderr, /without a context/);
});

test('required-checks: unusable input is an input error, not a verdict', () => {
  const malformed = run(null, { raw: '{"name": "required-checks"' });
  assert.equal(malformed.status, 2);
  assert.match(malformed.stderr, /could not read the required-checks input/);

  const notAnArray = run(null, { raw: '{"name": "required-checks"}' });
  assert.equal(notAnArray.status, 2);
  assert.match(notAnArray.stderr, /expected a JSON array/);
});

test('required-checks: usage', () => {
  const result = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: node scripts\/check-required-checks\.mjs/);
});
