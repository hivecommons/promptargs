import { assertNoReservedVars, isInlineTemplate } from './flags.js';
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { VAR_PATTERN, expand, parseVars } from './parser.js';
import { cartesian, mayFanOut, splitUnescaped, zip } from './iterate.js';
import { compileInlineScript } from './ui-harness.js';
/**
 * Regression tests for the shell safety of the command `update()` in
 * ui.html generates (#86): a value with whitespace or shell metacharacters
 * used to be emitted bare, so the `explain` and `fix` presets produced a
 * command whose prompt was silently truncated by the shell.
 *
 * `update()` lives inside ui.html's IIFE, so it is extracted verbatim and
 * evaluated against a stub DOM holding only what the command builder reads.
 */
const __dirname = dirname(fileURLToPath(import.meta.url));
const uiHtml = readFileSync(join(__dirname, 'ui.html'), 'utf-8');
function extractFunction(name) {
    const start = uiHtml.indexOf(`function ${name}(`);
    assert.notEqual(start, -1, `function ${name} not found in ui.html`);
    let depth = 0;
    for (let i = uiHtml.indexOf('{', start); i < uiHtml.length; i++) {
        if (uiHtml[i] === '{')
            depth++;
        else if (uiHtml[i] === '}' && --depth === 0)
            return uiHtml.slice(start, i + 1);
    }
    assert.fail(`unbalanced braces extracting ${name} from ui.html`);
}
/** Runs update() for one template + rows and returns the generated command. */
function commandFor(template, rows) {
    const node = () => ({ innerHTML: '', textContent: '', className: '' });
    const cliText = node();
    const varBody = {
        querySelectorAll: () => rows.map(row => ({
            querySelector: (sel) => sel === '.var-name' ? { value: row.name }
                : sel === '.var-values' ? { value: row.values }
                    : { value: row.source ?? 'manual' },
        })),
    };
    const src = ['getRowData', 'splitValues', 'escHtml', 'highlightUnfilled', 'update']
        .map(extractFunction).join('\n');
    const factory = compileInlineScript('ui-update', [
        'tmpl', 'varBody', 'previewBody', 'previewCount', 'cliText', 'mode',
        'sharedCartesian', 'sharedZip', 'sharedExpand', 'VAR_PATTERN', 'assertNoReservedVars', 'parseVars',
        'isInlineTemplate', 'splitUnescaped', 'mayFanOut',
    ], `${src}\nreturn update;`);
    const update = factory({ value: template }, varBody, node(), node(), cliText, 'zip', cartesian, zip, expand, VAR_PATTERN, assertNoReservedVars, parseVars, isInlineTemplate, splitUnescaped, mayFanOut);
    update();
    return cliText.innerHTML
        .replace(/^<span class="dollar">\$<\/span>/, '')
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}
/** What a POSIX shell would hand to the CLI for the generated command. */
function shellWords(command) {
    const args = command.replace(/^promptargs /, '');
    const r = spawnSync('sh', ['-c', `printf '%s\\n' ${args}`], { encoding: 'utf-8', timeout: 5_000 });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.replace(/\n$/, '').split('\n');
}
test('bare values stay unquoted, so the common command is unchanged', () => {
    assert.equal(commandFor('Review {{file}} for {{focus=correctness}}', [{ name: 'file', values: 'api.go' }, { name: 'focus', values: 'security' }]), 'promptargs "Review {{file}} for {{focus=correctness}}" --file=api.go --focus=security');
    assert.equal(commandFor('{{file}} {{src}}', [{ name: 'file', values: 'list.txt', source: 'file' }, { name: 'src', values: 'src/*.go', source: 'glob' }]), 'promptargs "{{file}} {{src}}" --file=@list.txt --src="src/*.go"');
});
test('explain preset: a multi-word audience reaches the CLI as one argument', () => {
    const cmd = commandFor('Explain {{file}} to a {{audience=junior developer}}', [{ name: 'file', values: 'a.ts' }, { name: 'audience', values: 'junior developer' }]);
    assert.equal(cmd, `promptargs "Explain {{file}} to a {{audience=junior developer}}" --file=a.ts --audience='junior developer'`);
    assert.deepEqual(shellWords(cmd), ['Explain {{file}} to a {{audience=junior developer}}', '--file=a.ts', '--audience=junior developer']);
});
test('fix preset: expected/actual sentences are not split into stray positionals', () => {
    const cmd = commandFor('Fix {{file}}: expected {{expected}} but {{actual}}', [
        { name: 'file', values: 'x.go' },
        { name: 'expected', values: 'returns user object' },
        { name: 'actual', values: 'crashes on line 42' },
    ]);
    assert.deepEqual(shellWords(cmd), [
        'Fix {{file}}: expected {{expected}} but {{actual}}', '--file=x.go',
        '--expected=returns user object', '--actual=crashes on line 42',
    ]);
});
test('shell metacharacters in values and the template are literal', () => {
    const cmd = commandFor('Cost is $HOME `whoami` \\ "quoted" {{v}}', [{ name: 'v', values: `it's $x; rm -rf *` }]);
    assert.deepEqual(shellWords(cmd), ['Cost is $HOME `whoami` \\ "quoted" {{v}}', `--v=it's $x; rm -rf *`]);
});
test('a comma-separated array value stays a bare word so arrays still parse', () => {
    assert.equal(commandFor('{{f}}', [{ name: 'f', values: 'a.go,b.go' }]), 'promptargs "{{f}}" --f=a.go,b.go');
});
test('a glob value keeps its double quotes but shell-expandable characters inside are escaped', () => {
    const cmd = commandFor('{{src}}', [{ name: 'src', values: 'src/$HOME/`x`/"q"/*.go', source: 'glob' }]);
    assert.equal(cmd, 'promptargs "{{src}}" --src="src/\\$HOME/\\`x\\`/\\"q\\"/*.go"');
    assert.deepEqual(shellWords(cmd), ['{{src}}', '--src=src/$HOME/`x`/"q"/*.go']);
});
test('a template containing ! is single-quoted so interactive-shell history expansion cannot fire', () => {
    const cmd = commandFor('Fix it!{{file}}', [{ name: 'file', values: 'x.go' }]);
    assert.equal(cmd, `promptargs 'Fix it!{{file}}' --file=x.go`);
    assert.deepEqual(shellWords(cmd), ['Fix it!{{file}}', '--file=x.go']);
    assert.equal(commandFor('Fix it {{file}}', [{ name: 'file', values: 'x.go' }]), 'promptargs "Fix it {{file}}" --file=x.go');
});
test('a glob value containing ! is single-quoted so history expansion cannot fire, and !-free globs stay double-quoted', () => {
    const cmd = commandFor('{{src}}', [{ name: 'src', values: 'notes!/*.md', source: 'glob' }]);
    assert.equal(cmd, `promptargs "{{src}}" --src='notes!/*.md'`);
    assert.deepEqual(shellWords(cmd), ['{{src}}', '--src=notes!/*.md']);
    const cmd2 = commandFor('{{src}}', [{ name: 'src', values: 'src/*.go', source: 'glob' }]);
    assert.equal(cmd2, `promptargs "{{src}}" --src="src/*.go"`);
    assert.deepEqual(shellWords(cmd2), ['{{src}}', '--src=src/*.go']);
});
test('a row whose name is not a blank in the template adds no flag, so the CLI does not reject the command', () => {
    const command = commandFor('Review {{path}} for bugs.', [
        { name: 'file', values: 'src/main.ts' },
        { name: 'path', values: 'src/main.ts' },
    ]);
    assert.ok(!command.includes('--file='), command);
    assert.deepEqual(shellWords(command), ['Review {{path}} for bugs.', '--path=src/main.ts']);
});
// #502: the CLI reads its first argument as an inline template only when it
// contains {{ and does not start with --; anything else is looked up as a
// template name (or rejected as a misplaced flag), so the builder must fall
// back to `promptargs <template>` with the save hint.
const SAVE_HINT = '\n<span class="cli-hint"># Save the template as .prompts/<template>.md and replace <template> with its name</span>';
test('a template without {{ is not inlined, since the CLI would look it up as a template name', () => {
    assert.equal(commandFor('Summarize the open TODOs in this repo', []), `promptargs <template>${SAVE_HINT}`);
});
test('a template starting with -- is not inlined, since the CLI rejects it as a misplaced flag', () => {
    assert.equal(commandFor('--verbose {{file}}', [{ name: 'file', values: 'a.go' }]), `promptargs <template> --file=a.go${SAVE_HINT}`);
});
test('a single-line template with a blank starting with a single - is still inlined', () => {
    assert.equal(commandFor('-{{name}}', [{ name: 'name', values: 'x' }]), 'promptargs "-{{name}}" --name=x');
});
//# sourceMappingURL=ui-command-quoting.test.js.map