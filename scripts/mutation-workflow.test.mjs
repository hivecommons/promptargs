import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The command test runner cannot see test-file changes, so an incremental run
// without --force replays old verdicts. The nightly must remeasure.
test('nightly mutation run passes --force', () => {
  const yml = readFileSync(new URL('../.github/workflows/mutation.yml', import.meta.url), 'utf8');
  const nightly = yml.slice(yml.indexOf('- name: Stryker (nightly, whole tree)'));
  assert.match(nightly, /^\s+run: npx stryker run .*--force$/m);
});

// A nightly that measured nothing must not finish green (hivecommons/pluk#752).
test('nightly without a report fails the run, pull requests stay advisory', () => {
  const yml = readFileSync(new URL('../.github/workflows/mutation.yml', import.meta.url), 'utf8');
  assert.match(yml, /^ {4}continue-on-error: \$\{\{ github\.event_name == 'pull_request' \}\}$/m);
  const start = yml.indexOf('- name: Report missing nightly mutation report');
  const step = yml.slice(start, yml.indexOf('\n      - ', start));
  assert.match(step, /if: github\.event_name != 'pull_request' && hashFiles\('reports\/mutation\/\*\*'\) == ''/);
  assert.doesNotMatch(step, /continue-on-error/);
  assert.match(step, /^ {10}exit 1$/m);
});
