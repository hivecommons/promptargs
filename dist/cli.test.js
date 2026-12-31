import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync, rmSync, chmodSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { SUBCOMMANDS } from './flags.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, 'cli.js');
function runCli(args, cwd, home) {
    const result = spawnSync(process.execPath, [CLI, ...args], {
        cwd,
        encoding: 'utf-8',
        env: { ...process.env, HOME: home, USERPROFILE: home },
        // A CLI that unexpectedly starts the UI server would otherwise block the
        // suite until the CI job timeout; fail the test instead.
        timeout: 30_000,
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
// Spawning cannot allocate a pty portably, so cli.js only ever sees a piped
// stdin here. This preloads a one-line module that reports stdin as a TTY, so
// the `interactive` condition in cli.ts is reached with isTTY === true and
// the asked-vs-not-asked decision becomes observable: with stdin at EOF, the
// ask path fails fast with the "stdin is closed" diagnostic.
const TTY_SHIM = 'data:text/javascript,Object.defineProperty(process.stdin,"isTTY",{value:true})';
function runCliAsTTY(args, cwd, home) {
    const result = spawnSync(process.execPath, ['--import', TTY_SHIM, CLI, ...args], {
        cwd,
        encoding: 'utf-8',
        env: { ...process.env, HOME: home, USERPROFILE: home },
        input: '',
        timeout: 30_000,
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
// Each test gets an isolated cwd and HOME so ~/.prompts and ./.prompts
// from the host machine never leak into template resolution.
function makeDirs() {
    const base = mkdtempSync(join(tmpdir(), 'promptargs-cli-test-'));
    const cwd = join(base, 'work');
    const home = join(base, 'home');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(home, { recursive: true });
    return { cwd, home };
}
test('no args prints help and exits 0', () => {
    const { cwd, home } = makeDirs();
    const res = runCli([], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /promptargs — Template arguments for AI prompts/);
    assert.match(res.stdout, /Auto-detected variables:/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('-h and --help anywhere on the command line print usage and exit 0', () => {
    const { cwd, home } = makeDirs();
    const cases = [['-h'], ['show', '--help'], ['Hello {{name}}', '--help'], ['Hello {{name}}', '-h'], ['list', '--help'], ['env', '--help']];
    for (const args of cases) {
        const res = runCli(args, cwd, home);
        assert.strictEqual(res.status, 0, `exit code for ${args.join(' ')}`);
        assert.match(res.stdout, /Usage:/, `usage for ${args.join(' ')}`);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('-h as the value of a preceding bare --flag is not the help flag', () => {
    const { cwd, home } = makeDirs();
    for (const args of [
        ['Hello {{name}}', '--name', '-h', '--no-interactive'],
        ['Hello {{name}}', '--name=-h', '--no-interactive'],
    ]) {
        const res = runCli(args, cwd, home);
        assert.strictEqual(res.status, 0, `exit code for ${args.join(' ')}`);
        assert.strictEqual(res.stdout.trim(), 'Hello -h', `output for ${args.join(' ')}`);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('a {{help}} blank is rejected as reserved', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Hello {{help}}', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Unsupported variable name "help": it is reserved for the --help flag/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('help subcommand and --help flag print usage', () => {
    const { cwd, home } = makeDirs();
    for (const arg of ['help', '--help']) {
        const res = runCli([arg], cwd, home);
        assert.strictEqual(res.status, 0, `exit code for ${arg}`);
        assert.match(res.stdout, /Usage:/);
        assert.match(res.stdout, /Flags \(place after the template name; -h\/--help works anywhere\):/);
        assert.match(res.stdout, /--port=N/);
        assert.match(res.stdout, /--port=0 lets the OS pick a free port/);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('env subcommand lists every autodetect variable', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['env'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /Auto-detected variables:/);
    // Non-git cwd: variables should render as "(not detected)" rather than crash.
    assert.match(res.stdout, /\{\{branch\}\}/);
    assert.match(res.stdout, /\{\{repo\}\}/);
    assert.match(res.stdout, /\{\{date\}\}/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('inline template expands flag values', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Hello {{name}}', '--name=World', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), 'Hello World');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('inline template expands ampersand tags', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['A: {{&word}}', '--word=hi', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), 'A: hi');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('inline template with an unfilled blank under --no-interactive exits 1', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}}', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Missing value for \{\{file\}\}: pass --file=<value> or run without --no-interactive to be asked\./);
    assert.strictEqual(res.stdout, '');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('inline template whose flag expands to nothing under --no-interactive exits 1', () => {
    const { cwd, home } = makeDirs();
    const emptyFile = join(cwd, 'empty.txt');
    writeFileSync(emptyFile, '\n');
    const res = runCli(['Review {{file}}', `--file=@${emptyFile}`, '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Missing value for \{\{file\}\}: give --file a non-empty value or run without --no-interactive to be asked\./);
    assert.strictEqual(res.stdout, '');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('inline template with an empty --file= under --no-interactive exits 1', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}}', '--file=', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Missing value for \{\{file\}\}: give --file a non-empty value/);
    assert.strictEqual(res.stdout, '');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('inline template with a default succeeds under --no-interactive', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file=x}}', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), 'Review x');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('inline template with a flag value succeeds under --no-interactive', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}}', '--file=a', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), 'Review a');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('template without variables is printed as-is', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'plain.md'), 'No variables here.\n');
    const res = runCli(['plain', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /No variables here\./);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('template without variables honours --json', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'plain.md'), 'No variables here.\n');
    const res = runCli(['plain', '--json', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(JSON.parse(res.stdout), 'No variables here.\n');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('template without variables honours --status', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'plain.md'), 'No variables here.\n');
    const res = runCli(['plain', '--status', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), '✅ plain:');
    assert.doesNotMatch(res.stdout, /No variables here/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--status shows the [1/N] iteration marker when a value fans out', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'review.md'), 'Review {{file}}');
    const multiRes = runCli(['review', '--file=a.go,b.go,c.go', '--status', '--no-interactive'], cwd, home);
    assert.strictEqual(multiRes.status, 0);
    assert.match(multiRes.stdout, /\[1\/3\]/);
    const scalarRes = runCli(['review', '--file=a.go', '--status', '--no-interactive'], cwd, home);
    assert.strictEqual(scalarRes.status, 0);
    assert.doesNotMatch(scalarRes.stdout, /\[1\//);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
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
test('ui subcommand rejects a non-numeric, bare or out-of-range --port', () => {
    const { cwd, home } = makeDirs();
    for (const arg of ['--port=abc', '--port', '--port=1.5', '--port=70000', '--port=-1', '--port=']) {
        const res = runCli(['ui', arg], cwd, home);
        assert.strictEqual(res.status, 1, arg);
        assert.match(res.stderr, /Invalid --port/, arg);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('ui subcommand rejects unknown flags before starting the server', () => {
    const { cwd, home } = makeDirs();
    try {
        for (const { args, flag } of [
            { args: ['--prot=3700'], flag: 'prot' },
            { args: ['--prot', '3700'], flag: 'prot' },
            { args: ['--json'], flag: 'json' },
            { args: ['--cross'], flag: 'cross' },
            { args: ['--cross', '--status'], flag: 'cross' },
            { args: ['--status'], flag: 'status' },
            { args: ['--no-interactive'], flag: 'no-interactive' },
            { args: ['--port=0', '--json'], flag: 'json' },
            { args: ['--json', '--port=0'], flag: 'json' },
            { args: ['--__proto__=3700'], flag: '__proto__' },
        ]) {
            const res = runCli(['ui', ...args], cwd, home);
            assert.strictEqual(res.status, 1, args.join(' '));
            assert.ok(res.stderr.includes(`Unknown flag --${flag}: ui only accepts --port=<value>`), res.stderr);
            assert.strictEqual(res.stdout, '', args.join(' '));
        }
    }
    finally {
        rmSync(dirname(cwd), { recursive: true, force: true });
    }
});
test('flags before the template report the required argument order', () => {
    const { cwd, home } = makeDirs();
    try {
        for (const args of [
            ['--json', 'review'],
            ['--json', 'review', '--file=src/main.ts'],
            ['--no-interactive', 'review'],
            ['--json', 'Fix {{file}}'],
            ['--file', 'review'],
            ['--json'],
        ]) {
            const res = runCli(args, cwd, home);
            assert.strictEqual(res.status, 1, args.join(' '));
            assert.ok(res.stderr.includes('Missing template: the template name must come before any flags (promptargs <template> --var=value)'), res.stderr);
            assert.strictEqual(res.stdout, '', args.join(' '));
        }
    }
    finally {
        rmSync(dirname(cwd), { recursive: true, force: true });
    }
});
test('extra positional arguments are rejected instead of ignored', () => {
    const { cwd, home } = makeDirs();
    for (const args of [['review', 'no-interactive'], ['ui', 'extra'], ['list', '--json'], ['show', 'review', '--json'], ['init', '--force'], ['env', 'extra']]) {
        const res = runCli(args, cwd, home);
        assert.strictEqual(res.status, 1, args.join(' '));
        assert.match(res.stderr, /Unexpected argument: (no-interactive|extra|--json|--force)/, args.join(' '));
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('show without a template name exits 1 with usage', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['show'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Usage: promptargs show <template>/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('show with unknown template exits 1', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['show', 'ghost'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Template "ghost" not found\./);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('zip mode pairs array values positionally', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}} for {{focus}}', '--file=a.go,b.go', '--focus=x,y', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    const runs = res.stdout.trim().split('\n---\n');
    assert.strictEqual(runs.length, 2);
    assert.match(runs[0], /Review a\.go for x/);
    assert.match(runs[1], /Review b\.go for y/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--cross produces the full cross-product of array values', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}} for {{focus}}', '--file=a.go,b.go', '--focus=x,y', '--cross', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    const runs = res.stdout.trim().split('\n---\n');
    assert.strictEqual(runs.length, 4);
    const combos = ['a.go for x', 'a.go for y', 'b.go for x', 'b.go for y'];
    for (const combo of combos) {
        assert.ok(runs.some(r => r.includes(combo)), `missing combination: ${combo}`);
    }
    // Multi-run mode also writes a progress status line per run to stderr.
    assert.match(res.stderr, /\[1\/4\]/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--json emits a single string for one run and an array for many', () => {
    const { cwd, home } = makeDirs();
    const single = runCli(['Hi {{name}}', '--name=Ada', '--json', '--no-interactive'], cwd, home);
    assert.strictEqual(single.status, 0);
    assert.strictEqual(JSON.parse(single.stdout), 'Hi Ada');
    const multi = runCli(['Hi {{name}}', '--name=Ada,Bob', '--json', '--no-interactive'], cwd, home);
    assert.strictEqual(multi.status, 0);
    assert.deepStrictEqual(JSON.parse(multi.stdout), ['Hi Ada', 'Hi Bob']);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--status prints only the status line for the first iteration', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}} for {{focus=bugs}}', '--file=a.go', '--status', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /file=a\.go/);
    assert.match(res.stdout, /focus=bugs\(default\)/);
    assert.doesNotMatch(res.stdout, /Review a\.go/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('defaults fill unset variables in non-interactive mode', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Be {{tone=concise}} about {{file}}', '--file=x.ts', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /Be concise about x\.ts/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('valueless flags are treated as boolean "true"', () => {
    const { cwd, home } = makeDirs();
    // --no-interactive has no "=", exercising the parseFlags boolean branch;
    // {{flagged}} picks up an explicit value while iteration still succeeds.
    const res = runCli(['{{a}} and {{b}}', '--a=1', '--b=2', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), '1 and 2');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('@file array syntax reads one value per line', () => {
    const { cwd, home } = makeDirs();
    writeFileSync(join(cwd, 'names.txt'), 'Ada\nBob\n');
    const res = runCli(['Hi {{name}}', '--name=@names.txt', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    const runs = res.stdout.trim().split('\n---\n');
    assert.strictEqual(runs.length, 2);
    assert.match(runs[0], /Hi Ada/);
    assert.match(runs[1], /Hi Bob/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('ui subcommand parses --port and surfaces server errors', async () => {
    // Occupy a port so `promptargs ui` fails fast and deterministically —
    // this exercises the ui dispatch path without leaving a server running.
    const { createServer } = await import('node:net');
    const blocker = createServer();
    await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address();
    try {
        const { cwd, home } = makeDirs();
        const res = runCli(['ui', `--port=${port}`], cwd, home);
        assert.strictEqual(res.status, 1);
        assert.match(res.stderr, new RegExp(`Port ${port} is in use`));
        rmSync(dirname(cwd), { recursive: true, force: true });
    }
    finally {
        await new Promise(resolve => blocker.close(resolve));
    }
});
test('ui subcommand without --port targets the default port 3700', async () => {
    // Occupy the default port so `promptargs ui` (no flags) fails fast on
    // EADDRINUSE, proving the no-port dispatch path reaches startUI's default.
    const { createServer } = await import('node:net');
    const blocker = createServer();
    const bound = await new Promise(resolve => {
        blocker.once('error', () => resolve(false));
        blocker.listen(3700, '127.0.0.1', () => resolve(true));
    });
    // If binding failed, another process already holds 3700 — the CLI will
    // still hit EADDRINUSE, so the assertions below hold either way.
    try {
        const { cwd, home } = makeDirs();
        const res = runCli(['ui'], cwd, home);
        assert.strictEqual(res.status, 1);
        assert.match(res.stderr, /Port 3700 is in use\. Try: promptargs ui --port=3701/);
        rmSync(dirname(cwd), { recursive: true, force: true });
    }
    finally {
        if (bound)
            await new Promise(resolve => blocker.close(resolve));
    }
});
test('env truncates a long staged diff to a preview with ellipsis', () => {
    const { cwd, home } = makeDirs();
    const git = (gitArgs) => spawnSync('git', gitArgs, { cwd, encoding: 'utf-8', env: { ...process.env, HOME: home }, timeout: 10_000 });
    git(['init', '-q']);
    writeFileSync(join(cwd, 'big.txt'), 'x'.repeat(300) + '\n');
    git(['add', 'big.txt']);
    const res = runCli(['env'], cwd, home);
    assert.strictEqual(res.status, 0);
    // The diff was detected (green, not "(not detected)") …
    assert.match(res.stdout, /\x1b\[32m\{\{diff\}\}\x1b\[0m = diff --git/);
    // … and truncated: the 300-char payload line never appears, the ellipsis does.
    assert.ok(!res.stdout.includes('x'.repeat(100)), 'full diff body leaked into preview');
    assert.match(res.stdout, /\.\.\./);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('a directory named like a template is skipped and does not break other commands', () => {
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts', 'broken.md'), { recursive: true });
    writeFileSync(join(cwd, '.prompts', 'review.md'), 'Review {{file}}');
    const list = runCli(['list'], cwd, home);
    assert.strictEqual(list.status, 0);
    assert.match(list.stdout, /review/);
    const run = runCli(['review', '--file=a.go', '--no-interactive'], cwd, home);
    assert.strictEqual(run.status, 0);
    assert.match(run.stdout, /Review a\.go/);
    const show = runCli(['show', 'broken'], cwd, home);
    assert.strictEqual(show.status, 1);
    assert.doesNotMatch(show.stderr, /EISDIR/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('an unreadable template is reported inline by list and as a usage error by show', (t) => {
    if (process.getuid?.() === 0)
        return t.skip('root bypasses file permissions');
    const { cwd, home } = makeDirs();
    const bad = join(cwd, '.prompts', 'private.md');
    mkdirSync(join(cwd, '.prompts'), { recursive: true });
    writeFileSync(bad, 'secret');
    writeFileSync(join(cwd, '.prompts', 'review.md'), 'Review {{file}}');
    chmodSync(bad, 0o000);
    try {
        const list = runCli(['list'], cwd, home);
        assert.strictEqual(list.status, 0);
        assert.match(list.stdout, /private[\s\S]*vars: \(error: .*EACCES/);
        assert.match(list.stdout, /review/);
        assert.strictEqual(runCli(['review', '--file=a.go', '--no-interactive'], cwd, home).status, 0);
        const show = runCli(['show', 'private'], cwd, home);
        assert.strictEqual(show.status, 1);
        assert.ok(show.stderr.includes(bad));
        assert.match(show.stderr, /EACCES/);
    }
    finally {
        chmodSync(bad, 0o644);
        rmSync(dirname(cwd), { recursive: true, force: true });
    }
});
test('a glob crossing an unreadable directory logs a diagnostic and still exits 0', (t) => {
    if (process.getuid?.() === 0)
        return t.skip('root bypasses directory permissions');
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, 'src', 'locked'), { recursive: true });
    writeFileSync(join(cwd, 'src', 'a.ts'), '');
    writeFileSync(join(cwd, 'src', 'locked', 'b.ts'), '');
    chmodSync(join(cwd, 'src', 'locked'), 0o000);
    const run = (env) => spawnSync(process.execPath, [CLI, 'Review {{file}}', '--file=src/**', '--no-interactive'], {
        cwd,
        encoding: 'utf-8',
        env: { ...process.env, HOME: home, USERPROFILE: home, ...env },
        timeout: 30_000,
    });
    try {
        // Default mode: one plain stderr line naming the skip, and the run
        // still succeeds with the readable files.
        const plain = run({});
        assert.strictEqual(plain.status, 0, plain.stderr);
        assert.match(plain.stdout, /Review src\/a\.ts/);
        assert.match(plain.stderr, /promptargs: glob value skipped 1 unreadable directory \(EACCES\)/);
        // JSON mode: one resolver_glob_dir_unreadable line with a bounded count
        // and the error class, and no paths anywhere in the JSON output.
        const json = run({ PROMPTARGS_LOG: 'json' });
        assert.strictEqual(json.status, 0, json.stderr);
        const events = json.stderr.trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
        assert.deepStrictEqual(events.filter(e => e.event === 'resolver_glob_dir_unreadable'), [{ event: 'resolver_glob_dir_unreadable', count: 1, error_class: 'io' }]);
        assert.ok(!json.stderr.includes(join(cwd, 'src', 'locked')), 'the JSON output leaks no path');
    }
    finally {
        chmodSync(join(cwd, 'src', 'locked'), 0o755);
        rmSync(dirname(cwd), { recursive: true, force: true });
    }
});
test('--parallel is not advertised in help or the README', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['help'], cwd, home);
    assert.doesNotMatch(res.stdout, /--parallel/);
    const readme = readFileSync(join(__dirname, '..', 'README.md'), 'utf-8');
    assert.doesNotMatch(readme, /--parallel/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--var value (space-separated) binds the value', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}} for {{focus=bugs}}', '--file', 'src/x', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /Review src\/x for bugs/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--var=value behaviour is unchanged', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}}', '--file=src/x', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /Review src\/x/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--json followed by another arg still acts as a switch', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}}', '--json', '--file=src/x', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.doesNotThrow(() => JSON.parse(res.stdout));
    assert.match(res.stdout, /src\/x/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('bare --var with no value errors instead of binding "true"', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}}', '--no-interactive', '--file'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Invalid --file: --file requires a value: --file=<value>/);
    assert.strictEqual(res.stdout, '');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('bare --var followed by another flag errors instead of swallowing the flag', () => {
    // A naive `args[++i]` would bind "--json" / "--focus=x" as the value of
    // --file. The next token starting with "--" must leave --file bare.
    const { cwd, home } = makeDirs();
    for (const next of ['--json', '--focus=x', '--no-interactive']) {
        const res = runCli(['Review {{file}} {{focus=bugs}}', '--file', next, '--no-interactive'], cwd, home);
        assert.strictEqual(res.status, 1, next);
        assert.match(res.stderr, /Invalid --file: --file requires a value: --file=<value>/, next);
        assert.strictEqual(res.stdout, '', next);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('--var value accepts a value that starts with a single dash', () => {
    // Only "--" marks the next token as a flag; "-O2" or "-" is a value.
    const { cwd, home } = makeDirs();
    const res = runCli(['Build {{opt}}', '--opt', '-O2', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), 'Build -O2');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('switches never consume the following token even if it is not a flag', () => {
    // "yes" after --json is a stray positional, not a value: --json stays a
    // switch, so "yes" is left over and rejected as an unexpected argument
    // rather than being bound as the value of json.
    const { cwd, home } = makeDirs();
    const res = runCli(['X {{json}}', '--json', 'yes', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Unexpected argument: yes/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('ui subcommand accepts the space-separated --port value form', async () => {
    // Out-of-range via the space form must hit the integer validator, not the
    // "requires a value" parser error.
    const { cwd, home } = makeDirs();
    const bad = runCli(['ui', '--port', '70000'], cwd, home);
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stderr, /Invalid --port: expected an integer from 0 to 65535/);
    assert.doesNotMatch(bad.stderr, /requires a value/);
    // In-range via the space form must reach startUI with that port.
    const { createServer } = await import('node:net');
    const blocker = createServer();
    await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address();
    try {
        const res = runCli(['ui', '--port', String(port)], cwd, home);
        assert.strictEqual(res.status, 1);
        assert.match(res.stderr, new RegExp(`Port ${port} is in use`));
    }
    finally {
        await new Promise(resolve => blocker.close(resolve));
        rmSync(dirname(cwd), { recursive: true, force: true });
    }
});
test('cli treats non-TTY stdin as non-interactive instead of printing nothing', () => {
    const { cwd, home } = makeDirs();
    const res = spawnSync(process.execPath, [CLI, 'Hi {{pa_unfilled}}'], {
        cwd,
        encoding: 'utf-8',
        env: { ...process.env, HOME: home, USERPROFILE: home },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30_000,
    });
    assert.strictEqual(res.status, 1);
    assert.strictEqual(res.stdout, '');
    assert.ok(res.stderr.includes('Missing value for {{pa_unfilled}}'), res.stderr);
    assert.ok(res.stderr.includes('stdin is not a terminal, so it cannot be asked for.'), res.stderr);
    assert.ok(!res.stderr.includes('run without --no-interactive'), res.stderr);
});
test('every SUBCOMMANDS name is dispatched before template lookup', () => {
    // A template file named after a subcommand must never be expanded: the
    // subcommand wins (and `list` flags the file as unreachable). `ui` is left
    // out because it starts a server instead of returning.
    const { cwd, home } = makeDirs();
    mkdirSync(join(cwd, '.prompts'), { recursive: true });
    for (const name of SUBCOMMANDS) {
        if (name === 'ui')
            continue;
        writeFileSync(join(cwd, '.prompts', `${name}.md`), 'EXPANDED-{{x}}-SENTINEL\n');
        const res = runCli([name, '--x=yes', '--no-interactive'], cwd, home);
        assert.doesNotMatch(res.stdout + res.stderr, /EXPANDED-yes-SENTINEL/, `${name} ran as a template`);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('a switch given a value errors instead of enabling the switch', () => {
    const { cwd, home } = makeDirs();
    for (const flag of ['--json=false', '--json=', '--cross=0']) {
        const name = flag.split('=')[0];
        const res = runCli(['Hi {{name}}', '--name=x', flag], cwd, home);
        assert.strictEqual(res.status, 1, flag);
        assert.match(res.stderr, new RegExp(`Invalid ${name}: ${name} takes no value`));
        assert.strictEqual(res.stdout, '', flag);
    }
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('a flag that names no blank errors instead of being dropped', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Review {{file}}', '--file=main.go', '--fiel=x', '--no-interactive'], cwd, home);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /Unknown flag --fiel: template "inline" has no \{\{fiel\}\} blank\./);
    assert.doesNotMatch(res.stderr, /promptargs show/);
    assert.strictEqual(res.stdout, '');
    // Space-separated form and a comment-only inline template are rejected the same way.
    const spaced = runCli(['Review {{file}}', '--fiel', 'main.go', '--no-interactive'], cwd, home);
    assert.strictEqual(spaced.status, 1);
    assert.match(spaced.stderr, /Unknown flag --fiel: template "inline" has no \{\{fiel\}\} blank\./);
    assert.strictEqual(spaced.stdout, '');
    const comment = runCli(['{{! comment}}', '--branch=main', '--no-interactive'], cwd, home);
    assert.strictEqual(comment.status, 1);
    assert.match(comment.stderr, /Unknown flag --branch: template "inline" has no \{\{branch\}\} blank\./);
    assert.strictEqual(comment.stdout, '');
    mkdirSync(join(cwd, '.prompts'));
    writeFileSync(join(cwd, '.prompts', 'plain.md'), 'plain text\n');
    const plain = runCli(['plain', '--foo=1'], cwd, home);
    assert.strictEqual(plain.status, 1);
    assert.match(plain.stderr, /Unknown flag --foo: template "plain" has no \{\{foo\}\} blank\. Run "promptargs show plain"/);
    // --port is reserved only for `ui`; on template runs it is an ordinary variable.
    const portUnknown = runCli(['plain', '--port=3700', '--no-interactive'], cwd, home);
    assert.strictEqual(portUnknown.status, 1);
    assert.match(portUnknown.stderr, /Unknown flag --port: template "plain" has no \{\{port\}\} blank\./);
    const portBlank = runCli(['Port {{port=80}}', '--port=3700', '--no-interactive'], cwd, home);
    assert.strictEqual(portBlank.status, 0);
    assert.strictEqual(portBlank.stdout.trim(), 'Port 3700');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('a declared flag together with a switch still works', () => {
    const { cwd, home } = makeDirs();
    const res = runCli(['Hi {{name}}', '--name=x', '--json'], cwd, home);
    assert.strictEqual(res.status, 0);
    assert.strictEqual(res.stdout.trim(), '"Hi x"');
    rmSync(dirname(cwd), { recursive: true, force: true });
});
test('a set-delimiter tag is a usage error instead of silently dropping later blanks', () => {
    const { cwd, home } = makeDirs();
    const tpl = '{{=<% %>=}}Review <%file%> for {{focus}}';
    const run = runCli([tpl, '--focus=security', '--no-interactive'], cwd, home);
    assert.strictEqual(run.status, 1);
    assert.strictEqual(run.stdout, '');
    assert.match(run.stderr, /Unsupported tag \{\{=<% %>=\}\}: changing the Mustache delimiters is not supported/);
    const status = runCli([tpl, '--focus=security', '--status'], cwd, home);
    assert.strictEqual(status.status, 1);
    assert.match(status.stderr, /Unsupported tag/);
    rmSync(dirname(cwd), { recursive: true, force: true });
});
//# sourceMappingURL=cli.test.js.map