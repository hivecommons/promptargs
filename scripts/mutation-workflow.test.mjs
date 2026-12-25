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
