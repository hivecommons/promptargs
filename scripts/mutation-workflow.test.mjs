import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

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

// --- failed-nightly tracking issue -------------------------------------------

// The tracking issue is the only signal a timed-out nightly gives, and
// runbooks/mutation-nightly-failed.md promises it. Pin the job's wiring, run
// its script against a mocked `gh`, and hold the runbook to the same facts.

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const workflow = read('.github/workflows/mutation.yml');
const runbook = read('runbooks/mutation-nightly-failed.md');
const ISSUE_TITLE = 'Mutation nightly failed';
const REPO = 'hivecommons/promptargs';
const RUN_URL = `https://github.com/${REPO}/actions/runs/39297110354`;

function reportFailureJob() {
  const job = workflow.split('\n  report-failure:\n')[1];
  assert.ok(job, 'mutation.yml has no report-failure job');
  return job.split(/\n {2}(?=\S)/)[0];
}

test('mutation: report-failure runs after every scheduled nightly, whatever its outcome', () => {
  const job = reportFailureJob();
  assert.match(job, /^ {4}needs: mutation$/m);
  assert.match(job, /^ {4}if: \$\{\{ always\(\) && github\.event_name == 'schedule' \}\}$/m);
  assert.match(job, /^ {6}issues: write$/m);
  // Both the open and the close path branch on the mutation job's outcome.
  assert.match(job, /^ {6}MUTATION_RESULT: \$\{\{ needs\.mutation\.result \}\}$/m);
});

// Runs the job's script as the runner would (`bash -e`) with a `gh` that
// records its argv and answers `issue list` with `openIssue`: the number the
// real `gh` prints after applying --jq, or nothing when no issue is open.
function runReport(mutationResult, openIssue = '') {
  const block = reportFailureJob().split('        run: |\n')[1];
  assert.ok(block, 'report-failure has no block-style run:');
  const script = block.replace(/^ {10}/gm, '');
  assert.doesNotMatch(script, /\$\{\{/, 'unexpanded workflow expression in the report-failure script');
  const dir = mkdtempSync(join(tmpdir(), 'promptargs-mutation-wf-'));
  try {
    const log = join(dir, 'calls');
    writeFileSync(log, '');
    writeFileSync(join(dir, 'gh'), `#!/bin/bash
printf '%s\\n' "$*" >> "$MOCK_CALLS"
if [ "$1 $2" = "issue list" ]; then printf '%s' "$MOCK_OPEN_ISSUE"; fi
`, { mode: 0o755 });
    const result = spawnSync('bash', ['-e', '-c', script], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        MOCK_CALLS: log,
        MOCK_OPEN_ISSUE: openIssue,
        GH_TOKEN: 'test-token',
        GITHUB_REPOSITORY: REPO,
        RUN_URL,
        MUTATION_RESULT: mutationResult,
      },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr);
    const [list, ...writes] = readFileSync(log, 'utf8').trim().split('\n');
    assert.equal(
      list,
      `issue list --repo ${REPO} --state open --search in:title "${ISSUE_TITLE}" --json number,title --jq [.[] | select(.title == env.title)][0].number // empty`,
    );
    return writes;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const failureBody = `mutation.yml nightly did not succeed: ${RUN_URL}. Follow runbooks/mutation-nightly-failed.md.`;

// A job that hits its timeout-minutes reports `cancelled`, not `failure`.
for (const outcome of ['failure', 'cancelled']) {
  test(`mutation: a nightly that ends in ${outcome} opens the tracking issue`, () => {
    assert.deepEqual(runReport(outcome), [`issue create --repo ${REPO} --title ${ISSUE_TITLE} --body ${failureBody}`]);
  });

  test(`mutation: a nightly that ends in ${outcome} comments on an open tracking issue instead of duplicating it`, () => {
    assert.deepEqual(runReport(outcome, '42'), [`issue comment 42 --repo ${REPO} --body ${failureBody}`]);
  });
}

test('mutation: a green nightly closes the open tracking issue', () => {
  assert.deepEqual(runReport('success', '42'), [`issue close 42 --repo ${REPO} --comment Mutation nightly succeeded: ${RUN_URL}`]);
});

test('mutation: a green nightly with no open tracking issue does nothing', () => {
  assert.deepEqual(runReport('success'), []);
});

test('mutation: the runbook documents the tracking issue the workflow manages', () => {
  assert.ok(
    runbook.includes(`opens (or comments on) an issue titled \`${ISSUE_TITLE}\`; a later green nightly closes it`),
    'mutation runbook no longer documents the tracking-issue lifecycle',
  );
  const row = read('runbooks/README.md').split('\n').find((line) => line.includes('(mutation-nightly-failed.md)'));
  assert.ok(row, 'runbooks/README.md does not list mutation-nightly-failed.md');
  assert.match(row, /tracking issue/, 'runbooks/README.md no longer leads from the tracking issue to its runbook');
});

test('mutation: the runbook names the steps, artifact and incremental file that exist', () => {
  for (const step of ['Stryker (nightly, whole tree)', 'Report missing nightly mutation report']) {
    assert.ok(runbook.includes(`"${step}"`), `mutation runbook no longer names the "${step}" step`);
    assert.ok(workflow.includes(`      - name: ${step}\n`), `mutation.yml has no "${step}" step`);
  }
  assert.ok(runbook.includes('`mutation-report` artifact'), 'mutation runbook no longer names the report artifact');
  assert.match(workflow, /^ {10}name: mutation-report$/m);

  const { incrementalFile } = JSON.parse(read('stryker.config.json'));
  assert.ok(runbook.includes(`\`${incrementalFile}\` was not refreshed`), `mutation runbook does not name ${incrementalFile}`);
  assert.equal(/^ {6}INCREMENTAL_FILE: (.+)$/m.exec(workflow)?.[1], incrementalFile);
  // The cached path is what seeds pull request runs.
  assert.equal(/^ {10}path: (.*incremental.*)$/m.exec(workflow)?.[1], incrementalFile);
});
