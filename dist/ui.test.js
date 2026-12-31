import test from 'node:test';
import assert from 'node:assert';
import { get } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { execSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { allowedHostsFor, buildContentSecurityPolicy, buildPageHeaders, buildUIHtml, collectEnvVars, PAGE_HEADERS, requestCarriesToken, shouldSkipEnv, startUI, truncateValue, } from './ui.js';
test('shouldSkipEnv filters noisy shell and tooling variables', () => {
    assert.equal(shouldSkipEnv('HOME'), true);
    assert.equal(shouldSkipEnv('npm_config_cache'), true);
    assert.equal(shouldSkipEnv('VSCODE_PID'), true);
    assert.equal(shouldSkipEnv('PROMPTARGS_VISIBLE'), false);
});
test('truncateValue shortens long values and leaves short values unchanged', () => {
    assert.equal(truncateValue('short', 10), 'short');
    assert.equal(truncateValue('abcdefghijklmnopqrstuvwxyz', 8), 'abcdefgh...');
});
test('allowedHostsFor returns host:port forms for non-80 ports; adds bare forms only for port 80', () => {
    const nonDefault = allowedHostsFor(3700);
    assert.equal(nonDefault.size, 3);
    assert.ok(nonDefault.has('localhost:3700'));
    assert.ok(nonDefault.has('127.0.0.1:3700'));
    assert.ok(nonDefault.has('[::1]:3700'));
    assert.ok(!nonDefault.has('localhost'));
    assert.ok(!nonDefault.has('127.0.0.1'));
    assert.ok(!nonDefault.has('[::1]'));
    const defaultPort = allowedHostsFor(80);
    assert.equal(defaultPort.size, 6);
    assert.ok(defaultPort.has('localhost:80'));
    assert.ok(defaultPort.has('127.0.0.1:80'));
    assert.ok(defaultPort.has('[::1]:80'));
    assert.ok(defaultPort.has('localhost'));
    assert.ok(defaultPort.has('127.0.0.1'));
    assert.ok(defaultPort.has('[::1]'));
});
test('collectEnvVars includes terminal env values without skipped keys', () => {
    const savedVisible = process.env['PROMPTARGS_TEST_VISIBLE'];
    const savedHome = process.env['HOME'];
    process.env['PROMPTARGS_TEST_VISIBLE'] = 'visible-value';
    process.env['HOME'] = 'hidden-home';
    try {
        const env = collectEnvVars();
        assert.equal(env.terminal['PROMPTARGS_TEST_VISIBLE'], 'visible-value');
        assert.equal(env.terminal['HOME'], undefined);
    }
    finally {
        if (savedVisible === undefined)
            delete process.env['PROMPTARGS_TEST_VISIBLE'];
        else
            process.env['PROMPTARGS_TEST_VISIBLE'] = savedVisible;
        if (savedHome === undefined)
            delete process.env['HOME'];
        else
            process.env['HOME'] = savedHome;
    }
});
test('collectEnvVars truncates the git diff preview to 60 chars but passes other git values through verbatim', () => {
    // The served page embeds autodetected git values; only `diff` is capped so a
    // large working-tree change does not bloat the HTML. Drive it from a scratch
    // repo with a diff well over the cap.
    const prevCwd = process.cwd();
    const repo = mkdtempSync(join(tmpdir(), 'promptargs-ui-env-'));
    try {
        process.chdir(repo);
        const run = (cmd) => execSync(cmd, { stdio: 'pipe', timeout: 10_000 });
        run('git init -q -b pa-ui-env-branch');
        run('git config user.email pa@test.local');
        run('git config user.name "PA Tester"');
        writeFileSync('tracked.txt', 'before\n');
        run('git add tracked.txt && git commit -q -m add');
        writeFileSync('tracked.txt', `${'x'.repeat(200)}\n`);
        const env = collectEnvVars();
        assert.equal(env.git['branch'], 'pa-ui-env-branch');
        assert.equal(env.git['user'], 'PA Tester');
        assert.match(env.git['diff'] ?? '', /^diff --git a\/tracked\.txt/);
        assert.equal(env.git['diff']?.length, 60 + '...'.length);
        assert.ok(env.git['diff']?.endsWith('...'));
    }
    finally {
        process.chdir(prevCwd);
        rmSync(repo, { recursive: true, force: true });
    }
});
test('collectEnvVars omits credential-looking names and credential-shaped values', () => {
    const keys = ['PROMPTARGS_TEST_SIGNING_KEY', 'PROMPTARGS_TEST_DB_URL', 'PROMPTARGS_TEST_PLAIN'];
    const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
    process.env['PROMPTARGS_TEST_SIGNING_KEY'] = 'sig';
    process.env['PROMPTARGS_TEST_DB_URL'] = 'postgres://app:hunter2@db.internal/app';
    process.env['PROMPTARGS_TEST_PLAIN'] = 'plain';
    try {
        const env = collectEnvVars();
        assert.equal(env.terminal['PROMPTARGS_TEST_SIGNING_KEY'], undefined);
        assert.equal(env.terminal['PROMPTARGS_TEST_DB_URL'], undefined);
        assert.equal(env.terminal['PROMPTARGS_TEST_PLAIN'], 'plain');
    }
    finally {
        for (const k of keys) {
            if (saved[k] === undefined)
                delete process.env[k];
            else
                process.env[k] = saved[k];
        }
    }
});
test('buildUIHtml escapes env JSON so values cannot escape the script tag', () => {
    const html = buildUIHtml('<html><head><script></script></head></html>', {
        git: {},
        terminal: { PROMPTARGS_TEST: '</script><script>alert(1)</script>' },
    });
    assert.match(html, /window\.__PROMPTARGS_ENV__/);
    assert.doesNotMatch(html, /<\/script><script>alert\(1\)<\/script>/);
    assert.match(html, /\\u003c\/script>\\u003cscript>alert\(1\)\\u003c\/script>/);
});
test('buildUIHtml inserts env JSON literally when values contain replacement patterns', () => {
    const rawHtml = '<html><head><title>before</title><script></script><p>after</p></head></html>';
    const envVars = {
        git: { branch: "x$'y" },
        terminal: { PROMPTARGS_TEST: 'a$`b$&c$$d' },
    };
    const html = buildUIHtml(rawHtml, envVars);
    const start = html.indexOf('window.__PROMPTARGS_ENV__ = ') + 'window.__PROMPTARGS_ENV__ = '.length;
    const end = html.indexOf(';</script>', start);
    assert.deepStrictEqual(JSON.parse(html.slice(start, end)), envVars);
    assert.strictEqual((html.match(/<\/script>/g) ?? []).length, 2);
    assert.strictEqual((html.match(/<title>/g) ?? []).length, 1);
    assert.strictEqual((html.match(/<p>after<\/p>/g) ?? []).length, 1);
});
test('buildUIHtml injects env data before the module script in the real ui.html', () => {
    const realHtml = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'ui.html'), 'utf-8');
    const html = buildUIHtml(realHtml, { git: { branch: 'main' }, terminal: {} });
    const envIdx = html.indexOf('window.__PROMPTARGS_ENV__ =');
    const moduleIdx = html.indexOf('<script type="module">');
    assert.notEqual(envIdx, -1);
    assert.ok(moduleIdx > envIdx);
});
test('startUI binds a server that rejects non-local Host headers', async () => {
    const { server, port, page } = await launch();
    try {
        const allowed = await request(port, `127.0.0.1:${port}`, page);
        assert.equal(allowed.statusCode, 200);
        assert.match(allowed.body, /window\.__PROMPTARGS_ENV__/);
        // A valid token does not rescue a request with a foreign Host.
        const forbidden = await request(port, 'evil.example', page);
        assert.equal(forbidden.statusCode, 403);
        assert.equal(forbidden.body, 'Forbidden');
    }
    finally {
        await closeServer(server);
    }
});
test('startUI serves the env-bearing page only to a client presenting the per-run token', async () => {
    // Loopback is shared by every account on the host; the Host check alone
    // would let another local user read the embedded environment.
    const lines = [];
    const origError = console.error;
    console.error = (...args) => { lines.push(args.join(' ')); };
    const { server, port, token, page } = await launch();
    const host = `localhost:${port}`;
    try {
        assert.match(token, /^[0-9a-f]{32}$/);
        for (const path of ['/', '/?t=', `/?t=${token.slice(0, -1)}`, `/?t=${token}0`, `/?x=${token}`, '/index.html']) {
            const denied = await request(port, host, path);
            assert.equal(denied.statusCode, 403, path);
            assert.equal(denied.body, 'Forbidden', path);
            assert.doesNotMatch(denied.body, /__PROMPTARGS_ENV__/);
        }
        const allowed = await request(port, host, page);
        assert.equal(allowed.statusCode, 200);
        assert.match(allowed.body, /window\.__PROMPTARGS_ENV__/);
        // Public module code the page imports needs no token.
        assert.equal((await request(port, host, '/parser.js')).statusCode, 200);
        assert.equal(lines.length, 1);
        assert.match(lines[0], /rejected request without the access token/);
        assert.doesNotMatch(lines[0], new RegExp(token));
        await closeServer(server);
        assert.equal(lines.length, 2);
        assert.match(lines[1], /rejected 6 requests without the access token/);
    }
    finally {
        console.error = origError;
        if (server.listening)
            await closeServer(server);
    }
});
test('startUI serves the env-bearing page with no-store, no-referrer and nosniff headers', async () => {
    // The page embeds environment data behind a tokened URL: without these the
    // browser may keep a copy in its disk cache after the server has exited,
    // and would send the tokened URL as the Referer on the page's outbound links.
    const { server, port, page } = await launch();
    try {
        const allowed = await request(port, `localhost:${port}`, page);
        assert.equal(allowed.statusCode, 200);
        assert.equal(allowed.headers['cache-control'], 'no-store');
        assert.equal(allowed.headers['referrer-policy'], 'no-referrer');
        assert.equal(allowed.headers['x-content-type-options'], 'nosniff');
        assert.equal(allowed.contentType, 'text/html; charset=utf-8');
        for (const [name, value] of Object.entries(PAGE_HEADERS)) {
            assert.equal(allowed.headers[name.toLowerCase()], value, name);
        }
    }
    finally {
        await closeServer(server);
    }
});
test('requestCarriesToken compares the t query parameter exactly', () => {
    const token = 'ab'.repeat(16);
    assert.equal(requestCarriesToken(`/?t=${token}`, token), true);
    assert.equal(requestCarriesToken(`/anything?x=1&t=${token}`, token), true);
    assert.equal(requestCarriesToken(`/?t=${token.toUpperCase()}`, token), false);
    assert.equal(requestCarriesToken(`/?t=${token.slice(1)}`, token), false);
    assert.equal(requestCarriesToken('/?t=', token), false);
    assert.equal(requestCarriesToken('/', token), false);
    assert.equal(requestCarriesToken(undefined, token), false);
    assert.equal(requestCarriesToken('http://[::1', token), false);
});
test('startUI logs a rejected Host once on stderr without echoing it, and totals on close', async () => {
    const lines = [];
    const origError = console.error;
    console.error = (...args) => { lines.push(args.join(' ')); };
    const server = startUI(0, { openBrowser: false });
    try {
        await onceListening(server);
        const { port } = server.address();
        for (let i = 0; i < 3; i++) {
            assert.equal((await request(port, 'evil.example')).statusCode, 403);
        }
        assert.equal(lines.length, 1);
        assert.match(lines[0], /rejected request with unexpected Host header/);
        assert.doesNotMatch(lines[0], /evil\.example/);
        await closeServer(server);
        assert.equal(lines.length, 2);
        assert.match(lines[1], /rejected 3 requests/);
    }
    finally {
        console.error = origError;
        if (server.listening)
            await closeServer(server);
    }
});
test('startUI emits ui_request only for requests that pass the Host and token checks', async () => {
    const lines = [];
    const origError = console.error;
    const origLog = process.env.PROMPTARGS_LOG;
    console.error = (...args) => { lines.push(args.join(' ')); };
    process.env.PROMPTARGS_LOG = 'json';
    const { server, port, token, page } = await launch();
    try {
        assert.equal((await request(port, `127.0.0.1:${port}`, page)).statusCode, 200);
        assert.equal((await request(port, 'evil.example')).statusCode, 403);
        assert.equal((await request(port, `127.0.0.1:${port}`)).statusCode, 403);
        // The public static modules need no token, so they emit no line either.
        assert.equal((await request(port, `127.0.0.1:${port}`, '/parser.js')).statusCode, 200);
        await closeServer(server);
        const events = lines.map(l => JSON.parse(l));
        const requests = events.filter(e => e.event === 'ui_request');
        assert.deepStrictEqual(requests.map(e => e.status), [200]);
        for (const e of requests) {
            assert.deepStrictEqual(Object.keys(e), ['event', 'status', 'duration_ms']);
            assert.ok(e.duration_ms >= 0);
        }
        assert.ok(events.some(e => e.event === 'ui_host_rejected' && e.status === 403));
        assert.ok(events.some(e => e.event === 'ui_token_rejected' && e.status === 403));
        // Never echo the attacker-controlled Host header, even in JSON mode.
        assert.ok(!lines.some(l => l.includes('evil.example')));
        assert.ok(!lines.some(l => l.includes(token)));
    }
    finally {
        console.error = origError;
        if (origLog === undefined)
            delete process.env.PROMPTARGS_LOG;
        else
            process.env.PROMPTARGS_LOG = origLog;
        if (server.listening)
            await closeServer(server);
    }
});
test('startUI serves the parser/flags/iterate/mustache modules the browser imports', async () => {
    const { server, port, token } = await launch();
    try {
        const parser = await request(port, `127.0.0.1:${port}`, '/parser.js');
        assert.equal(parser.statusCode, 200);
        assert.match(parser.contentType ?? '', /text\/javascript/);
        assert.match(parser.body, /export function parseVars/);
        assert.match(parser.body, /export const VAR_PATTERN/);
        const flags = await request(port, `127.0.0.1:${port}`, '/flags.js');
        assert.equal(flags.statusCode, 200);
        assert.match(flags.contentType ?? '', /text\/javascript/);
        assert.match(flags.body, /export function assertNoReservedVars/);
        const iterate = await request(port, `127.0.0.1:${port}`, '/iterate.js');
        assert.equal(iterate.statusCode, 200);
        assert.match(iterate.body, /export function cartesian/);
        assert.match(iterate.body, /export function zip/);
        const mustache = await request(port, `127.0.0.1:${port}`, '/mustache.mjs');
        assert.equal(mustache.statusCode, 200);
        assert.match(mustache.body, /export default mustache/);
        const missing = await request(port, `127.0.0.1:${port}`, '/does-not-exist.js');
        assert.equal(missing.statusCode, 403);
        const missingWithToken = await request(port, `127.0.0.1:${port}`, `/does-not-exist.js?t=${token}`);
        assert.equal(missingWithToken.statusCode, 200);
        assert.match(missingWithToken.body, /window\.__PROMPTARGS_ENV__/);
    }
    finally {
        await closeServer(server);
    }
});
test('startUI with port 0 accepts every loopback Host carrying the actual bound port', async () => {
    const { server, port, page } = await launch();
    try {
        assert.notEqual(port, 0);
        for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]) {
            assert.equal((await request(port, host, page)).statusCode, 200, host);
        }
        assert.equal((await request(port, 'localhost:0', page)).statusCode, 403);
    }
    finally {
        await closeServer(server);
    }
});
// Copies the compiled ui.js plus every local module it transitively imports
// (and ui.html) into `dir`, deriving the file list from the compiled files'
// own import statements instead of maintaining it by hand: a hand-written
// list drifted from ui.ts's import graph twice and reddened unrelated PRs
// with ERR_MODULE_NOT_FOUND (#586). Names in `omit` are deliberately left
// out — their absence is what the caller exercises. The package.json marker
// keeps Node treating the scratch directory as ESM.
function copyCompiledUI(dir, omit = []) {
    const excluded = new Set(omit);
    const compiledDir = dirname(fileURLToPath(import.meta.url));
    const copied = new Set();
    const queue = ['ui.js'];
    while (queue.length > 0) {
        const name = queue.pop();
        if (name === undefined || copied.has(name) || excluded.has(name))
            continue;
        copied.add(name);
        const text = readFileSync(join(compiledDir, name), 'utf-8');
        copyFileSync(join(compiledDir, name), join(dir, name));
        for (const m of text.matchAll(/from\s+['"]\.\/([^'"]+)['"]/g))
            queue.push(m[1]);
    }
    if (!excluded.has('ui.html')) {
        copyFileSync(join(compiledDir, 'ui.html'), join(dir, 'ui.html'));
    }
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
}
test('startUI answers 404 for a static route whose backing file is missing', () => {
    // Copy the compiled ui.js (plus its local deps) into a directory
    // without parser.js/iterate.js/mustache.mjs, so requesting a known static
    // route hits the readFileSync catch branch.
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-ui-static-'));
    try {
        copyCompiledUI(dir, ['parser.js', 'iterate.js', 'mustache.mjs']);
        const script = `
      import { get } from 'node:http';
      import(${JSON.stringify(pathToFileURL(join(dir, 'ui.js')).href)})
        .then(m => {
          const server = m.startUI(0, { openBrowser: false });
          server.once('listening', () => {
            const { port } = server.address();
            get({
              hostname: '127.0.0.1', port, path: '/parser.js',
              headers: { Host: '127.0.0.1:' + port },
            }, res => {
              process.stdout.write('STATUS:' + res.statusCode);
              server.close(() => process.exit(0));
            });
          });
        });
    `;
        const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
            encoding: 'utf-8',
            timeout: 15000,
        });
        assert.match(res.stdout, /STATUS:404/, res.stderr);
        assert.match(res.stderr, /failed to load static asset \/parser\.js \(ENOENT\)/);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
function onceListening(server) {
    if (server.listening)
        return Promise.resolve();
    return new Promise(resolve => server.once('listening', resolve));
}
// Starts the UI on an ephemeral port and recovers the per-run access token
// from the URL it prints, the same way a user would.
const UI_HTML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'ui.html'), 'utf-8');
function sha256Source(source) {
    return `'sha256-${createHash('sha256').update(source, 'utf8').digest('base64')}'`;
}
test('buildContentSecurityPolicy hashes every inline script of the served page and closes all network sources', () => {
    const html = buildUIHtml(UI_HTML, { git: { branch: 'main' }, terminal: { EDITOR: 'vi' } });
    const csp = buildContentSecurityPolicy(html);
    const directives = new Map(csp.split('; ').map(d => {
        const [name, ...rest] = d.split(' ');
        return [name, rest.join(' ')];
    }));
    // Nothing but the page's own modules and the hashed inline blocks may run,
    // and nothing may be fetched, framed or posted anywhere.
    assert.equal(directives.get('default-src'), "'none'");
    assert.equal(directives.get('base-uri'), "'none'");
    assert.equal(directives.get('form-action'), "'none'");
    assert.equal(directives.get('frame-ancestors'), "'none'");
    assert.equal(directives.get('img-src'), 'data:');
    assert.equal(directives.get('connect-src'), undefined, 'connect-src inherits none from default-src');
    assert.doesNotMatch(csp, /'unsafe-eval'|'strict-dynamic'|https?:/);
    const scriptSrc = directives.get('script-src') ?? '';
    assert.ok(!scriptSrc.includes("'unsafe-inline'"), scriptSrc);
    assert.ok(scriptSrc.startsWith("'self' "), scriptSrc);
    const inline = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    // env block + importmap + module
    assert.equal(inline.length, 3, 'inline script count');
    for (const source of inline) {
        assert.ok(scriptSrc.includes(sha256Source(source)), `missing hash for inline block starting ${JSON.stringify(source.slice(0, 40))}`);
    }
    assert.equal(scriptSrc.split(' ').length, 1 + inline.length, 'no extra script sources');
});
test('buildContentSecurityPolicy matches browser-normalized script text for CRLF and CR line endings', () => {
    const source = '\n  const greeting = "café";\n  console.log(greeting);\n';
    const expectedHash = sha256Source(source);
    for (const eol of ['\n', '\r\n', '\r']) {
        const csp = buildContentSecurityPolicy(`<script>${source.replace(/\n/g, eol)}</script>`);
        assert.ok(csp.includes(expectedHash), JSON.stringify(eol));
        assert.equal(csp.match(/'sha256-/g)?.length, 1);
    }
    const mixed = '<script>\r\n  const greeting = "café";\r  console.log(greeting);\n</script>';
    assert.ok(buildContentSecurityPolicy(mixed).includes(expectedHash));
});
test('buildPageHeaders pins the same inline scripts in LF and CRLF UI checkouts', () => {
    const lf = UI_HTML.replace(/\r\n?/g, '\n');
    const env = { git: { branch: 'main' }, terminal: { EDITOR: 'vi' } };
    const lfHtml = buildUIHtml(lf, env);
    const crlfHtml = buildUIHtml(lf.replace(/\n/g, '\r\n'), env);
    assert.notEqual(lfHtml, crlfHtml);
    assert.deepStrictEqual(buildPageHeaders(crlfHtml), buildPageHeaders(lfHtml));
});
test('buildContentSecurityPolicy skips empty inline scripts and stays well-formed without any', () => {
    const withEmpty = buildContentSecurityPolicy('<script></script><script>1</script>');
    assert.equal(withEmpty.match(/'sha256-/g)?.length, 1);
    assert.ok(withEmpty.includes(sha256Source('1')));
    const none = buildContentSecurityPolicy('<p>no scripts</p>');
    assert.ok(none.includes("; script-src 'self'; "), none);
});
test('buildContentSecurityPolicy changes with the embedded environment', () => {
    const a = buildContentSecurityPolicy(buildUIHtml(UI_HTML, { git: {}, terminal: { EDITOR: 'vi' } }));
    const b = buildContentSecurityPolicy(buildUIHtml(UI_HTML, { git: {}, terminal: { EDITOR: 'nano' } }));
    assert.notEqual(a, b);
});
test('buildPageHeaders keeps the baseline headers and adds the policy', () => {
    const html = buildUIHtml(UI_HTML, { git: {}, terminal: {} });
    const headers = buildPageHeaders(html);
    for (const [name, value] of Object.entries(PAGE_HEADERS)) {
        assert.equal(headers[name], value, name);
    }
    assert.equal(headers['Content-Security-Policy'], buildContentSecurityPolicy(html));
});
test('startUI serves the page with a Content-Security-Policy whose hashes match the served HTML', async () => {
    const { server, port, page } = await launch();
    try {
        const allowed = await request(port, `localhost:${port}`, page);
        assert.equal(allowed.statusCode, 200);
        const csp = allowed.headers['content-security-policy'];
        assert.ok(typeof csp === 'string' && csp.length > 0, 'Content-Security-Policy header missing');
        assert.equal(csp, buildContentSecurityPolicy(allowed.body));
        // The module routes carry no environment data and are plain JS; only the page is policed.
        const parser = await request(port, `localhost:${port}`, '/parser.js');
        assert.equal(parser.statusCode, 200);
        assert.equal(parser.headers['content-security-policy'], undefined);
    }
    finally {
        await closeServer(server);
    }
});
async function launch() {
    const origLog = console.log;
    let out = '';
    console.log = (...args) => { out += args.join(' ') + '\n'; };
    const server = startUI(0, { openBrowser: false });
    try {
        await onceListening(server);
    }
    finally {
        console.log = origLog;
    }
    const { port } = server.address();
    const token = out.match(new RegExp(`running at http://localhost:${port}/\\?t=([0-9a-f]+)`))?.[1];
    assert.ok(token, `no access token in startup output: ${out}`);
    return { server, port, token, page: `/?t=${token}` };
}
function closeServer(server) {
    return new Promise((resolve, reject) => {
        server.close(err => err ? reject(err) : resolve());
    });
}
function request(port, host, path = '/') {
    return new Promise((resolve, reject) => {
        const req = get({
            hostname: '127.0.0.1',
            port,
            path,
            headers: { Host: host },
        }, res => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => resolve({
                statusCode: res.statusCode ?? 0,
                body,
                contentType: res.headers['content-type'],
                headers: res.headers,
            }));
        });
        req.on('error', reject);
    });
}
// startUI exits the process on fatal errors, so those branches are
// exercised in a child node process rather than in-process.
const __dirname = dirname(fileURLToPath(import.meta.url));
function runStartUI(uiModulePath, port, env = process.env) {
    const script = `
    import(${JSON.stringify(pathToFileURL(uiModulePath).href)})
      .then(m => m.startUI(${port}, { openBrowser: false }));
  `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf-8',
        timeout: 15000,
        env,
    });
    return { status: res.status, stderr: res.stderr };
}
test('startUI exits 1 with a port hint when the port is in use', async () => {
    const blocker = createNetServer();
    await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
    const { port } = blocker.address();
    try {
        const res = runStartUI(join(__dirname, 'ui.js'), port);
        assert.strictEqual(res.status, 1);
        assert.match(res.stderr, new RegExp(`Port ${port} is in use`));
        assert.match(res.stderr, new RegExp(`--port=${port + 1}`));
    }
    finally {
        await new Promise(resolve => blocker.close(resolve));
    }
});
test('startUI exits 1 with a reinstall hint when ui.html is missing', () => {
    // Copy the compiled module (plus its local deps) somewhere without
    // ui.html so the readFileSync catch branch runs.
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-ui-test-'));
    try {
        copyCompiledUI(dir, ['ui.html']);
        const res = runStartUI(join(dir, 'ui.js'), 0);
        assert.strictEqual(res.status, 1);
        assert.match(res.stderr, /UI file not found\. Reinstall @hivecommons\/promptargs\./);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
for (const signal of ['SIGINT', 'SIGTERM']) {
    test(`${signal} reports the rejection total and still ends the process by signal`, { skip: process.platform === 'win32' && 'POSIX signal semantics' }, () => {
        const script = `
      import(${JSON.stringify(pathToFileURL(join(__dirname, 'ui.js')).href)})
        .then(m => {
          const server = m.startUI(0, { openBrowser: false });
          server.once('listening', async () => {
            const url = 'http://127.0.0.1:' + server.address().port + '/';
            await (await fetch(url)).text();
            await (await fetch(url)).text();
            process.kill(process.pid, ${JSON.stringify(signal)});
          });
        });
    `;
        const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
            encoding: 'utf-8',
            timeout: 15000,
            env: { ...process.env, PROMPTARGS_LOG: 'json' },
        });
        assert.strictEqual(res.signal, signal, res.stderr);
        assert.match(res.stderr, /\{"event":"ui_token_rejected_total","count":2\}/);
    });
}
test('a signal is left to the caller that listens for it, and close reports the total once', { skip: process.platform === 'win32' && 'POSIX signal semantics' }, () => {
    const script = `
    import(${JSON.stringify(pathToFileURL(join(__dirname, 'ui.js')).href)})
      .then(m => {
        let handled = 0;
        process.on('SIGINT', () => { handled++; });
        const server = m.startUI(0, { openBrowser: false });
        server.once('listening', async () => {
          const url = 'http://127.0.0.1:' + server.address().port + '/';
          await (await fetch(url)).text();
          await (await fetch(url)).text();
          process.kill(process.pid, 'SIGINT');
          setTimeout(() => {
            console.error('handled=' + handled);
            server.closeAllConnections();
            server.close(() => console.error('listeners=' + process.listenerCount('SIGINT') + ',' + process.listenerCount('SIGTERM')));
          }, 200);
        });
      });
  `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf-8',
        timeout: 15000,
        env: { ...process.env, PROMPTARGS_LOG: 'json' },
    });
    assert.strictEqual(res.status, 0, res.stderr);
    const lines = res.stderr.trim().split('\n');
    const total = '{"event":"ui_token_rejected_total","count":2}';
    assert.strictEqual(lines.filter(l => l === total).length, 1, res.stderr);
    assert.ok(lines.indexOf('handled=1') >= 0 && lines.indexOf('handled=1') < lines.indexOf(total), res.stderr);
    assert.ok(lines.includes('listeners=1,0'), res.stderr);
});
test('startUI schedules a browser open by default', () => {
    // openBrowser defaults to true; run in a child with an empty PATH so the
    // platform open command is a harmless shell failure, never a real browser.
    // openDelayMs: 0 skips the production pre-open delay so the child settles
    // on the opener failure itself instead of the 500 ms wait (#588).
    const script = `
    import(${JSON.stringify(pathToFileURL(join(__dirname, 'ui.js')).href)})
      .then(m => {
        const server = m.startUI(0, { openDelayMs: 0, onBrowserOpenSettled: () => server.close(() => process.exit(0)) });
      });
  `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf-8',
        timeout: 15000,
        env: { ...process.env, PATH: '' },
    });
    assert.strictEqual(res.status, 0);
    assert.match(res.stdout, /promptargs builder running at http:\/\/localhost:\d+/);
});
test('the pre-open delay honours openDelayMs and keeps its 500 ms default', () => {
    // The delay exists so the terminal prints the URL before the browser takes
    // focus; the browser-open tests opt out of it with openDelayMs: 0 (#588).
    // Patch setTimeout in each child to record every delay it schedules, so
    // both halves are pinned without wall-clock timing: the injected 0 reaches
    // the open timer, and omitting the option still schedules the 500 ms
    // default. The default child exits once listening, before its timer fires,
    // so it does not pay the delay it asserts.
    const patched = `
    const delays = [];
    const realSetTimeout = setTimeout;
    globalThis.setTimeout = (fn, ms, ...rest) => {
      delays.push(ms);
      return realSetTimeout(fn, ms, ...rest);
    };
  `;
    const run = (body) => spawnSync(process.execPath, ['--input-type=module', '-e', `
    ${patched}
    import(${JSON.stringify(pathToFileURL(join(__dirname, 'ui.js')).href)})
      .then(m => {
        ${body}
      });
  `], {
        encoding: 'utf-8',
        timeout: 15000,
        env: { ...process.env, PATH: '' },
    });
    const recordedDelays = (res, label) => {
        assert.strictEqual(res.status, 0, `${label}: ${res.stderr}`);
        const raw = res.stdout.match(/delays=(\[[^\n]*\])/)?.[1];
        assert.ok(raw, `${label}: no delays recorded in stdout: ${res.stdout}`);
        return JSON.parse(raw);
    };
    const injected = run(`
    const server = m.startUI(0, { openDelayMs: 0, onBrowserOpenSettled: () => {
      console.log('delays=' + JSON.stringify(delays));
      server.close(() => process.exit(0));
    } });
  `);
    const injectedDelays = recordedDelays(injected, 'openDelayMs: 0');
    assert.ok(injectedDelays.includes(0), `openDelayMs: 0 should schedule a 0 ms open timer: ${JSON.stringify(injectedDelays)}`);
    assert.ok(!injectedDelays.includes(500), `openDelayMs: 0 should not keep the 500 ms default: ${JSON.stringify(injectedDelays)}`);
    const defaulted = run(`
    const server = m.startUI(0, {});
    server.once('listening', () => {
      console.log('delays=' + JSON.stringify(delays));
      server.close(() => process.exit(0));
    });
  `);
    const defaultDelays = recordedDelays(defaulted, 'default');
    assert.ok(defaultDelays.includes(500), `omitting openDelayMs should keep the 500 ms default: ${JSON.stringify(defaultDelays)}`);
});
test('browser open picks the right command for each platform', { skip: process.platform === 'win32' && 'shell-script shims do not run on Windows' }, () => {
    // The darwin/win32 arms of the open-command ternary never run on Linux CI;
    // force each platform value in a child and put recording shims for every
    // candidate opener first on PATH so the test can assert which one ran and
    // with what URL, rather than only that startUI survived a missing opener.
    const expected = { darwin: 'open', win32: 'start', linux: 'xdg-open' };
    const shimDir = mkdtempSync(join(tmpdir(), 'promptargs-open-shim-'));
    const logFile = join(shimDir, 'invocations.log');
    try {
        for (const cmd of Object.values(expected)) {
            const shim = join(shimDir, cmd);
            writeFileSync(shim, `#!/bin/sh\nprintf '%s %s\\n' ${JSON.stringify(cmd)} "$1" >> ${JSON.stringify(logFile)}\n`);
            chmodSync(shim, 0o755);
        }
        // With platform forced to win32, exec() runs `cmd.exe /d /s /c "<command>"`
        // instead of /bin/sh -c, so the `start` shim is never reached directly; a
        // cmd.exe shim logs the quoted command it was handed instead.
        const cmdExe = join(shimDir, 'cmd.exe');
        writeFileSync(cmdExe, `#!/bin/sh\nc=$4; c=\${c#\\"}; c=\${c%\\"}; printf '%s\\n' "$c" >> ${JSON.stringify(logFile)}\n`);
        chmodSync(cmdExe, 0o755);
        for (const [platform, cmd] of Object.entries(expected)) {
            writeFileSync(logFile, '');
            const script = `
        Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });
        import(${JSON.stringify(pathToFileURL(join(__dirname, 'ui.js')).href)})
          .then(m => {
            const server = m.startUI(0, { openDelayMs: 0, onBrowserOpenSettled: () => server.close(() => process.exit(0)) });
          });
      `;
            const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
                encoding: 'utf-8',
                timeout: 15000,
                env: { ...process.env, PATH: shimDir },
            });
            assert.strictEqual(res.status, 0, `platform ${platform}: ${res.stderr}`);
            const [, port, token] = res.stdout.match(/promptargs builder running at http:\/\/localhost:(\d+)\/\?t=([0-9a-f]{32})/) ?? [];
            assert.ok(port && token, `platform ${platform}: no bound port and token in stdout: ${res.stdout}`);
            const url = `http://localhost:${port}/?t=${token}`;
            // collectEnvVars' git/gh probes go through the same shell; keep only opener calls.
            const openers = new Set(Object.values(expected));
            const invocations = readFileSync(logFile, 'utf-8').trim().split('\n')
                .filter(line => openers.has(line.split(' ')[0]));
            // POSIX shims see the URL as one unquoted argv word; the cmd.exe shim
            // records the whole `start "" "<url>"` command line it was handed.
            const expectedInvocation = platform === 'win32' ? `start "" "${url}"` : `${cmd} ${url}`;
            assert.deepStrictEqual(invocations, [expectedInvocation], `platform ${platform} should open the browser with ${cmd} exactly once`);
        }
    }
    finally {
        rmSync(shimDir, { recursive: true, force: true });
    }
});
test('missing opener logs a hint', { skip: process.platform === 'win32' && 'POSIX shell lookup semantics' }, () => {
    const script = `
    import(${JSON.stringify(pathToFileURL(join(__dirname, 'ui.js')).href)})
      .then(m => {
        const server = m.startUI(0, { openDelayMs: 0, onBrowserOpenSettled: () => server.close(() => process.exit(0)) });
      });
  `;
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf-8',
        timeout: 15000,
        env: { ...process.env, PATH: '/nonexistent' },
    });
    assert.strictEqual(res.status, 0, res.stderr);
    const port = res.stdout.match(/promptargs builder running at http:\/\/localhost:(\d+)/)?.[1];
    assert.ok(port, `no bound port in stdout: ${res.stdout}`);
    assert.match(res.stderr, new RegExp(`promptargs: could not open a browser \\(.+\\); open http://localhost:${port}/\\?t=[0-9a-f]{32} manually`));
    const json = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
        encoding: 'utf-8',
        timeout: 15000,
        env: { ...process.env, PATH: '/nonexistent', PROMPTARGS_LOG: 'json' },
    });
    assert.strictEqual(json.status, 0, json.stderr);
    assert.ok(json.stderr.split('\n').includes('{"event":"ui_browser_open_failed","error_class":"not_found"}'), json.stderr);
});
test('an opener that runs but fails is not classified as missing', { skip: process.platform === 'win32' && 'shell-script shims do not run on Windows' }, () => {
    const shimDir = mkdtempSync(join(tmpdir(), 'promptargs-open-fail-'));
    try {
        for (const cmd of ['open', 'xdg-open']) {
            const shim = join(shimDir, cmd);
            writeFileSync(shim, '#!/bin/sh\nexit 3\n');
            chmodSync(shim, 0o755);
        }
        const script = `
      import(${JSON.stringify(pathToFileURL(join(__dirname, 'ui.js')).href)})
        .then(m => {
          const server = m.startUI(0, { openDelayMs: 0, onBrowserOpenSettled: () => server.close(() => process.exit(0)) });
        });
    `;
        const res = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
            encoding: 'utf-8',
            timeout: 15000,
            env: { ...process.env, PATH: shimDir, PROMPTARGS_LOG: 'json' },
        });
        assert.strictEqual(res.status, 0, res.stderr);
        assert.ok(res.stderr.split('\n').includes('{"event":"ui_browser_open_failed","error_class":"unknown"}'), res.stderr);
    }
    finally {
        rmSync(shimDir, { recursive: true, force: true });
    }
});
test('startUI reports EACCES cleanly instead of crashing', async (t) => {
    // Only run where binding port 1 really fails with EACCES; containers with
    // ip_unprivileged_port_start=0 (or root) can bind it and would hang instead.
    const probeErr = await new Promise(resolve => {
        const probe = createNetServer();
        probe.once('error', err => resolve(err));
        probe.listen(1, '127.0.0.1', () => probe.close(() => resolve(null)));
    });
    if (probeErr?.code !== 'EACCES') {
        t.skip('binding port 1 did not fail with EACCES');
        return;
    }
    const res = runStartUI(join(__dirname, 'ui.js'), 1);
    assert.strictEqual(res.status, 1);
    assert.match(res.stderr, /needs elevated privileges \(EACCES\)/);
    assert.doesNotMatch(res.stderr, /is in use/);
    assert.doesNotMatch(res.stderr, /at Server\./);
    const json = runStartUI(join(__dirname, 'ui.js'), 1, { ...process.env, PROMPTARGS_LOG: 'json' });
    assert.strictEqual(json.status, 1);
    assert.ok(json.stderr.split('\n').includes('{"event":"ui_start_error","error_class":"io"}'), json.stderr);
});
test('startUI rethrows post-listen server errors that are neither EADDRINUSE nor EACCES', async () => {
    const { server } = await launch();
    const lines = [];
    const origError = console.error;
    console.error = (...args) => { lines.push(args.join(' ')); };
    try {
        const err = Object.assign(new Error('synthetic runtime failure'), { code: 'EPROTO' });
        // The handler runs synchronously inside emit, so a rethrow surfaces here;
        // a swallowed error would make emit return true instead.
        assert.throws(() => server.emit('error', err), (thrown) => thrown === err);
        assert.deepEqual(lines, [], 'post-listen errors are not reported as ui_start_error');
    }
    finally {
        console.error = origError;
        await closeServer(server);
    }
});
test('startUI emits ui_start_error for other pre-listen failures, then rethrows', async () => {
    // The listen callback cannot have run within the same synchronous block,
    // so emitting right after startUI returns is deterministically pre-listen.
    const cases = [
        { err: Object.assign(new Error('sandbox forbids listening'), { code: 'EPERM' }), expected: '{"event":"ui_start_error","error_class":"io"}' },
        { err: new Error('not an errno failure'), expected: '{"event":"ui_start_error","error_class":"unknown"}' },
    ];
    const origError = console.error;
    const origLog = console.log;
    const savedLog = process.env.PROMPTARGS_LOG;
    console.log = () => { };
    try {
        for (const { err, expected } of cases) {
            const lines = [];
            console.error = (...args) => { lines.push(args.join(' ')); };
            process.env.PROMPTARGS_LOG = 'json';
            const server = startUI(0, { openBrowser: false });
            // The handler runs synchronously inside emit, so a rethrow surfaces here;
            // a swallowed error would make emit return true instead.
            assert.throws(() => server.emit('error', err), (thrown) => thrown === err);
            assert.ok(lines.includes(expected), `expected ${expected} in ${JSON.stringify(lines)}`);
            // Without json logging the event is silent: the rethrown stack trace is
            // the whole default output, unchanged.
            delete process.env.PROMPTARGS_LOG;
            const quiet = [];
            console.error = (...args) => { quiet.push(args.join(' ')); };
            const quietServer = startUI(0, { openBrowser: false });
            assert.throws(() => quietServer.emit('error', err), (thrown) => thrown === err);
            assert.deepEqual(quiet, [], 'pre-listen failures print nothing without PROMPTARGS_LOG=json');
            // The synthetic error left the real listen pending, so close() may call
            // back with ERR_SERVER_NOT_RUNNING; either way the server is down.
            await new Promise(resolve => quietServer.close(() => resolve()));
            await new Promise(resolve => server.close(() => resolve()));
        }
    }
    finally {
        if (savedLog === undefined)
            delete process.env.PROMPTARGS_LOG;
        else
            process.env.PROMPTARGS_LOG = savedLog;
        console.error = origError;
        console.log = origLog;
    }
});
test('portInUseHint suggests --port=0 when port + 1 is out of range', async () => {
    const { portInUseHint } = await import('./ui.js');
    assert.strictEqual(portInUseHint(3700), '--port=3701');
    assert.strictEqual(portInUseHint(65534), '--port=65535');
    assert.strictEqual(portInUseHint(65535), '--port=0');
});
//# sourceMappingURL=ui.test.js.map