import { test } from 'node:test';
import assert from 'node:assert';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { runCli, makeDirs } from './cli-test-helpers.js';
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
//# sourceMappingURL=cli-basic.test.js.map