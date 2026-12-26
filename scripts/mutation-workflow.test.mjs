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

// The mutation job is continue-on-error and the report artifact is uploaded
// with if-no-files-found: ignore, so a nightly that timed out or crashed
// before Stryker wrote reports/mutation used to finish green with nothing but
// a ::warning, silently leaving the incremental seed a night staler. The
// `unmeasured` job turns that red (hivecommons/pluk#752); the warning-only
// step it replaces is gone.
test('a nightly that produced no report fails the run', () => {
  const yml = readFileSync(new URL('../.github/workflows/mutation.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(yml, /::warning/, 'a missing nightly report is an error, not a warning');
  const gate = yml.slice(yml.indexOf('\n  unmeasured:'));
  assert.ok(gate.length > 0, 'mutation.yml must define an `unmeasured` job');
  assert.match(gate, /^\s+needs: mutation$/m, 'the gate must run after the job it counts');
  assert.match(gate, /^\s+if: always\(\) && github\.event_name != 'pull_request'$/m, 'continue-on-error must not skip the gate, and pull requests (no changed file ⇒ no report) must');
  assert.match(gate, /^\s+timeout-minutes: \d+$/m, 'the gate job must be bounded');
  assert.match(gate, /grep -qx 'mutation-report'/, 'the gate must check for the report artifact by its exact name');
  assert.match(gate, /exit 1/, 'a missing report must fail the job');
});
