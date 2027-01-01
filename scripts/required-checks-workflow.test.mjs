import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// The tracking issue is the only signal the required-checks drift guard
// gives, and runbooks/required-checks-drift.md promises it. Pin the
// workflow's wiring, run its report script against a mocked `gh`, and hold
// the runbook to the same facts (the mutation-workflow.test.mjs pattern).

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const workflow = read('.github/workflows/required-checks-drift.yml');
const runbook = read('runbooks/required-checks-drift.md');
const ISSUE_TITLE = 'Required checks drifted on main';
const REPO = 'hivecommons/promptargs';
const RUN_URL = `https://github.com/${REPO}/actions/runs/39297110354`;

function verifyJob() {
  const job = workflow.split('\n  verify:\n')[1];
  assert.ok(job, 'required-checks-drift.yml has no verify job');
  return job.split(/\n {2}(?=\S)/)[0];
}

function reportFailureJob() {
  const job = workflow.split('\n  report-failure:\n')[1];
  assert.ok(job, 'required-checks-drift.yml has no report-failure job');
  return job.split(/\n {2}(?=\S)/)[0];
}

function readLiveRulesetsStep() {
  const step = verifyJob().split('      - name: Read the live rulesets\n')[1];
  assert.ok(step, 'required-checks-drift.yml has no Read the live rulesets step');
  return step.split(/\n {6}- name:/)[0];
}

test('required-checks: the drift guard runs nightly and on demand, never as a pull-request check', () => {
  assert.match(workflow, /^ {2}schedule:\n {4}- cron: "23 5 \* \* \*"$/m);
  assert.match(workflow, /^ {2}workflow_dispatch:$/m);
  assert.doesNotMatch(workflow, /^ {2}(pull_request|push):/m, 'a pull_request or push trigger would judge a PR by the base repository\'s live rulesets');
});

test('required-checks: verify reads the live rulesets with the workflow token and hands them to the script', () => {
  const job = verifyJob();
  assert.match(job, /^ {6}contents: read$/m);
  assert.match(job, /GH_TOKEN: \$\{\{ github\.token \}\}/, 'verify must use the workflow token, not a secret');
  assert.match(job, /gh api "repos\/\$\{GITHUB_REPOSITORY\}\/rulesets" --paginate --jq '\.\[\]\.id'/);
  assert.match(job, /gh api "repos\/\$\{GITHUB_REPOSITORY\}\/rulesets\/\$id"/);
  assert.match(job, /node scripts\/check-required-checks\.mjs "\$RUNNER_TEMP\/rulesets\.json"/);
});

