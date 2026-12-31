import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs, { chmodSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, lstatSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// Isolate HOME before importing commands.js, which imports loader.js.
// loader.ts evaluates homedir() at import time, so we must set HOME first.
const fakeHome = mkdtempSync(join(process.cwd(), '.pa-home-'));
process.env.HOME = fakeHome;
mkdirSync(join(fakeHome, '.prompts'));
const { doShow, doList, doInit, printEnv } = await import('./commands.js');
const { UsageError } = await import('./flags.js');
function captureShowNamed(name, content) {
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-show-'));
    mkdirSync(join(dir, '.prompts'));
    writeFileSync(join(dir, '.prompts', `${name}.md`), content);
    const prevCwd = process.cwd();
    const origLog = console.log;
    const origErr = console.error;
    const out = [];
    const err = [];
    process.chdir(dir);
    console.log = (...args) => { out.push(args.map(String).join(' ')); };
    console.error = (...args) => { err.push(args.map(String).join(' ')); };
    try {
        doShow(name);
    }
    finally {
        console.log = origLog;
        console.error = origErr;
        process.chdir(prevCwd);
        rmSync(dir, { recursive: true, force: true });
    }
    return { out: out.join('\n'), err: err.join('\n') };
}
function captureShow(templateContent) {
    return captureShowNamed('demo', templateContent).out;
}
function captureList(templateContent, templateName = 'demo.md') {
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-list-'));
    mkdirSync(join(dir, '.prompts'));
    writeFileSync(join(dir, '.prompts', templateName), templateContent);
    const prevCwd = process.cwd();
    const origLog = console.log;
    const lines = [];
    process.chdir(dir);
    console.log = (...args) => {
        lines.push(args.map(String).join(' '));
    };
    try {
        doList();
    }
    finally {
        console.log = origLog;
        process.chdir(prevCwd);
        rmSync(dir, { recursive: true, force: true });
    }
    return lines.join('\n');
}
after(() => {
    rmSync(fakeHome, { recursive: true, force: true });
});
describe('printEnv', () => {
    it('keeps a staged multi-line diff preview on one line before the next row', () => {
        const dir = mkdtempSync(join(tmpdir(), 'promptargs-env-'));
        const prevCwd = process.cwd();
        const prevPath = process.env.PATH;
        const origLog = console.log;
        const lines = [];
        try {
            execFileSync('git', ['init', '-q', dir], { timeout: 10_000 });
            writeFileSync(join(dir, 'example.txt'), 'first line\nsecond line\n');
            writeFileSync(join(dir, 'gh'), '#!/bin/sh\nexit 1\n');
            chmodSync(join(dir, 'gh'), 0o755);
            process.env.PATH = `${dir}:${prevPath ?? ''}`;
            execFileSync('git', ['-C', dir, 'add', 'example.txt'], { timeout: 10_000 });
            process.chdir(dir);
            console.log = (...args) => { lines.push(args.map(String).join(' ')); };
            printEnv();
            const output = lines.join('\n').replace(/\x1b\[[0-9;]*m/g, '');
            assert.match(output, /{{diff}} = [^\r\n]*⏎[^\r\n]*\n  {{pr}} = /);
        }
        finally {
            console.log = origLog;
            if (prevPath === undefined)
                delete process.env.PATH;
            else
                process.env.PATH = prevPath;
            process.chdir(prevCwd);
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
describe('doShow', () => {
    it('throws UsageError when no template name is given', () => {
        assert.throws(() => doShow(undefined), {
            name: 'UsageError',
            message: 'Usage: promptargs show <template>',
        });
    });
    it('throws UsageError for an unknown template', () => {
        assert.throws(() => doShow('no-such-template-198'), (e) => {
            assert.ok(e instanceof UsageError);
            assert.strictEqual(e.message, 'Template "no-such-template-198" not found.');
            return true;
        });
    });
    it('colours every occurrence of a blank as having a default when any occurrence declares one', () => {
        const out = captureShow('Hi {{name}}, again {{name=World}}; {{other}}');
        assert.ok(out.includes('\x1b[33m{{name}}\x1b[0m'), 'first occurrence should be yellow');
        assert.ok(out.includes('\x1b[33m{{name=World}}\x1b[0m'), 'declaring occurrence should be yellow');
        assert.ok(out.includes('\x1b[31m{{other}}\x1b[0m'), 'blank without default stays red');
    });
});
describe('doList', () => {
    it('prints vars: (none) for a template with no variables', () => {
        const out = captureList('Just a static prompt.\n');
        assert.ok(out.includes('vars: (none)'), 'should print vars: (none)');
        assert.ok(!out.includes('vars: {{}}'), 'should not print vars: {{}}');
    });
    it('prints vars: {{name}}  {{focus=x}} for templates with variables', () => {
        const out = captureList('Review {{file}} for {{focus=correctness}} issues.\n');
        assert.ok(out.includes('vars:'), 'should have vars line');
        assert.ok(out.includes('{{file}}'), 'should include {{file}}');
        assert.ok(out.includes('{{focus=correctness}}'), 'should include {{focus=correctness}}');
    });
    it('marks a template named after a subcommand as unreachable instead of listing its vars', () => {
        const out = captureList('List {{dir}}.\n', 'list.md');
        assert.ok(out.includes('(unreachable: name collides with the "list" subcommand; rename the file)'));
        assert.ok(!out.includes('vars:'), 'should not print a vars line');
    });
    it('does not mark a normally named template as unreachable', () => {
        const out = captureList('Hello {{who}}.\n', 'greet.md');
        assert.ok(!out.includes('unreachable'));
        assert.ok(out.includes('vars: {{who}}'));
    });
});
describe('doShow subcommand collisions', () => {
    it('warns on stderr before previewing a template named after a subcommand', () => {
        const { out, err } = captureShowNamed('list', 'List {{dir}}.\n');
        assert.ok(err.includes('(unreachable: name collides with the "list" subcommand; rename the file)'));
        assert.ok(out.includes('List'));
    });
    it('prints no warning for a normally named template', () => {
        const { err } = captureShowNamed('greet', 'Hello.\n');
        assert.strictEqual(err, '');
    });
    it('emits a JSON line without the template name under PROMPTARGS_LOG=json', () => {
        const prev = process.env.PROMPTARGS_LOG;
        process.env.PROMPTARGS_LOG = 'json';
        try {
            const { out, err } = captureShowNamed('list', 'List {{dir}}.\n');
            assert.deepStrictEqual(JSON.parse(err), { event: 'cli_subcommand_collision', status: 'unreachable' });
            assert.ok(out.includes('List'));
        }
        finally {
            if (prev === undefined)
                delete process.env.PROMPTARGS_LOG;
            else
                process.env.PROMPTARGS_LOG = prev;
        }
    });
});
describe('doInit with a symlinked project .prompts', () => {
    for (const [label, dangling] of [['a symlink to a directory', false], ['a dangling symlink', true]]) {
        it(`refuses ${label} without writing through it`, (t) => {
            const root = mkdtempSync(join(process.cwd(), '.pa-initlink-'));
            const target = join(root, 'elsewhere');
            if (!dangling)
                mkdirSync(target);
            mkdirSync(join(root, 'proj'));
            symlinkSync(target, join(root, 'proj', '.prompts'));
            const errs = t.mock.method(console, 'error', () => { });
            const logs = t.mock.method(console, 'log', () => { });
            const prevCwd = process.cwd();
            const prevExit = process.exitCode;
            process.chdir(join(root, 'proj'));
            try {
                doInit();
                assert.strictEqual(process.exitCode, 1);
                assert.ok(errs.mock.calls.some(c => /is a symlink/.test(String(c.arguments[0]))));
                assert.ok(!logs.mock.calls.some(c => /already exists/.test(String(c.arguments[0]))));
                assert.ok(lstatSync(join(root, 'proj', '.prompts')).isSymbolicLink());
                assert.strictEqual(existsSync(join(target, 'review.md')), false);
            }
            finally {
                process.exitCode = prevExit;
                process.chdir(prevCwd);
                rmSync(root, { recursive: true, force: true });
            }
        });
    }
});
describe('doInit when .prompts is a regular file', () => {
    it('throws UsageError and does not write anything', (t) => {
        const root = mkdtempSync(join(process.cwd(), '.pa-initfile-'));
        mkdirSync(join(root, 'proj'));
        writeFileSync(join(root, 'proj', '.prompts'), 'I am a file');
        const errs = t.mock.method(console, 'error', () => { });
        const logs = t.mock.method(console, 'log', () => { });
        const prevCwd = process.cwd();
        const prevExit = process.exitCode;
        process.chdir(join(root, 'proj'));
        try {
            assert.throws(() => doInit(), {
                name: 'UsageError',
                message: /exists but is not a directory/,
            });
            assert.ok(!logs.mock.calls.some(c => /already exists/.test(String(c.arguments[0]))));
            assert.ok(!logs.mock.calls.some(c => /Created/.test(String(c.arguments[0]))));
            assert.strictEqual(lstatSync(join(root, 'proj', '.prompts')).isFile(), true);
        }
        finally {
            process.exitCode = prevExit;
            process.chdir(prevCwd);
            rmSync(root, { recursive: true, force: true });
        }
    });
});
describe('doInit when the .prompts pre-flight lstat fails', () => {
    it('rethrows a non-ENOENT error and leaves the project untouched', (t) => {
        const root = mkdtempSync(join(process.cwd(), '.pa-initlstat-'));
        const dir = join(root, '.prompts');
        const realLstat = fs.lstatSync;
        const lstat = t.mock.method(fs, 'lstatSync', ((p, ...rest) => {
            if (p === dir) {
                const err = new Error(`EIO: i/o error, lstat '${dir}'`);
                err.code = 'EIO';
                throw err;
            }
            return realLstat(p, ...rest);
        }));
        syncBuiltinESMExports();
        const errs = t.mock.method(console, 'error', () => { });
        const logs = t.mock.method(console, 'log', () => { });
        const prevCwd = process.cwd();
        const prevExit = process.exitCode;
        process.chdir(root);
        try {
            assert.throws(() => doInit(), (e) => e.code === 'EIO' && e.message.includes(dir));
            assert.strictEqual(process.exitCode, prevExit);
            assert.strictEqual(errs.mock.callCount(), 0);
            assert.strictEqual(logs.mock.callCount(), 0);
            assert.strictEqual(existsSync(dir), false);
        }
        finally {
            process.exitCode = prevExit;
            process.chdir(prevCwd);
            lstat.mock.restore();
            syncBuiltinESMExports();
            rmSync(root, { recursive: true, force: true });
        }
        // The restored binding must take the ENOENT path and scaffold again.
        const root2 = mkdtempSync(join(process.cwd(), '.pa-initlstat2-'));
        const logs2 = t.mock.method(console, 'log', () => { });
        process.chdir(root2);
        try {
            doInit();
            assert.ok(existsSync(join(root2, '.prompts', 'review.md')));
            assert.ok(logs2.mock.calls.some(c => /Created/.test(String(c.arguments[0]))));
        }
        finally {
            process.chdir(prevCwd);
            rmSync(root2, { recursive: true, force: true });
        }
    });
});
describe('doInit repairing a partially-created .prompts', () => {
    it('writes only the missing example templates and never overwrites existing files', (t) => {
        const root = mkdtempSync(join(process.cwd(), '.pa-initrepair-'));
        const dir = join(root, '.prompts');
        mkdirSync(dir);
        // An init killed after the first template write: review.md exists (with
        // user edits, to prove it survives), explain.md and fix.md are gone.
        writeFileSync(join(dir, 'review.md'), 'my own review {{x}}');
        writeFileSync(join(dir, 'keep.md'), 'keep {{me}}');
        const logs = t.mock.method(console, 'log', () => { });
        const prevCwd = process.cwd();
        process.chdir(root);
        try {
            doInit();
            assert.ok(logs.mock.calls.some(c => /\.prompts\/ already exists — added 2 missing example templates:/.test(String(c.arguments[0]))));
            assert.ok(logs.mock.calls.some(c => /explain\.md — Explain code simply/.test(String(c.arguments[0]))));
            assert.ok(logs.mock.calls.some(c => /Existing templates were left untouched\./.test(String(c.arguments[0]))));
            assert.strictEqual(readFileSync(join(dir, 'review.md'), 'utf-8'), 'my own review {{x}}');
            assert.strictEqual(readFileSync(join(dir, 'keep.md'), 'utf-8'), 'keep {{me}}');
            assert.match(readFileSync(join(dir, 'explain.md'), 'utf-8'), /\{\{file\}\}/);
            assert.match(readFileSync(join(dir, 'fix.md'), 'utf-8'), /\{\{issue\}\}/);
            assert.deepStrictEqual(readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no temp file left behind');
        }
        finally {
            process.chdir(prevCwd);
            rmSync(root, { recursive: true, force: true });
        }
    });
    it('is a no-op when all three example templates already exist', (t) => {
        const root = mkdtempSync(join(process.cwd(), '.pa-initnoopa-'));
        const dir = join(root, '.prompts');
        mkdirSync(dir);
        for (const f of ['review.md', 'explain.md', 'fix.md', 'keep.md']) {
            writeFileSync(join(dir, f), `custom ${f}`);
        }
        const logs = t.mock.method(console, 'log', () => { });
        const prevCwd = process.cwd();
        process.chdir(root);
        try {
            doInit();
            assert.ok(logs.mock.calls.some(c => /\.prompts\/ already exists!/.test(String(c.arguments[0]))));
            assert.ok(!logs.mock.calls.some(c => /missing/.test(String(c.arguments[0]))));
            for (const f of ['review.md', 'explain.md', 'fix.md', 'keep.md']) {
                assert.strictEqual(readFileSync(join(dir, f), 'utf-8'), `custom ${f}`);
            }
        }
        finally {
            process.chdir(prevCwd);
            rmSync(root, { recursive: true, force: true });
        }
    });
    it('a write killed mid-template leaves no truncated file behind and a re-run completes it', (t) => {
        const root = mkdtempSync(join(process.cwd(), '.pa-initkill-'));
        const dir = join(root, '.prompts');
        mkdirSync(dir);
        writeFileSync(join(dir, 'review.md'), 'my own review {{x}}');
        // Simulate an ENOSPC-style death during the explain.md write: half the
        // bytes land, then the write fails. With write-to-temp-then-rename the
        // partial bytes can only reach the temp file, so the target template
        // never appears truncated; a bare write to explain.md would leave a
        // half-written template behind.
        const realWrite = fs.writeFileSync;
        const write = t.mock.method(fs, 'writeFileSync', ((p, data, ...rest) => {
            const path = String(p);
            if (path.includes('explain.md')) {
                realWrite(p, data.slice(0, 5), ...rest);
                throw Object.assign(new Error(`ENOSPC: no space left on device, write '${path}'`), { code: 'ENOSPC' });
            }
            return realWrite(p, data, ...rest);
        }));
        syncBuiltinESMExports();
        const prevCwd = process.cwd();
        process.chdir(root);
        try {
            assert.throws(() => doInit(), (e) => e.code === 'ENOSPC');
            // review.md was written whole and untouched; explain.md and fix.md
            // simply do not exist — no truncated template is left behind.
            assert.strictEqual(readFileSync(join(dir, 'review.md'), 'utf-8'), 'my own review {{x}}');
            assert.strictEqual(existsSync(join(dir, 'explain.md')), false);
            assert.strictEqual(existsSync(join(dir, 'fix.md')), false);
        }
        finally {
            process.chdir(prevCwd);
            write.mock.restore();
            syncBuiltinESMExports();
            rmSync(root, { recursive: true, force: true });
        }
        // Re-running init after the interruption repairs the directory.
        const root2 = mkdtempSync(join(process.cwd(), '.pa-initkill2-'));
        const dir2 = join(root2, '.prompts');
        mkdirSync(dir2);
        writeFileSync(join(dir2, 'review.md'), 'my own review {{x}}');
        const logs2 = t.mock.method(console, 'log', () => { });
        process.chdir(root2);
        try {
            doInit();
            assert.ok(logs2.mock.calls.some(c => /added 2 missing example templates/.test(String(c.arguments[0]))));
            assert.match(readFileSync(join(dir2, 'explain.md'), 'utf-8'), /\{\{file\}\}/);
            assert.match(readFileSync(join(dir2, 'fix.md'), 'utf-8'), /\{\{issue\}\}/);
        }
        finally {
            process.chdir(prevCwd);
            rmSync(root2, { recursive: true, force: true });
        }
    });
});
//# sourceMappingURL=commands.test.js.map