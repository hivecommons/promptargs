import { test } from 'node:test';
import assert from 'node:assert';
import { writeFileSync, mkdirSync, existsSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { runCli, runCliAsTTY, makeDirs } from './cli-test-helpers.js';
test('unknown template exits 1 with guidance', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['nope', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Template "nope" not found\./);
    assert.match(res.stderr, /promptargs list/);
    assert.match(res.stderr, /promptargs init/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('init creates .prompts with three example templates', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['init'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /Created \.prompts\/ with 3 example templates:/);
    for (const f of ['review.md', 'explain.md', 'fix.md']) {
        assert.ok(existsSync(join(cwd, '.prompts', f)), `${f} should exist`);
    }
    const review = readFileSync(join(cwd, '.prompts', 'review.md'), 'utf-8');
    assert.match(review, /\{\{file\}\}/);
    assert.match(review, /\{\{focus=correctness\}\}/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('init is a no-op when .prompts already exists', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'keep.md'), 'existing {{x}}');
    for (const f of ['review.md', 'explain.md', 'fix.md']) {
        writeFileSync(join(cwd, '.prompts', f), `custom ${f}`);
    }
    const res = runCli(['init'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /\.prompts\/ already exists!/);
    assert.strictEqual(readFileSync(join(cwd, '.prompts', 'keep.md'), 'utf-8'), 'existing {{x}}');
    assert.strictEqual(readFileSync(join(cwd, '.prompts', 'review.md'), 'utf-8'), 'custom review.md');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('init populates an empty .prompts directory from an interrupted first run', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    const res = runCli(['init'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /\.prompts\/ already exists — added 3 missing example templates:/);
    for (const f of ['review.md', 'explain.md', 'fix.md']) {
        assert.ok(existsSync(join(cwd, '.prompts', f)), `${f} should exist`);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('init repairs a partially-created .prompts without touching existing files', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    // An init killed after the first template write: review.md exists (here
    // with user edits, to prove it is never overwritten), the rest are gone.
    writeFileSync(join(cwd, '.prompts', 'review.md'), 'my own review {{x}}');
    writeFileSync(join(cwd, '.prompts', 'keep.md'), 'existing {{x}}');
    const res = runCli(['init'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /\.prompts\/ already exists — added 2 missing example templates:/);
    assert.match(res.stdout, /explain\.md — Explain code simply/);
    assert.match(res.stdout, /fix\.md +— Bug fix template/);
    assert.match(res.stdout, /Existing templates were left untouched\./);
    assert.strictEqual(readFileSync(join(cwd, '.prompts', 'review.md'), 'utf-8'), 'my own review {{x}}');
    assert.strictEqual(readFileSync(join(cwd, '.prompts', 'keep.md'), 'utf-8'), 'existing {{x}}');
    const explain = readFileSync(join(cwd, '.prompts', 'explain.md'), 'utf-8');
    assert.match(explain, /\{\{file\}\}/);
    assert.deepStrictEqual(readdirSync(join(cwd, '.prompts')).filter((f) => f.endsWith('.tmp')), [], 'no temp file left behind');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('init fails with UsageError when .prompts is a regular file', () => {
    const { cwd, home } = makeDirs();
    writeFileSync(join(cwd, '.prompts'), 'I am a file');
    const res = runCli(['init'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /exists but is not a directory/);
    assert.ok(!existsSync(join(cwd, '.prompts', 'review.md')));
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('list shows template names, vars with defaults, and user source tag', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'review.md'), 'Review {{file}} for {{focus=bugs}}.');
    mkdirSync(join(home, '.prompts'));
    writeFileSync(join(home, '.prompts', 'personal.md'), 'Do {{thing}}.');
    const res = runCli(['list'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /review/);
    assert.match(res.stdout, /\{\{file\}\}\s+\{\{focus=bugs\}\}/);
    assert.match(res.stdout, /personal \(user\)/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('list with no templates suggests init', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['list'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /No templates found\./);
    assert.match(res.stdout, /promptargs init/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('list reports a template with a dotted variable inline and still lists the others', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'bad.md'), 'Owner is {{repo.owner}} of {{name}}.');
    writeFileSync(join(cwd, '.prompts', 'good.md'), 'Review {{file}} for {{focus=bugs}}.');
    const res = runCli(['list'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /^\s+bad$/m);
    assert.match(res.stdout, /vars: \(error: Unsupported variable name "repo\.owner".*use \{\{repo_owner\}\}\)/);
    assert.doesNotMatch(res.stdout, /\{\{name\}\}/, 'no vars are listed for a template that fails to parse');
    assert.match(res.stdout, /^\s+good$/m);
    assert.match(res.stdout, /\{\{file\}\}\s+\{\{focus=bugs\}\}/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('list reports a template variable named like a CLI switch inline and still lists the others', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'bad.md'), 'Status {{status}} of {{name}}.');
    writeFileSync(join(cwd, '.prompts', 'good.md'), 'Review {{file}} for {{focus=bugs}}.');
    const res = runCli(['list'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /^\s+bad$/m);
    assert.match(res.stdout, /vars: \(error: Unsupported variable name "status".*reserved for the --status switch.*\)/);
    assert.doesNotMatch(res.stdout, /\{\{status\}\}/, 'a reserved name is not listed as fillable');
    assert.doesNotMatch(res.stdout, /\{\{name\}\}/, 'no vars are listed for a template that fails validation');
    assert.match(res.stdout, /^\s+good$/m);
    assert.match(res.stdout, /\{\{file\}\}\s+\{\{focus=bugs\}\}/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('show rejects a template with a dotted variable as a usage error', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'bad.md'), 'Owner is {{repo.owner}}.');
    const res = runCli(['show', 'bad'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Unsupported variable name "repo\.owner"/);
    assert.doesNotMatch(res.stdout, /Template: bad/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('show rejects a template variable named like a CLI switch', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'bad.md'), 'Status {{status}}.');
    const res = runCli(['show', 'bad'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Unsupported variable name "status": it is reserved for the --status switch/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('run rejects inline {{status}} and {{json}} blanks but still fills ordinary names', () => {
    const { cwd, home } = makeDirs();
    for (const name of ['status', 'json']) {
        const res = runCli([`Emit {{${name}}}`, `--${name}`], cwd, home);
        assert.strictEqual(res.status, 1);
        assert.match(res.stderr, new RegExp(`Unsupported variable name "${name}": it is reserved for the --${name} switch`));
    }
    const ok = runCli(['Emit {{state}}', '--state=open', '--no-interactive'], cwd, home);
    assert.strictEqual(ok.status, 0);
    assert.match(ok.stdout, /Emit open/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('show highlights required and defaulted variables', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'demo.md'), 'Fix {{issue}} in {{file=main.go}}.');
    const res = runCli(['show', 'demo'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /Template: demo/);
    // Required var wrapped in red (31m), defaulted var in yellow (33m).
    assert.match(res.stdout, /\x1b\[31m\{\{issue\}\}\x1b\[0m/);
    assert.match(res.stdout, /\x1b\[33m\{\{file=main\.go\}\}\x1b\[0m/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('show highlights whitespace-padded tags as written', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'padded.md'), 'Fix {{ issue }} in {{ file=main.go }}.');
    const res = runCli(['show', 'padded'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /\x1b\[31m\{\{ issue \}\}\x1b\[0m/);
    assert.match(res.stdout, /\x1b\[33m\{\{ file=main\.go \}\}\x1b\[0m/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('padded tags are filled from flags and reported in --status', () => {
    const { cwd, home } = makeDirs();
    const tpl = 'Review {{ file }} for {{ focus=bugs }}';
    const run = runCli([tpl, '--file=a.ts', '--no-interactive'], cwd, home);
    assert.strictEqual(run.status, 0);
    assert.strictEqual(run.stdout.trim(), 'Review a.ts for bugs');
    const status = runCli([tpl, '--no-interactive', '--status'], cwd, home);
    assert.strictEqual(status.status, 0);
    // Without padding support the status line claimed ✅ with only focus listed.
    assert.match(status.stdout, /📋 inline: file=___  focus=bugs\(default\)/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--status alone never prompts or errors on an unfilled blank', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{ file }}', '--status'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /📋 inline: file=___/);
    assert.doesNotMatch(res.stderr, /Missing value/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--status never asks even when stdin is a TTY', () => {
    const { cwd, home } = makeDirs();
    // Positive control: the same shim without --status must take the ask path,
    // otherwise the assertion below would pass with the `!statusOnly` term
    // removed from the interactive condition (as it did before this test).
    const asked = runCliAsTTY(['Review {{ file }}'], cwd, home);
    assert.strictEqual(asked.status, 1);
    assert.match(asked.stderr, /Variable "file" has no value and stdin is closed/);
    const res = runCliAsTTY(['Review {{ file }}', '--status'], cwd, home);
    assert.strictEqual(res.status, 0, res.stderr);
    assert.match(res.stdout, /📋 inline: file=___/);
    assert.doesNotMatch(res.stderr, /has no value|Missing value/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--status labels (default) by provenance, not by equality with the default', () => {
    const { cwd, home } = makeDirs();
    const tpl = 'Review {{ file }} for {{ focus=bugs }}';
    // Explicitly passing the same value as the default is a user choice, not a
    // fallback; before provenance tracking it was mislabelled (default).
    const explicit = runCli([tpl, '--file=a.ts', '--focus=bugs', '--no-interactive', '--status'], cwd, home);
    assert.strictEqual(explicit.status, 0);
    assert.strictEqual(explicit.stdout.trim(), '✅ inline: file=a.ts  focus=bugs');
    const fallback = runCli([tpl, '--file=a.ts', '--no-interactive', '--status'], cwd, home);
    assert.strictEqual(fallback.status, 0);
    assert.strictEqual(fallback.stdout.trim(), '✅ inline: file=a.ts  focus=bugs(default)');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('per-iteration status lines carry default provenance', () => {
    const { cwd, home } = makeDirs();
    const tpl = 'Review {{ file }} for {{ focus=bugs }}';
    const explicit = runCli([tpl, '--file=a.ts,b.ts', '--focus=bugs', '--no-interactive'], cwd, home);
    assert.strictEqual(explicit.status, 0);
    assert.match(explicit.stderr, /^✅ inline \[1\/2\]: file=a\.ts  focus=bugs$/m);
    assert.doesNotMatch(explicit.stderr, /\(default\)/);
    const fallback = runCli([tpl, '--file=a.ts,b.ts', '--no-interactive'], cwd, home);
    assert.strictEqual(fallback.status, 0);
    assert.match(fallback.stderr, /^✅ inline \[1\/2\]: file=a\.ts  focus=bugs\(default\)$/m);
    assert.match(fallback.stderr, /^✅ inline \[2\/2\]: file=b\.ts  focus=bugs\(default\)$/m);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
//# sourceMappingURL=cli-templates.test.js.map