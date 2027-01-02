import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { SUBCOMMANDS } from './flags.js';
import { runCli, makeDirs, CLI } from './cli-test-helpers.js';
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
//# sourceMappingURL=cli-flags.test.js.map