test('required-checks: verify replaces list summaries with detailed ruleset responses', () => {
  const step = readLiveRulesetsStep();
  const block = step.split('        run: |\n')[1];
  assert.ok(block, 'Read the live rulesets has no block-style run');
  const script = block.replace(/^ {10}/gm, '');
  assert.doesNotMatch(script, /\$\{\{/, 'unexpanded workflow expression in the read-rulesets script');

  const dir = mkdtempSync(join(tmpdir(), 'promptargs-required-checks-api-'));
  try {
    const log = join(dir, 'calls');
    writeFileSync(log, '');
    writeFileSync(
      join(dir, 'gh'),
      `#!/bin/bash
printf '%s\n' "$*" >> "$MOCK_CALLS"
case "$2" in
  repos/hivecommons/promptargs/rulesets)
    printf '17\\n29\\n'
    ;;
  repos/hivecommons/promptargs/rulesets/17)
    printf '{"id":17,"rules":[{"type":"required_status_checks"}],"conditions":{"ref_name":{}}}\\n'
    ;;
  repos/hivecommons/promptargs/rulesets/29)
    printf '{"id":29,"rules":[],"conditions":null}\\n'
    ;;
  *) exit 2 ;;
esac
`,
      { mode: 0o755 },
    );
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', script], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH}`,
        MOCK_CALLS: log,
        GH_TOKEN: 'test-token',
        GITHUB_REPOSITORY: REPO,
        RUNNER_TEMP: dir,
      },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [
      `api repos/${REPO}/rulesets --paginate --jq .[].id`,
      `api repos/${REPO}/rulesets/17`,
      `api repos/${REPO}/rulesets/29`,
    ]);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'rulesets.json'), 'utf8')), [
      { id: 17, rules: [{ type: 'required_status_checks' }], conditions: { ref_name: {} } },
      { id: 29, rules: [], conditions: null },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('required-checks: report-failure runs after every scheduled nightly, whatever its outcome', () => {
  const job = reportFailureJob();
  assert.match(job, /^ {4}needs: verify$/m);
  assert.match(job, /^ {4}if: \$\{\{ always\(\) && github\.event_name == 'schedule' \}\}$/m);
  assert.match(job, /^ {6}issues: write$/m);
  // Both the open and the close path branch on the verify job's outcome.
  assert.match(job, /^ {6}VERIFY_RESULT: \$\{\{ needs\.verify\.result \}\}$/m);
});

// Runs the job's script as the runner would (`bash -e`) with a `gh` that
// records its argv and answers `issue list` with `openIssue`: the number the
// real `gh` prints after applying --jq, or nothing when no issue is open.
function runReport(verifyResult, openIssue = '') {
  const block = reportFailureJob().split('        run: |\n')[1];
  assert.ok(block, 'report-failure has no block-style run:');
  const script = block.replace(/^ {10}/gm, '');
  assert.doesNotMatch(script, /\$\{\{/, 'unexpanded workflow expression in the report-failure script');
  const dir = mkdtempSync(join(tmpdir(), 'promptargs-required-checks-wf-'));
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
        VERIFY_RESULT: verifyResult,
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

const failureBody = `required-checks-drift.yml nightly did not succeed: ${RUN_URL}. Follow runbooks/required-checks-drift.md.`;

// A job that hits its timeout-minutes reports `cancelled`, not `failure`.
for (const outcome of ['failure', 'cancelled']) {
  test(`required-checks: a nightly that ends in ${outcome} opens the tracking issue`, () => {
    assert.deepEqual(runReport(outcome), [`issue create --repo ${REPO} --title ${ISSUE_TITLE} --body ${failureBody}`]);
  });

  test(`required-checks: a nightly that ends in ${outcome} comments on an open tracking issue instead of duplicating it`, () => {
    assert.deepEqual(runReport(outcome, '42'), [`issue comment 42 --repo ${REPO} --body ${failureBody}`]);
  });
}

test('required-checks: a green nightly closes the open tracking issue', () => {
  assert.deepEqual(runReport('success', '42'), [`issue close 42 --repo ${REPO} --comment Required checks match the build-and-test matrix again: ${RUN_URL}`]);
});

test('required-checks: a green nightly with no open tracking issue does nothing', () => {
  assert.deepEqual(runReport('success'), []);
});

test('required-checks: the runbook documents the tracking issue the workflow manages', () => {
  assert.ok(
    runbook.includes(`opens (or comments on) an issue titled \`${ISSUE_TITLE}\`; a later green nightly closes it`),
    'required-checks runbook no longer documents the tracking-issue lifecycle',
  );
  const row = read('runbooks/README.md').split('\n').find((line) => line.includes('(required-checks-drift.md)'));
  assert.ok(row, 'runbooks/README.md does not list required-checks-drift.md');
  assert.match(row, /tracking issue/, 'runbooks/README.md no longer leads from the tracking issue to its runbook');
});

test('required-checks: the runbook applies the checked-in ruleset definition it names', () => {
  assert.ok(runbook.includes('`.github/rulesets/required-checks.json`'), 'runbook no longer names the checked-in definition');
  const commands = [...runbook.matchAll(/^.*(gh api -X (?:POST|PUT) .*)$/gm)].map((m) => m[1]);
  assert.ok(commands.length >= 2, 'runbook lost its ruleset apply commands');
  for (const command of commands) {
    assert.match(command, /repos\/hivecommons\/promptargs\/rulesets/, 'runbook applies rulesets somewhere else');
    assert.match(command, /--input \.github\/rulesets\/required-checks\.json/);
  }
});

test('required-checks: the runbook and workflow name each other', () => {
  assert.ok(runbook.includes('`.github/workflows/required-checks-drift.yml`'), 'runbook no longer names the workflow');
  assert.ok(workflow.includes('runbooks/required-checks-drift.md'), 'workflow no longer points at the runbook');
  // The runbook's first check step reads this workflow step by name.
  const step = 'Compare the live rulesets with the matrix';
  assert.ok(runbook.includes(`"${step}" step`), 'runbook no longer names the verdict step');
  assert.ok(workflow.includes(`      - name: ${step}\n`), `required-checks-drift.yml has no "${step}" step`);
});
