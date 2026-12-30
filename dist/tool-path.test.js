import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildInvocation, childEnv, envValue, executableExtensions, findTool, isAbsoluteDir, isExecutableFile, resolveExecutable, runTool, searchDirs, windowsCommandInterpreter, } from './tool-path.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const having = (...paths) => {
    const present = new Set(paths);
    return (path) => present.has(path);
};
test('envValue matches names exactly on POSIX and case-insensitively on Windows', () => {
    const env = { Path: 'C:\\bin', other: 'x' };
    assert.strictEqual(envValue(env, 'PATH', 'linux'), undefined);
    assert.strictEqual(envValue(env, 'PATH', 'win32'), 'C:\\bin');
    assert.strictEqual(envValue(env, 'MISSING', 'win32'), undefined);
});
test('isAbsoluteDir accepts only fully qualified directories', () => {
    for (const dir of ['/usr/bin', '/'])
        assert.ok(isAbsoluteDir(dir, 'linux'), dir);
    for (const dir of ['', '.', 'bin', './bin', '../bin'])
        assert.ok(!isAbsoluteDir(dir, 'linux'), dir);
    for (const dir of ['C:\\Program Files\\Git\\cmd', 'c:/tools', '\\\\server\\share\\bin'])
        assert.ok(isAbsoluteDir(dir, 'win32'), dir);
    for (const dir of ['', '.', 'bin', '.\\bin', '\\tools', 'C:tools', 'C:'])
        assert.ok(!isAbsoluteDir(dir, 'win32'), dir);
});
test('searchDirs keeps absolute PATH entries in order and drops relative and empty ones', () => {
    assert.deepStrictEqual(searchDirs({ PATH: '.::/usr/local/bin:bin:/usr/bin:' }, 'linux'), ['/usr/local/bin', '/usr/bin']);
    assert.deepStrictEqual(searchDirs({ PATH: '' }, 'linux'), []);
    assert.deepStrictEqual(searchDirs({}, 'linux'), ['/usr/bin', '/bin']);
    assert.deepStrictEqual(searchDirs({ Path: '.;;C:\\Git\\cmd;tools;"C:\\Program Files\\gh";\\rooted;D:rel' }, 'win32'), ['C:\\Git\\cmd', 'C:\\Program Files\\gh']);
    assert.deepStrictEqual(searchDirs({}, 'win32'), []);
});
test('executableExtensions follows PATHEXT order and keeps only startable kinds', () => {
    assert.deepStrictEqual(executableExtensions({}), ['.com', '.exe', '.bat', '.cmd']);
    assert.deepStrictEqual(executableExtensions({ PATHEXT: '' }), ['.com', '.exe', '.bat', '.cmd']);
    assert.deepStrictEqual(executableExtensions({ PathExt: '.CMD; .EXE ;.VBS;.JS;;.exe' }), ['.cmd', '.exe']);
});
test('isExecutableFile needs a regular file, and the execute bit off Windows', t => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-tool-path-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'tool');
    writeFileSync(file, '');
    chmodSync(file, 0o644);
    assert.strictEqual(isExecutableFile(dir), false);
    assert.strictEqual(isExecutableFile(join(dir, 'absent')), false);
    assert.strictEqual(isExecutableFile(file, 'win32'), true);
    if (process.platform !== 'win32') {
        assert.strictEqual(isExecutableFile(file, 'linux'), false);
        chmodSync(file, 0o755);
        assert.strictEqual(isExecutableFile(file, 'linux'), true);
    }
});
test('resolveExecutable returns the first match on an absolute PATH entry (POSIX)', () => {
    const context = {
        platform: 'linux',
        env: { PATH: '.::bin:/opt/a:/opt/b' },
        isExecutable: having('git', './git', 'bin/git', '/opt/b/git', '/opt/a/gh', '/opt/b/gh'),
    };
    assert.strictEqual(resolveExecutable('git', context), '/opt/b/git');
    assert.strictEqual(resolveExecutable('gh', context), '/opt/a/gh');
    assert.strictEqual(resolveExecutable('absent', context), undefined);
});
test('resolveExecutable never probes a path outside the absolute PATH entries', () => {
    for (const platform of ['linux', 'win32']) {
        const probed = [];
        const env = platform === 'win32' ? { Path: '.;;tools;C:\\bin' } : { PATH: '.::tools:/bin' };
        resolveExecutable('git', { platform, env, isExecutable: path => { probed.push(path); return false; } });
        const prefix = platform === 'win32' ? 'C:\\bin\\' : '/bin/';
        assert.ok(probed.length > 0, platform);
        for (const path of probed)
            assert.ok(path.startsWith(prefix), `${platform} probed ${path}`);
    }
});
test('resolveExecutable accepts only bare file names', () => {
    const context = { platform: 'linux', env: { PATH: '/bin' }, isExecutable: () => true };
    assert.strictEqual(resolveExecutable('git', context), '/bin/git');
    for (const name of ['', './git', 'sub/git', '/bin/git', 'sub\\git']) {
        assert.strictEqual(resolveExecutable(name, context), undefined, name);
    }
});
test('resolveExecutable applies PATHEXT per directory, in PATHEXT order (Windows)', () => {
    const env = { Path: 'C:\\first;C:\\second', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
    const resolve = (name, ...files) => resolveExecutable(name, { platform: 'win32', env, isExecutable: having(...files) });
    assert.strictEqual(resolve('git', 'C:\\second\\git.exe'), 'C:\\second\\git.exe');
    assert.strictEqual(resolve('git', 'C:\\first\\git.cmd', 'C:\\second\\git.exe'), 'C:\\first\\git.cmd');
    assert.strictEqual(resolve('git', 'C:\\first\\git.cmd', 'C:\\first\\git.exe'), 'C:\\first\\git.exe');
    // A name without one of the PATHEXT suffixes is not a match.
    assert.strictEqual(resolve('git', 'C:\\first\\git', 'C:\\first\\git.ps1'), undefined);
    // A name that already carries a startable extension is looked up as is.
    assert.strictEqual(resolve('cmd.exe', 'C:\\second\\cmd.exe', 'C:\\first\\cmd.exe.exe'), 'C:\\second\\cmd.exe');
    // PATHEXT narrows what counts.
    assert.strictEqual(resolveExecutable('git', { platform: 'win32', env: { ...env, PATHEXT: '.EXE' }, isExecutable: having('C:\\first\\git.cmd') }), undefined);
});
test('findTool resolves against the live PATH and follows PATH changes', { skip: process.platform === 'win32' && 'POSIX shim script' }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-tool-path-'));
    const prevPath = process.env.PATH;
    t.after(() => {
        process.env.PATH = prevPath;
        rmSync(dir, { recursive: true, force: true });
    });
    const tool = join(dir, 'pa-test-tool');
    writeFileSync(tool, '#!/bin/sh\necho ok\n', { mode: 0o755 });
    assert.strictEqual(findTool('pa-test-tool'), undefined);
    process.env.PATH = `${dir}${delimiter}${prevPath ?? ''}`;
    assert.strictEqual(findTool('pa-test-tool'), tool);
    // Same PATH: answered from the remembered lookup, even with the file gone.
    rmSync(tool);
    assert.strictEqual(findTool('pa-test-tool'), tool);
    process.env.PATH = prevPath;
    assert.strictEqual(findTool('pa-test-tool'), undefined);
});
test('windowsCommandInterpreter prefers ComSpec, then SystemRoot, then PATH, all absolute', () => {
    const system = 'C:\\Windows\\System32\\cmd.exe';
    const find = (env, ...files) => windowsCommandInterpreter({ env, isExecutable: having(...files) });
    assert.strictEqual(find({ ComSpec: 'D:\\shell\\cmd.exe', SystemRoot: 'C:\\Windows' }, 'D:\\shell\\cmd.exe', system), 'D:\\shell\\cmd.exe');
    assert.strictEqual(find({ COMSPEC: 'cmd.exe', SystemRoot: 'C:\\Windows' }, 'cmd.exe', system), system);
    assert.strictEqual(find({ ComSpec: 'D:\\gone\\cmd.exe', SYSTEMROOT: 'C:\\Windows' }, system), system);
    assert.strictEqual(find({ SystemRoot: 'Windows', Path: '.;E:\\bin' }, 'Windows\\System32\\cmd.exe', 'cmd.exe', 'E:\\bin\\cmd.exe'), 'E:\\bin\\cmd.exe');
    assert.strictEqual(find({ SystemRoot: 'C:\\Windows', Path: 'E:\\bin' }, 'E:\\bin\\cmd.exe'), 'E:\\bin\\cmd.exe');
    assert.strictEqual(find({ Path: '.' }, 'cmd.exe', '.\\cmd.exe'), undefined);
});
test('childEnv leaves the environment alone except on Windows', () => {
    const env = { PATH: '/bin', KEEP: '1' };
    assert.strictEqual(childEnv(env, 'linux'), undefined);
    assert.strictEqual(childEnv(env, 'darwin'), undefined);
    assert.deepStrictEqual(childEnv(env, 'win32'), { PATH: '/bin', KEEP: '1', NoDefaultCurrentDirectoryInExePath: '1' });
    assert.deepStrictEqual(env, { PATH: '/bin', KEEP: '1' });
});
test('buildInvocation starts binaries directly', () => {
    assert.deepStrictEqual(buildInvocation('/usr/bin/git', ['diff', '--staged'], { platform: 'linux' }), { file: '/usr/bin/git', args: ['diff', '--staged'] });
    // A .cmd suffix means nothing off Windows.
    assert.deepStrictEqual(buildInvocation('/opt/git.cmd', ['a b'], { platform: 'linux' }), { file: '/opt/git.cmd', args: ['a b'] });
    assert.deepStrictEqual(buildInvocation('C:\\Git\\cmd\\git.EXE', ['a b'], { platform: 'win32' }), { file: 'C:\\Git\\cmd\\git.EXE', args: ['a b'] });
});
test('buildInvocation runs a batch file through an absolute command interpreter', () => {
    const interpreter = 'C:\\Windows\\System32\\cmd.exe';
    const context = { platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, isExecutable: having(interpreter) };
    assert.deepStrictEqual(buildInvocation('C:\\Program Files\\x\\gh.CMD', ['pr', 'view', '--json', 'number', '--jq', '.number'], context), {
        file: interpreter,
        args: ['/d', '/s', '/c', '""C:\\Program Files\\x\\gh.CMD" pr view --json number --jq .number"'],
        windowsVerbatimArguments: true,
    });
    assert.deepStrictEqual(buildInvocation('C:\\x\\git.bat', [], context)?.args, ['/d', '/s', '/c', '""C:\\x\\git.bat""']);
    // Not expressible with plain quoting: declined rather than guessed at.
    assert.strictEqual(buildInvocation('C:\\x\\git.cmd', ['a b'], context), undefined);
    assert.strictEqual(buildInvocation('C:\\x\\git.cmd', ['a&b'], context), undefined);
    assert.strictEqual(buildInvocation('C:\\%TEMP%\\git.cmd', ['status'], context), undefined);
    // No absolute interpreter to be found.
    assert.strictEqual(buildInvocation('C:\\x\\git.cmd', ['status'], { platform: 'win32', env: { Path: '.' }, isExecutable: () => false }), undefined);
});
test('runTool reports a missing or unstartable tool as undefined without starting anything', t => {
    const exec = () => assert.fail('nothing should be started');
    assert.strictEqual(runTool('git', ['status'], {}, { find: () => undefined, exec }), undefined);
    // Found, but the arguments cannot travel through a batch shim: not missing,
    // so the tool_unstartable diagnostic fires (once, naming only the tool).
    const errors = t.mock.method(console, 'error', () => { });
    const prevLog = process.env.PROMPTARGS_LOG;
    process.env.PROMPTARGS_LOG = 'json';
    try {
        assert.strictEqual(runTool('git', ['a b'], {}, { platform: 'win32', env: {}, isExecutable: () => false, find: () => 'C:\\x\\git.cmd', exec }), undefined);
    }
    finally {
        if (prevLog === undefined)
            delete process.env.PROMPTARGS_LOG;
        else
            process.env.PROMPTARGS_LOG = prevLog;
    }
    assert.deepStrictEqual(errors.mock.calls.map(c => JSON.parse(c.arguments[0])), [{ event: 'tool_unstartable', status: 'git', error_class: 'unknown' }]);
});
test('runTool reports a found but unstartable tool once, with only its name', () => {
    const lines = [];
    const origError = console.error;
    const origLog = process.env.PROMPTARGS_LOG;
    console.error = (msg) => { lines.push(String(msg)); };
    process.env.PROMPTARGS_LOG = 'json';
    try {
        const context = { platform: 'win32', env: {}, isExecutable: () => false, find: () => 'C:\\%TOOLS%\\gh.cmd', exec: () => assert.fail('nothing should be started') };
        assert.strictEqual(runTool('gh', ['pr', 'view'], {}, context), undefined);
        assert.strictEqual(runTool('gh', ['pr', 'view'], {}, context), undefined);
    }
    finally {
        console.error = origError;
        if (origLog === undefined)
            delete process.env.PROMPTARGS_LOG;
        else
            process.env.PROMPTARGS_LOG = origLog;
    }
    assert.deepStrictEqual(lines.map(l => JSON.parse(l)), [{ event: 'tool_unstartable', status: 'gh', error_class: 'unknown' }]);
});
test('runTool passes the absolute path, the argument array and the options through', () => {
    const calls = [];
    const exec = (...call) => { calls.push(call); return 'out\n'; };
    assert.strictEqual(runTool('git', ['diff', '--staged'], { timeout: 5, maxBuffer: 7 }, { platform: 'linux', find: () => '/usr/bin/git', exec }), 'out\n');
    const interpreter = 'C:\\Windows\\System32\\cmd.exe';
    const windows = { platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, isExecutable: having(interpreter), exec };
    runTool('git', ['status'], {}, { ...windows, find: () => 'C:\\Git\\cmd\\git.exe' });
    runTool('gh', ['pr', 'view'], {}, { ...windows, find: () => 'C:\\x\\gh.cmd' });
    const stdio = ['pipe', 'pipe', 'pipe'];
    const env = { SystemRoot: 'C:\\Windows', NoDefaultCurrentDirectoryInExePath: '1' };
    assert.deepStrictEqual(calls, [
        ['/usr/bin/git', ['diff', '--staged'], { stdio, timeout: 5, maxBuffer: 7, env: undefined }],
        ['C:\\Git\\cmd\\git.exe', ['status'], { stdio, env }],
        [interpreter, ['/d', '/s', '/c', '""C:\\x\\gh.cmd" pr view"'], { stdio, env, windowsVerbatimArguments: true }],
    ]);
});
test('runTool runs a real tool found on PATH', { skip: process.platform === 'win32' && 'POSIX shim script' }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'pa-tool-path-'));
    const prevPath = process.env.PATH;
    t.after(() => {
        process.env.PATH = prevPath;
        rmSync(dir, { recursive: true, force: true });
    });
    writeFileSync(join(dir, 'pa-echo-tool'), '#!/bin/sh\nprintf "%s|" "$@"\n', { mode: 0o755 });
    process.env.PATH = `${dir}${delimiter}${prevPath ?? ''}`;
    assert.strictEqual(runTool('pa-echo-tool', ['a b', '$HOME', '*'], { timeout: 10_000 }), 'a b|$HOME|*|');
});
test('auto-detection uses git and gh from absolute PATH entries only, not the working directory', t => {
    // A working directory holding files named like the tools, and a PATH that
    // lists the working directory both as "." and as an empty entry.
    const cwd = mkdtempSync(join(tmpdir(), 'pa-tool-cwd-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    for (const tool of ['git', 'gh']) {
        writeFileSync(join(cwd, tool), `#!/bin/sh\necho ran > ${tool}-ran.txt\necho from-cwd\n`, { mode: 0o755 });
        for (const ext of ['.cmd', '.bat']) {
            writeFileSync(join(cwd, tool + ext), `@echo ran> ${tool}-ran.txt\r\n@echo from-cwd\r\n`);
        }
    }
    const env = {};
    let path = '';
    for (const [key, value] of Object.entries(process.env)) {
        if (key.toUpperCase() === 'PATH')
            path = value ?? '';
        else
            env[key] = value;
    }
    env.PATH = ['.', '', path].join(delimiter);
    const script = `
    const { autodetect } = await import(${JSON.stringify(pathToFileURL(join(__dirname, 'autodetect.js')).href)});
    const names = ['branch', 'repo', 'org', 'diff', 'user', 'pr'];
    console.log(JSON.stringify(names.map(name => autodetect(name) ?? null)));
  `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd, env, encoding: 'utf-8', timeout: 60_000 });
    assert.strictEqual(res.status, 0, res.stderr);
    assert.doesNotMatch(res.stdout, /from-cwd/);
    for (const tool of ['git', 'gh']) {
        assert.ok(!existsSync(join(cwd, `${tool}-ran.txt`)), `${tool} was started from the working directory`);
    }
});
//# sourceMappingURL=tool-path.test.js.map