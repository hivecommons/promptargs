import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// `npm run test:mutation` runs the suite inside a Stryker sandbox copy of the
// tree, and two things about that copy differ from a git checkout in ways the
// suite notices. Stryker rewrites every .js/.ts file it copies (prepending
// `// @ts-nocheck`), so a copied .test-scratch/ui-inline/ file no longer
// matches what ui-harness.test.ts expects to have written; and the rewrite
// creates files with default modes, so dist/cli.js loses the exec bit git
// tracks and package.test.ts finds the packed bin non-executable. Either one
// fails the initial dry run and Stryker aborts before testing a single mutant.
// Pin the sandbox settings that keep the suite green.

const root = new URL('../', import.meta.url);
const config = JSON.parse(readFileSync(new URL('stryker.config.json', root), 'utf8'));

test('stryker never copies the test harness scratch files into the sandbox', () => {
  assert.ok(
    (config.ignorePatterns ?? []).includes('.test-scratch'),
    'ignorePatterns must list .test-scratch: Stryker rewrites copied .js files and the harness self-test then reads back altered content',
  );
});

// Stryker compiles every mutant into the sandbox once and picks one at run time
// through an environment variable, so the source is the same for all of them.
// Building in commandRunner.command would repeat an identical full compile for
// each of the ~1,500 mutants that reach the tests (#564).
test('stryker builds the sandbox once instead of once per mutant', () => {
  assert.equal(config.buildCommand, 'npm run build:mutation');
  assert.doesNotMatch(
    config.commandRunner?.command ?? '',
    /\btsc\b|npm run build/,
    'commandRunner.command runs once per mutant: keep the compile in buildCommand',
  );
});

test('the mutation build compiles, then restores the exec bit on every bin target', () => {
  const build = pkg.scripts['build:mutation'];
  assert.match(build, /^tsc && /);
  for (const [name, target] of Object.entries(pkg.bin)) {
    assert.ok(
      build.includes(`fs.chmodSync('${target}', fs.statSync('${target}').mode | 0o111)`),
      `build:mutation must restore the exec bit on ${target} (bin "${name}"): the sandbox copy drops the mode git tracks`,
    );
  }
});

// Stryker runs buildCommand before it links node_modules into the sandbox, so
// a node_modules/... path relative to the sandbox does not exist yet.
test('the mutation build copies the same assets as the normal build', () => {
  const build = pkg.scripts['build:mutation'];
  for (const [, asset] of pkg.scripts.build.matchAll(/'(dist\/[^']+)'/g)) {
    assert.ok(build.includes(`'${asset}'`), `build:mutation must also write ${asset}`);
  }
  assert.doesNotMatch(build, /node_modules\//, 'resolve packages with require.resolve: node_modules is not linked yet');
});

test('stryker runs the suite without the coverage gate so only assertions kill mutants', () => {
  assert.match(config.commandRunner?.command ?? '', /npm test -- --no-coverage/);
});

test('stryker caps hung mutants at 10-20s and sets a lower per-test timeout so hangs name the test', () => {
  assert.ok(config.timeoutMS >= 10000 && config.timeoutMS <= 20000, `expected timeoutMS in 10000..20000, got ${config.timeoutMS}`);
  const match = /--test-timeout=(\d+)/.exec(config.commandRunner?.command ?? '');
  assert.ok(match, 'commandRunner.command must pass --test-timeout=<ms>');
  const innerTimeout = Number(match[1]);
  assert.ok(innerTimeout > 0 && innerTimeout < config.timeoutMS, `inner --test-timeout (${innerTimeout}) must be below timeoutMS (${config.timeoutMS})`);
});

// Stryker pins minimatch ~10.2.x and typed-rest-client 2.3.1 hard-pins
// qs 6.15.1; both carry published advisories whose fixes live in later
// majors/minors that neither `npm audit fix` nor Dependabot can reach, so
// package.json overrides them inside the Stryker subtree only. Pin the
// overrides and the resolved versions so a later grouped dependency bump
// cannot drop them without the suite noticing.
const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const lock = JSON.parse(readFileSync(new URL('package-lock.json', root), 'utf8'));

function atLeast(actual, minimum) {
  const a = actual.split('.').map(Number);
  const m = minimum.split('.').map(Number);
  for (let i = 0; i < m.length; i++) {
    if (a[i] !== m[i]) return a[i] > m[i];
  }
  return true;
}

test('stryker subtree overrides keep minimatch and qs on patched releases', () => {
  const stryker = pkg.overrides?.['@stryker-mutator/core'] ?? {};
  assert.equal(stryker.minimatch, '^11.0.25', 'override @stryker-mutator/core > minimatch to ^11.0.25 (GHSA-p9q2-3w37-w9wr; the old ^11.0.1 floor of GHSA-g3hv-75wg-m249 no longer clears it)');
  assert.equal(stryker['typed-rest-client']?.qs, '^6.17.1', 'override @stryker-mutator/core > typed-rest-client > qs to ^6.17.1');
  assert.ok(atLeast(lock.packages['node_modules/minimatch'].version, '11.0.25'), 'lockfile must resolve minimatch >= 11.0.25');
  assert.ok(atLeast(lock.packages['node_modules/qs'].version, '6.17.1'), 'lockfile must resolve qs >= 6.17.1');
});
