// Pure readers for the build-and-test matrix in .github/workflows/ci.yml,
// shared by scripts/ci-matrix.test.mjs (which pins the check names branch
// protection requires) and scripts/check-required-checks.mjs (which compares
// those names with the live repository rulesets every night). The evaluator
// covers only the subset of the GitHub expression language ci.yml's `name:`
// uses; anything else is a bug to surface, not a guess to make.

import assert from 'node:assert/strict';

// The job block is everything between `  build-and-test:` and the next job
// (or end of file). Field lookups below are scoped to it so another job with
// the same keys cannot satisfy the assertions.
export function jobBlock(workflow, job) {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  assert.notEqual(start, -1, `ci.yml has no job named "${job}"`);
  const rest = workflow.slice(start + 1);
  const next = rest.search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return next === -1 ? rest : rest.slice(0, next);
}

export function field(block, key) {
  const match = block.match(new RegExp(`^ +${key}: (.+)$`, 'm'));
  assert.ok(match, `job has no "${key}:" field`);
  return match[1].trim();
}

// Parses a flow-style YAML list of scalars: `[ubuntu-latest, macos-latest]`.
export function flowList(value) {
  const match = value.match(/^\[(.*)\]$/);
  assert.ok(match, `expected a flow-style list, got ${value}`);
  return match[1].split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, ''));
}

export function matrixAxes(block) {
  const matrix = block.split(/^ +matrix:\n/m)[1];
  assert.ok(matrix, 'job has no strategy.matrix');
  const axes = {};
  for (const line of matrix.split('\n')) {
    const match = line.match(/^ {8}([A-Za-z0-9_-]+): (\[.*\])$/);
    if (!match) break;
    axes[match[1]] = flowList(match[2]);
  }
  assert.ok(Object.keys(axes).length > 0, 'strategy.matrix declares no axes');
  return axes;
}

export function matrixLegs(axes) {
  return Object.entries(axes).reduce(
    (legs, [axis, values]) => legs.flatMap((leg) => values.map((value) => ({ ...leg, [axis]: value }))),
    [{}],
  );
}

// Evaluates the subset of the GitHub expression language that ci.yml's name
// uses: `matrix.<axis>` references, `==`/`!=` against a single-quoted
// literal, and the `cond && 'a' || 'b'` ternary idiom. Anything else is a
// test bug, not a silent pass.
export function evaluate(expr, leg) {
  const source = expr.trim();
  const ternary = source.match(/^(.+?) && '([^']*)' \|\| '([^']*)'$/);
  if (ternary) return evaluate(ternary[1], leg) ? ternary[2] : ternary[3];
  const compare = source.match(/^matrix\.([A-Za-z0-9_-]+) (==|!=) '([^']*)'$/);
  if (compare) {
    const equal = String(leg[compare[1]]) === compare[3];
    return compare[2] === '==' ? equal : !equal;
  }
  const ref = source.match(/^matrix\.([A-Za-z0-9_-]+)$/);
  if (ref) {
    assert.ok(ref[1] in leg, `expression references unknown matrix axis "${ref[1]}"`);
    return String(leg[ref[1]]);
  }
  assert.fail(`unsupported workflow expression: ${source}`);
}

export function render(template, leg) {
  return template.replaceAll(/\$\{\{(.*?)\}\}/g, (_, expr) => String(evaluate(expr, leg)));
}

// The merge-blocking check names: ci.yml keeps the ubuntu check names
// identical to the pre-matrix names ("build-and-test (22)") so the
// required-status protection keeps matching, while macOS legs get a
// distinct, non-required name (see the comment on the job).
export function ubuntuCheckNames(workflow, os = 'ubuntu-latest') {
  const job = jobBlock(workflow, 'build-and-test');
  return matrixLegs(matrixAxes(job))
    .filter((leg) => leg.os === os)
    .map((leg) => render(field(job, 'name'), leg));
}
