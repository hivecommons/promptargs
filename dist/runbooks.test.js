import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { jsonLogEnabled } from './log.js';
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const CLI = join(__dirname, 'cli.js');
const RUNBOOKS = join(ROOT, 'runbooks');
const INCIDENT = join(RUNBOOKS, 'incident-response.md');
const ROLLBACK = join(RUNBOOKS, 'release-rollback.md');
const WORKFLOWS = join(ROOT, '.github', 'workflows');
// runbooks/ is what a maintainer follows at 02:00 with a broken release in
// the wild, and CONTRIBUTING.md points there. Nothing compiles or runs the
// runbooks, so every fact they restate about the code — the diagnostics
// env var, its field set and error classes, the workflow a rollback
// dispatches and the inputs it takes — can drift silently. Pin each one to
// its source of truth so the runbook fails CI the moment it starts lying.
const incident = readFileSync(INCIDENT, 'utf-8');
const rollback = readFileSync(ROLLBACK, 'utf-8');
const readme = readFileSync(join(ROOT, 'README.md'), 'utf-8');
const logSource = readFileSync(join(ROOT, 'src', 'log.ts'), 'utf-8');
// The ErrorClass union and diag's field whitelist are TypeScript-only facts
// (erased at runtime), so read them from the source the way a reader would.
function errorClassesFromSource() {
    const m = /export type ErrorClass = ([^;]+);/.exec(logSource);
    assert.ok(m, 'src/log.ts lost its ErrorClass union');
    return new Set([...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]));
}
function diagFieldsFromSource() {
    const m = /for \(const key of \[([^\]]+)\] as const\)/.exec(logSource);
    assert.ok(m, 'src/log.ts lost the diag() field whitelist loop');
    return new Set(['event', ...[...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1])]);
}
// Backticked identifiers inside the parenthesised list that follows a
// backticked `error_class` mention, e.g. "`error_class` (`usage`, `io`)".
function documentedErrorClasses(markdown, where) {
    const m = /`error_class`\s*\((`[a-z_]+`(?:,\s*`[a-z_]+`)*)\)/.exec(markdown);
    assert.ok(m, `${where} no longer enumerates the error_class values`);
    return new Set([...m[1].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]));
}
function bashFences(markdown) {
    const fences = [];
    const re = /```bash\n([\s\S]*?)```/g;
    let m;
    while ((m = re.exec(markdown)) !== null)
        fences.push(m[1]);
    return fences;
}
function workflowDispatchInputs(file) {
    const yml = readFileSync(join(WORKFLOWS, file), 'utf-8');
    const block = /workflow_dispatch:\n\s+inputs:\n([\s\S]*?)\n\S/.exec(yml);
    assert.ok(block, `${file} has no workflow_dispatch inputs`);
    const inputs = new Map();
    let current;
    for (const line of block[1].split('\n')) {
        const name = /^ {6}([A-Za-z_-]+):\s*$/.exec(line);
        if (name) {
            current = name[1];
            inputs.set(current, false);
            continue;
        }
        if (current && /^\s+required:\s*true\s*$/.test(line))
            inputs.set(current, true);
    }
    return inputs;
}
test('CONTRIBUTING.md and runbooks/README.md link every runbook, and only runbooks that exist', () => {
    const runbooks = readdirSync(RUNBOOKS).filter((f) => f.endsWith('.md') && f !== 'README.md').sort();
    const linked = (path, link) => [...new Set([...readFileSync(path, 'utf-8').matchAll(link)].map((x) => x[1]))].sort();
    assert.deepStrictEqual(linked(join(ROOT, 'CONTRIBUTING.md'), /\]\(runbooks\/([a-z-]+\.md)\)/g), runbooks);
    assert.deepStrictEqual(linked(join(RUNBOOKS, 'README.md'), /\]\(([a-z-]+\.md)\)/g), runbooks);
});
test('incident runbook names the diagnostics switch exactly as log.ts reads it', () => {
    const m = /`([A-Z_]+)=([a-z]+)`/.exec(incident);
    assert.ok(m && m[1] === 'PROMPTARGS_LOG', 'incident runbook does not tell the reporter to set PROMPTARGS_LOG');
    assert.strictEqual(jsonLogEnabled({ [m[1]]: m[2] }), true, `log.ts does not enable JSON output for ${m[0]}`);
    assert.ok(incident.includes('`release-rollback.md`'), 'incident runbook lost its hand-off to release-rollback.md');
});
test('incident runbook and README list exactly the ErrorClass values from log.ts', () => {
    const source = errorClassesFromSource();
    assert.deepStrictEqual(documentedErrorClasses(incident, 'incident runbook'), source);
    assert.deepStrictEqual(documentedErrorClasses(readme, 'README'), source);
});
test('incident runbook names only fields diag() can emit, and README lists the full field set', () => {
    const source = diagFieldsFromSource();
    const sentence = /It carries ([^.]+)\./.exec(incident);
    assert.ok(sentence, 'incident runbook lost the sentence describing the JSON fields');
    const classes = errorClassesFromSource();
    const fields = [...sentence[1].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]).filter((f) => !classes.has(f));
    assert.ok(fields.length >= 2, 'incident runbook names fewer than two JSON fields');
    for (const f of fields)
        assert.ok(source.has(f), `incident runbook names a field diag() never emits: ${f}`);
    const readmeFields = /fixed field set: ([^.]+)\./.exec(readme);
    assert.ok(readmeFields, 'README lost its "fixed field set" sentence');
    const listed = new Set([...readmeFields[1].matchAll(/`([a-z_]+)`/g)].map((x) => x[1]).filter((f) => !classes.has(f)));
    assert.deepStrictEqual(listed, source);
});
test('a CLI failure under PROMPTARGS_LOG=json is safe to paste: documented fields only, no names or paths', () => {
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-runbook-'));
    try {
        const templateName = 'runbook-secret-template-7f3a';
        const res = spawnSync(process.execPath, [CLI, 'show', templateName], {
            cwd: dir,
            encoding: 'utf-8',
            env: { ...process.env, PROMPTARGS_LOG: 'json', HOME: dir, USERPROFILE: dir },
            timeout: 30_000,
        });
        assert.strictEqual(res.status, 1, `expected a failing exit:\n${res.stderr}`);
        const lines = res.stderr.trim().split('\n').filter(Boolean);
        assert.ok(lines.length > 0, 'no diagnostics on stderr');
        const allowed = diagFieldsFromSource();
        const classes = errorClassesFromSource();
        let sawError = false;
        for (const line of lines) {
            const obj = JSON.parse(line);
            assert.strictEqual(typeof obj.event, 'string', `line has no event: ${line}`);
            for (const key of Object.keys(obj))
                assert.ok(allowed.has(key), `undocumented field ${key} in ${line}`);
            if (obj.event === 'cli_error') {
                sawError = true;
                assert.ok(classes.has(String(obj.error_class)), `undocumented error_class in ${line}`);
            }
        }
        assert.ok(sawError, `no cli_error line among:\n${res.stderr}`);
        assert.ok(!res.stderr.includes(templateName), 'diagnostics leaked the template name');
        assert.ok(!res.stderr.includes(dir), 'diagnostics leaked a path');
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('the --help probe both runbooks tell responders to run exits 0', () => {
    for (const [name, text] of [['incident', incident], ['rollback', rollback]]) {
        assert.ok(text.includes('--help'), `${name} runbook no longer suggests a --help probe`);
    }
    const res = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf-8', timeout: 30_000 });
    assert.strictEqual(res.status, 0, res.stderr);
});
test('every npx probe in the runbooks runs outside the checkout', () => {
    // Inside a checkout whose package.json matches <version>, npx resolves the
    // spec to the checkout itself and fails with "promptargs: not found".
    for (const [name, text] of [['incident', incident], ['rollback', rollback]]) {
        const probes = text.split('\n').filter((l) => l.includes('npx ') && l.includes('@<version>'));
        assert.ok(probes.length > 0, `${name} runbook lost its npx probe`);
        for (const line of probes) {
            assert.ok(line.includes('(cd "$(mktemp -d)" && npx --yes '), `${name} runbook runs npx from the current directory: ${line}`);
        }
    }
});
test('every workflow file the runbooks name exists', () => {
    const named = new Set([...(incident + rollback).matchAll(/`?([a-z-]+\.yml)`?/g)].map((x) => x[1]));
    assert.ok(named.has('release.yml') && named.has('auto-release.yml'), 'rollback runbook lost its workflow references');
    for (const file of named)
        assert.ok(existsSync(join(WORKFLOWS, file)), `runbook names a workflow that does not exist: ${file}`);
});
test('rollback runbook dispatches release.yml with exactly its declared, required inputs', () => {
    const inputs = workflowDispatchInputs('release.yml');
    const dispatches = bashFences(rollback).flatMap((f) => f.split('\n')).filter((l) => /gh workflow run release\.yml/.test(l));
    assert.ok(dispatches.length > 0, 'rollback runbook has no `gh workflow run release.yml` command');
    for (const cmd of dispatches) {
        assert.match(cmd, /--ref main\b/, `${cmd}: must dispatch from main so the current workflow runs`);
        const given = new Set([...cmd.matchAll(/-f\s+([A-Za-z_-]+)=/g)].map((x) => x[1]));
        for (const name of given)
            assert.ok(inputs.has(name), `${cmd}: release.yml declares no input "${name}"`);
        for (const [name, required] of inputs) {
            if (required)
                assert.ok(given.has(name), `${cmd}: omits required input "${name}"`);
        }
    }
});
test('rollback runbook says a green Auto Release run only dispatched the publish', () => {
    const auto = readFileSync(join(WORKFLOWS, 'auto-release.yml'), 'utf-8');
    assert.ok(auto.includes('gh workflow run release.yml'), 'auto-release.yml no longer dispatches release.yml; the runbook claim would be stale');
    assert.match(rollback, /A green `Auto Release` run only means[^\n]*dispatched/, 'rollback runbook no longer says a green Auto Release run only means the publish was dispatched');
    assert.ok(rollback.includes('`Release` run'), 'rollback runbook no longer points at the `Release` run for the actual npm publish');
});
test('rollback runbook says the dist-tag and deprecate commands need a package owner login', () => {
    const releaseYml = readFileSync(join(WORKFLOWS, 'release.yml'), 'utf-8');
    assert.ok(releaseYml.includes('no NPM_TOKEN secret'), 'release.yml stopped documenting that it holds no NPM_TOKEN; the runbook claim would be stale');
    const section = /## Roll back a bad release([\s\S]*?)\n## Failed publish/.exec(rollback);
    assert.ok(section, 'rollback runbook lost its "Roll back a bad release" section');
    const steps = section[1];
    for (const cmd of ['npm dist-tag', 'npm deprecate']) {
        assert.ok(steps.includes(cmd), `rollback steps no longer run ${cmd}`);
    }
    assert.ok(steps.includes('npm login'), 'rollback steps do not say the npm commands need an owner `npm login`');
    assert.ok(steps.includes('Trusted Publishing'), 'rollback steps do not say the workflow publishes through Trusted Publishing and holds no npm token');
});
test('rollback runbook warns the failed-publish dispatch cannot backfill an older version', () => {
    const releaseYml = readFileSync(join(WORKFLOWS, 'release.yml'), 'utf-8');
    const publish = /run: npm publish[^\n]*/.exec(releaseYml);
    assert.ok(publish, 'release.yml lost its npm publish step');
    assert.ok(!publish[0].includes('--tag'), 'release.yml now publishes with an explicit --tag; the runbook backfill warning is stale');
    const floor = /need >= ([0-9.]+)/.exec(releaseYml);
    assert.ok(floor, 'release.yml lost its npm version floor for Trusted Publishing');
    const section = rollback.split('## Failed publish')[1];
    assert.ok(section, 'rollback runbook lost its "Failed publish" section');
    assert.ok(section.includes(floor[1]), `the failed-publish section does not cite the npm floor (${floor[1]}) the workflow requires`);
    assert.ok(section.includes('Cannot implicitly apply the "latest" tag'), 'failed-publish section no longer names the npm error that blocks an older-version publish');
    assert.ok(section.includes('--tag'), 'failed-publish section no longer says backfilling needs an explicit --tag');
});
test('ui runbook names only events ui.ts emits, with error classes log.ts defines, and CONTRIBUTING links it', () => {
    const runbook = readFileSync(join(RUNBOOKS, 'ui-wont-start.md'), 'utf-8');
    const uiSource = readFileSync(join(ROOT, 'src', 'ui.ts'), 'utf-8');
    const events = [...runbook.matchAll(/`(ui_[a-z_]+)`/g)].map((x) => x[1]);
    assert.ok(events.length >= 5, 'ui runbook names fewer than five events');
    for (const e of events)
        assert.ok(uiSource.includes(`'${e}'`), `ui runbook names an event ui.ts never emits: ${e}`);
    const classes = errorClassesFromSource();
    for (const m of runbook.matchAll(/`error_class` `([a-z_]+)`/g)) {
        assert.ok(classes.has(m[1]), `ui runbook names an unknown error_class: ${m[1]}`);
    }
    const contributing = readFileSync(join(ROOT, 'CONTRIBUTING.md'), 'utf-8');
    assert.ok(contributing.includes('runbooks/ui-wont-start.md'), 'CONTRIBUTING.md no longer points at runbooks/ui-wont-start.md');
});
test('template-not-found runbook names only events and error classes log.ts defines, quotes messages the code prints, and is linked', () => {
    const runbook = readFileSync(join(RUNBOOKS, 'template-not-found.md'), 'utf-8');
    const events = new Set([...logSource.matchAll(/\| '([a-z_]+)'/g)].map((x) => x[1]));
    const named = [...runbook.matchAll(/`((?:loader|cli)_[a-z_]+)`/g)].map((x) => x[1]);
    assert.ok(named.includes('loader_dir_symlink') && named.includes('loader_dir_unreadable'), 'runbook no longer names both loader diagnostics');
    for (const e of named)
        assert.ok(events.has(e), `runbook names an event log.ts does not declare: ${e}`);
    const classes = errorClassesFromSource();
    const classLists = [...runbook.matchAll(/\(`error_class` ([^)]+)\)/g)];
    assert.ok(classLists.length >= 2, 'runbook no longer names error classes in the form (`error_class` `x`, ...)');
    for (const m of classLists) {
        for (const c of m[1].matchAll(/`([a-z_]+)`/g))
            assert.ok(classes.has(c[1]), `runbook names an unknown error_class: ${c[1]}`);
    }
    const sources = ['loader.ts', 'cli.ts', 'commands.ts', 'flags.ts']
        .map((f) => readFileSync(join(ROOT, 'src', f), 'utf-8'))
        .join('\n');
    for (const text of [
        'is a symlink; the project .prompts directory must be a real directory',
        'cannot stat',
        'cannot read',
        'cannot resolve',
        'could not be read',
        'unreachable: name collides with the',
        'not found.',
    ]) {
        assert.ok(runbook.includes(text), `runbook no longer quotes "${text}"`);
        assert.ok(sources.includes(text), `the code no longer prints "${text}"; update the runbook`);
    }
    assert.ok(readFileSync(join(RUNBOOKS, 'README.md'), 'utf-8').includes('(template-not-found.md)'), 'runbooks/README.md does not link template-not-found.md');
    assert.ok(readFileSync(join(ROOT, 'CONTRIBUTING.md'), 'utf-8').includes('runbooks/template-not-found.md'), 'CONTRIBUTING.md does not link runbooks/template-not-found.md');
});
test('template-not-found runbook is right that .prompts/ is not searched for upward', () => {
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-runbook-'));
    try {
        const sub = join(dir, 'sub');
        const home = join(dir, 'home');
        mkdirSync(home);
        mkdirSync(join(dir, '.prompts'));
        mkdirSync(sub);
        writeFileSync(join(dir, '.prompts', 'probe.md'), 'hi');
        const env = { ...process.env, HOME: home, USERPROFILE: home };
        delete env.PROMPTARGS_LOG;
        const atRoot = spawnSync(process.execPath, [CLI, 'show', 'probe'], { cwd: dir, encoding: 'utf-8', env, timeout: 30_000 });
        assert.strictEqual(atRoot.status, 0, atRoot.stderr);
        const below = spawnSync(process.execPath, [CLI, 'show', 'probe'], { cwd: sub, encoding: 'utf-8', env, timeout: 30_000 });
        assert.strictEqual(below.status, 1, 'a subdirectory found the parent .prompts/; the runbook first row is now wrong');
        assert.match(below.stderr, /Template "probe" not found\./);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('template-not-found runbook names the event a missing template actually logs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-runbook-'));
    try {
        const env = { ...process.env, HOME: dir, USERPROFILE: dir, PROMPTARGS_LOG: 'json' };
        const run = spawnSync(process.execPath, [CLI, 'show', 'probe'], { cwd: dir, encoding: 'utf-8', env, timeout: 30_000 });
        assert.strictEqual(run.status, 1, run.stderr);
        const line = JSON.parse(run.stderr.trim().split('\n').pop() ?? '');
        const expected = line.error_class ? `\`${line.event}\` (\`error_class\` \`${line.error_class}\`)` : `\`${line.event}\``;
        // The not-found row and the "Same, ..." rows that refine it share one symptom, so they share its event.
        const rows = readFileSync(join(RUNBOOKS, 'template-not-found.md'), 'utf-8').split('\n');
        const first = rows.findIndex((r) => r.startsWith('| `Template "<name>" not found.`'));
        assert.ok(first >= 0, 'runbook lost its `Template "<name>" not found.` row');
        let checked = 0;
        for (let i = first; i < rows.length && (i === first || rows[i].startsWith('| Same,')); i++) {
            const event = rows[i].split('|')[2].trim();
            assert.strictEqual(event, expected, `runbook row "${rows[i].slice(0, 60)}..." names ${event}, but a missing template logs ${expected}`);
            checked++;
        }
        assert.ok(checked >= 2, 'runbook no longer refines the not-found row with "Same, ..." rows');
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('wrong-values runbook matches what the CLI does with each value, and is linked', () => {
    const runbook = readFileSync(join(RUNBOOKS, 'wrong-values.md'), 'utf-8');
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-runbook-'));
    try {
        mkdirSync(join(dir, 'src'));
        for (const f of ['a.go', 'b.go', '.hidden.go'])
            writeFileSync(join(dir, 'src', f), '');
        const env = { ...process.env, HOME: dir, USERPROFILE: dir };
        delete env.PROMPTARGS_LOG;
        const run = (template, ...args) => spawnSync(process.execPath, [CLI, template, ...args], { cwd: dir, encoding: 'utf-8', env, timeout: 30_000 });
        const out = (...args) => {
            const res = run('{{file}}', ...args);
            assert.strictEqual(res.status, 0, res.stderr);
            return res.stdout.trim();
        };
        // Unmatched patterns, unsupported syntax and missing list files pass through with exit 0.
        for (const literal of ['src/*.gp', 'src/[ab].go', '@nolist.txt'])
            assert.strictEqual(out(`--file=${literal}`), literal);
        assert.strictEqual(out('--file=src/*.{go,ts}'), 'src/*.{go\n---\nts}');
        assert.strictEqual(out('--file=src/*.go').replaceAll('\\', '/'), 'src/a.go\n---\nsrc/b.go');
        const fromDefault = run('{{file=src/*.go}}');
        assert.strictEqual(fromDefault.stdout.trim(), 'src/*.go', fromDefault.stderr);
        const unquoted = run('{{file}}', '--file', 'src/a.go', 'src/b.go');
        assert.strictEqual(unquoted.status, 1);
        assert.match(unquoted.stderr, /Unexpected argument: src\/b\.go/);
        const zipped = run('{{a}}{{b}}', '--a=1,2,3', '--b=x,y');
        assert.strictEqual(zipped.stdout.trim(), '1x\n---\n2y\n---\n3x', zipped.stderr);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
    // Published releases up to 0.11.2 are silent here, so a missing message proves nothing on them.
    assert.match(runbook, /0\.11\.2 and earlier do not report `resolver_glob_dir_unreadable` or `autodetect_failed`/);
    const resolver = readFileSync(join(ROOT, 'src', 'resolver.ts'), 'utf-8');
    assert.ok(runbook.includes('`resolver_glob_dir_unreadable`') && resolver.includes("'resolver_glob_dir_unreadable'"), 'runbook and resolver.ts disagree on the unreadable-directory event');
    assert.ok(runbook.includes('glob value skipped') && resolver.includes('glob value skipped'), 'runbook and resolver.ts disagree on the unreadable-directory message');
    const autodetect = readFileSync(join(ROOT, 'src', 'autodetect.ts'), 'utf-8');
    assert.ok(runbook.includes('`autodetect_failed`') && autodetect.includes("'autodetect_failed'"), 'runbook and autodetect.ts disagree on the auto-detection event');
    const ghTimeout = /DEFAULT_GH_TIMEOUT_MS = ([0-9]+);/.exec(autodetect);
    assert.ok(ghTimeout, 'autodetect.ts lost its DEFAULT_GH_TIMEOUT_MS constant');
    assert.ok(runbook.includes(`\`gh\` is given ${Number(ghTimeout[1]) / 1000} seconds`), `wrong-values.md no longer states the gh timeout default of ${Number(ghTimeout[1]) / 1000} seconds`);
    assert.ok(runbook.includes('`PROMPTARGS_GH_TIMEOUT_MS`') && autodetect.includes('PROMPTARGS_GH_TIMEOUT_MS'), 'runbook and autodetect.ts disagree on the gh timeout override variable');
    assert.ok(runbook.includes('auto-detection with') && autodetect.includes('auto-detection with'), 'runbook and autodetect.ts disagree on the auto-detection message');
    const toolPath = readFileSync(join(ROOT, 'src', 'tool-path.ts'), 'utf-8');
    assert.ok(runbook.includes('`tool_unstartable`') && toolPath.includes("'tool_unstartable'"), 'runbook and tool-path.ts disagree on the unstartable-tool event');
    assert.ok(runbook.includes('was found but cannot be started') && toolPath.includes('was found but cannot be started'), 'runbook and tool-path.ts disagree on the unstartable-tool message');
    for (const file of ['CONTRIBUTING.md', join('runbooks', 'README.md')]) {
        assert.ok(readFileSync(join(ROOT, file), 'utf-8').includes('wrong-values.md'), `${file} does not link wrong-values.md`);
    }
});
test('wrong-values runbook covers git and gh reachable only through a relative PATH entry', t => {
    const rows = readFileSync(join(RUNBOOKS, 'wrong-values.md'), 'utf-8').split('\n');
    const row = rows.find((r) => r.startsWith('|') && r.includes('absolute `PATH` entries'));
    assert.ok(row, 'wrong-values.md has no row for git or gh missing from the absolute PATH entries');
    const [, symptom, event, cause] = row.split('|').map((cell) => cell.trim());
    assert.match(symptom, /nothing on stderr/);
    assert.strictEqual(event, 'none');
    assert.match(cause, /0\.11\.3 and later/);
    if (process.platform === 'win32')
        return t.skip('POSIX shim script');
    const dir = mkdtempSync(join(tmpdir(), 'promptargs-runbook-'));
    try {
        mkdirSync(join(dir, 'rel'));
        for (const tool of ['git', 'gh']) {
            writeFileSync(join(dir, 'rel', tool), '#!/bin/sh\necho https://example.com/acme/widget\n', { mode: 0o755 });
        }
        const blanks = ['branch', 'repo', 'org', 'diff', 'user', 'pr'];
        for (const blank of blanks) {
            assert.ok(symptom.includes(`\`{{${blank}}}\``), `the row does not name {{${blank}}}`);
        }
        // All six blanks share one property of tool-path.ts — git and gh are
        // resolved only through absolute PATH entries — so prove it for every
        // blank in a single child that imports autodetect and maps over the
        // names (the pattern src/tool-path.test.ts already uses). Spawning the
        // CLI once per blank, 12 serial spawns, made this the slowest test in
        // the suite on process startup alone (#601).
        const script = `
      const { autodetect } = await import(${JSON.stringify(pathToFileURL(join(__dirname, 'autodetect.js')).href)});
      const names = ${JSON.stringify(blanks)};
      const variants = { relative: 'rel', absolute: ${JSON.stringify(join(dir, 'rel'))} };
      const out = {};
      for (const [variant, path] of Object.entries(variants)) {
        process.env.PATH = path;
        out[variant] = names.map(name => autodetect(name) ?? null);
      }
      console.log(JSON.stringify(out));
    `;
        const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
            cwd: dir, encoding: 'utf-8', timeout: 30_000,
            env: { HOME: dir, PATH: 'rel', PROMPTARGS_LOG: 'json' },
        });
        assert.strictEqual(child.status, 0, child.stderr);
        assert.strictEqual(child.stderr, '', 'auto-detection is no longer silent when git and gh are only reachable through a relative PATH entry; the runbook row is now wrong');
        const detected = JSON.parse(child.stdout);
        for (const value of detected.relative) {
            assert.strictEqual(value, null, 'a blank was detected through a relative PATH entry; the runbook row is now wrong');
        }
        for (const value of detected.absolute) {
            assert.notStrictEqual(value, null, 'a blank was not detected through an absolute PATH entry');
        }
        // The row's CLI-boundary claims — exit 0, the default on stdout, nothing
        // on stderr — stay proven per tool with one real CLI spawn per PATH
        // variant: {{branch}} is git-backed, {{pr}} is gh-backed.
        const run = (blank, path) => spawnSync(process.execPath, [CLI, `{{${blank}=fallback}}`], {
            cwd: dir, encoding: 'utf-8', timeout: 30_000,
            env: { HOME: dir, PATH: path, PROMPTARGS_LOG: 'json' },
        });
        for (const blank of ['branch', 'pr']) {
            const relative = run(blank, 'rel');
            assert.strictEqual(relative.status, 0, relative.stderr);
            assert.strictEqual(relative.stdout.trim(), 'fallback', `{{${blank}}} was detected through a relative PATH entry; the runbook row is now wrong`);
            assert.strictEqual(relative.stderr, '', `{{${blank}}} is no longer silent; the runbook row is now wrong`);
            const absolute = run(blank, join(dir, 'rel'));
            assert.notStrictEqual(absolute.stdout.trim(), 'fallback', `{{${blank}}} was not detected through an absolute PATH entry`);
        }
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
test('release-rollback runbook states what a rollback below 0.11.3 reverts, before the next step', () => {
    const step = /^1\. \*\*Stop new installs[\s\S]*?(?=^2\. )/m.exec(rollback)?.[0];
    assert.ok(step, 'release-rollback.md lost its dist-tag step');
    assert.match(step, /below 0\.11\.3/, 'the dist-tag step does not mention the 0.11.3 tool lookup change');
    assert.match(step, /`git` and `gh`/);
    assert.match(step, /working directory/);
});
//# sourceMappingURL=runbooks.test.js.map