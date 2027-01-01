import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  evaluate,
  field,
  flowList,
  jobBlock,
  matrixAxes,
  matrixLegs,
  render,
  ubuntuCheckNames,
} from './ci-matrix-lib.mjs';

// Branch protection on main requires the checks named below. Those names are
// produced by the `name:` expression on the build-and-test matrix job in
// ci.yml, so a change to the expression or the matrix axes can rename them —
// at which point the required checks never report and no PR can merge (#216
// hit exactly this when the os axis was added). Evaluate the expression the
// way the runner would for every matrix leg and pin the result here, so the
// rename fails `npm test` on the PR that introduces it instead of blocking
// every PR after it.
//
// The matrix side is only half the contract: the required contexts are a live
// repository setting the CI token cannot read (GITHUB_TOKEN has no
// administration permission), which is how #615 found `build-and-test (22)`
// silently dropped from the setting. The readable, checkable half is the
// checked-in ruleset definition, pinned to REQUIRED_CHECKS below; an admin
// applies it once and the scheduled required-checks-drift.yml compares the
// live rulesets with the matrix every night.

const REQUIRED_CHECKS = ['build-and-test (22)', 'build-and-test (24)', 'build-and-test (26)'];
const REQUIRED_OS = 'ubuntu-latest';

const root = new URL('../', import.meta.url);
const ci = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));

const job = jobBlock(ci, 'build-and-test');
const axes = matrixAxes(job);
const legs = matrixLegs(axes);
const names = legs.map((leg) => ({ leg, name: render(field(job, 'name'), leg) }));

test('ci matrix: every leg of the build-and-test matrix gets a distinct check name', () => {
  const all = names.map(({ name }) => name);
  assert.equal(new Set(all).size, all.length, `duplicate check names: ${all.join(', ')}`);
  assert.doesNotMatch(all.join('\n'), /\$\{\{|matrix\./, 'name expression was not fully expanded');
});

test(`ci matrix: the ${REQUIRED_OS} legs keep the check names branch protection requires`, () => {
  const required = names.filter(({ leg }) => leg.os === REQUIRED_OS).map(({ name }) => name).sort();
  assert.deepEqual(required, [...REQUIRED_CHECKS].sort());
});

test('ci matrix: legs on other operating systems never shadow a required check name', () => {
  for (const { leg, name } of names) {
    if (leg.os === REQUIRED_OS) continue;
    assert.ok(!REQUIRED_CHECKS.includes(name), `${leg.os} leg reports as required check "${name}"`);
  }
});

test('ci matrix: the job runs on the matrix os, so each leg really is a different platform', () => {
  assert.equal(field(job, 'runs-on'), '${{ matrix.os }}');
});

test('ci matrix: the minimum supported Node major from package.json engines is a required leg', () => {
  const minimum = pkg.engines.node.match(/^>=\s*(\d+)/);
  assert.ok(minimum, `unexpected engines.node range: ${pkg.engines.node}`);
  assert.ok(REQUIRED_CHECKS.includes(`build-and-test (${minimum[1]})`));
  assert.ok(axes['node-version'].includes(minimum[1]));
});

// --- required-checks ruleset ---------------------------------------------------

// .github/rulesets/required-checks.json is what an admin applies to make the
// checks above merge-blocking through a repository ruleset (rulesets layer on
// top of classic branch protection, aggregated, most restrictive wins — and
// unlike classic protection they are readable by the CI token, so the
// scheduled required-checks-drift.yml can verify them). If these pins and the
// matrix disagree, the PR that changed one side without the other fails here.

const ruleset = JSON.parse(readFileSync(new URL('../.github/rulesets/required-checks.json', root), 'utf8'));

test('required-checks ruleset requires exactly the ubuntu check names branch protection needs', () => {
  const rule = ruleset.rules.find((r) => r.type === 'required_status_checks');
  assert.ok(rule, 'ruleset has no required_status_checks rule');
  const contexts = rule.parameters.required_status_checks.map((check) => check.context).sort();
  assert.deepEqual(contexts, [...REQUIRED_CHECKS].sort());
});

test('required-checks ruleset is enforced, on main, with the up-to-date policy', () => {
  assert.equal(ruleset.target, 'branch', 'ruleset must target branches');
  assert.equal(ruleset.enforcement, 'active', 'ruleset must be enforced, not evaluated');
  assert.deepEqual(ruleset.conditions.ref_name.include, ['refs/heads/main']);
  const rule = ruleset.rules.find((r) => r.type === 'required_status_checks');
  assert.equal(rule.parameters.strict_required_status_checks_policy, true);
});

// --- evaluator self-checks ----------------------------------------------------

test('ci matrix evaluator: cartesian product covers every axis combination', () => {
  assert.deepEqual(matrixLegs({ a: ['1', '2'], b: ['x'] }), [
    { a: '1', b: 'x' },
    { a: '2', b: 'x' },
  ]);
});

test('ci matrix evaluator: references, comparisons and the ternary idiom', () => {
  const leg = { os: 'macos-latest', 'node-version': '22' };
  assert.equal(render('build-and-test (${{ matrix.node-version }})', leg), 'build-and-test (22)');
  assert.equal(evaluate("matrix.os == 'macos-latest'", leg), true);
  assert.equal(evaluate("matrix.os != 'macos-latest'", leg), false);
  assert.equal(evaluate("matrix.os == 'ubuntu-latest' && ' linux' || ''", leg), '');
  assert.equal(evaluate("matrix.os != 'ubuntu-latest' && ' mac' || ''", leg), ' mac');
});

// check-required-checks.mjs trusts ubuntuCheckNames for the expected set, so
// pin its composition against the same pins above.
test('ci matrix evaluator: ubuntuCheckNames returns the pinned required checks', () => {
  assert.deepEqual(ubuntuCheckNames(ci).sort(), [...REQUIRED_CHECKS].sort());
});

test('ci matrix evaluator: rejects unknown axes and unsupported syntax instead of guessing', () => {
  assert.throws(() => evaluate('matrix.arch', { os: 'x' }), /unknown matrix axis "arch"/);
  assert.throws(() => evaluate("startsWith(matrix.os, 'mac')", { os: 'x' }), /unsupported workflow expression/);
  assert.throws(() => flowList('ubuntu-latest'), /expected a flow-style list/);
  assert.throws(() => jobBlock(ci, 'no-such-job'), /no job named/);
  assert.throws(() => matrixAxes('  job:\n    runs-on: x\n'), /no strategy.matrix/);
});
