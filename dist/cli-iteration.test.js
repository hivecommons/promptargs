import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, readFileSync, rmSync, chmodSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCli, makeDirs, CLI } from './cli-test-helpers.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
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
//# sourceMappingURL=cli-iteration.test.js.map