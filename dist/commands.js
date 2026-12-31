import { mkdirSync, writeFileSync, lstatSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseVars, VAR_PATTERN } from './parser.js';
import { findTemplate, loadTemplates } from './loader.js';
import { autodetect, AUTODETECT_VARS } from './autodetect.js';
import { sanitizeForTerminal } from './sanitize.js';
import { previewValue } from './truncate.js';
import { diag } from './log.js';
import { UsageError, assertNoReservedVars, subcommandCollision } from './flags.js';
const EXAMPLE_REVIEW = `Review {{file}} for {{focus=correctness}} issues.
Be {{tone=concise}} in your feedback.
Focus on real bugs, not style nitpicks.
`;
const EXAMPLE_EXPLAIN = `Explain what {{file}} does in {{style=simple}} terms.
Assume the reader is a {{audience=junior developer}}.
`;
const EXAMPLE_FIX = `Fix the {{issue}} in {{file}}.
The expected behavior is: {{expected}}
The actual behavior is: {{actual}}
`;
const EXAMPLES = [
    ['review.md', EXAMPLE_REVIEW, 'Code review with focus area'],
    ['explain.md', EXAMPLE_EXPLAIN, 'Explain code simply'],
    ['fix.md', EXAMPLE_FIX, 'Bug fix template'],
];
// Write-then-rename so a kill mid-write cannot leave a truncated template.
function writeTemplate(dir, name, content) {
    const file = join(dir, name);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, content);
    renameSync(tmp, file);
}
export function doInit() {
    const dir = join(process.cwd(), '.prompts');
    // Same rule as the loader: the project .prompts entry must be a real
    // directory. lstat runs before any check, which is used to distinguish
    // symlinks, regular files, and directories.
    try {
        const stats = lstatSync(dir);
        if (stats.isSymbolicLink()) {
            diag('loader_dir_symlink', { status: 'refused' }, sanitizeForTerminal(`promptargs: ${dir} is a symlink; the project .prompts directory must be a real directory`));
            process.exitCode = 1;
            return;
        }
        if (!stats.isDirectory()) {
            throw new UsageError(`promptargs: ${dir} exists but is not a directory; move or remove it before running init`);
        }
        // Existing directory: repair an interrupted init by adding only the
        // missing example templates; never overwrite an existing file.
        const missing = EXAMPLES.filter(([name]) => !existsSync(join(dir, name)));
        if (missing.length === 0) {
            console.log('.prompts/ already exists!');
            return;
        }
        for (const [name, content] of missing)
            writeTemplate(dir, name, content);
        console.log(`.prompts/ already exists; added ${missing.length} missing example template${missing.length === 1 ? '' : 's'}:`);
        for (const [name] of missing)
            console.log(`  ${name}`);
        return;
    }
    catch (err) {
        if (err.code !== 'ENOENT')
            throw err;
    }
    mkdirSync(dir, { recursive: true });
    for (const [name, content] of EXAMPLES)
        writeTemplate(dir, name, content);
    console.log('Created .prompts/ with 3 example templates:');
    console.log('  review.md  — Code review with focus area');
    console.log('  explain.md — Explain code simply');
    console.log('  fix.md     — Bug fix template');
    console.log('');
    console.log('Try it: promptargs review --file=src/main.ts');
}
export function doList() {
    const templates = loadTemplates();
    if (templates.length === 0) {
        console.log('No templates found.');
        console.log('Run "promptargs init" to create example templates.');
        return;
    }
    console.log('Available templates:\n');
    for (const t of templates) {
        const source = t.source === 'user' ? ' (user)' : '';
        console.log(sanitizeForTerminal(`  ${t.name}${source}`));
        if (t.error) {
            console.log(sanitizeForTerminal(`    vars: (error: could not be read: ${t.error})`));
            console.log('');
            continue;
        }
        const collision = subcommandCollision(t.name);
        if (collision) {
            console.log(sanitizeForTerminal(`    ${collision}`));
            console.log('');
            continue;
        }
        try {
            const tplVars = parseVars(t.content);
            assertNoReservedVars(tplVars);
            const varNames = tplVars.map(v => {
                if (v.defaultValue !== undefined)
                    return `${v.name}=${v.defaultValue}`;
                return v.name;
            });
            if (varNames.length === 0) {
                console.log(sanitizeForTerminal(`    vars: (none)`));
            }
            else {
                console.log(sanitizeForTerminal(`    vars: {{${varNames.join('}}  {{')}}}`));
            }
        }
        catch (err) {
            console.log(sanitizeForTerminal(`    vars: (error: ${err instanceof Error ? err.message : String(err)})`));
        }
        console.log('');
    }
}
export function doShow(templateName) {
    if (!templateName) {
        throw new UsageError('Usage: promptargs show <template>');
    }
    const tpl = findTemplate(templateName);
    if (!tpl) {
        throw new UsageError(`Template "${templateName}" not found.`);
    }
    const collision = subcommandCollision(tpl.name);
    if (collision)
        diag('cli_subcommand_collision', { status: 'unreachable' }, sanitizeForTerminal(collision));
    // Defaults are merged across repeated blanks, so {{name}} … {{name=dflt}}
    // must colour every occurrence as "has default", not just the one that
    // carries it.
    const tplVars = parseVars(tpl.content);
    assertNoReservedVars(tplVars);
    const hasDefault = new Set(tplVars
        .filter((v) => v.defaultValue !== undefined)
        .map((v) => v.name));
    // Sanitize first: templates are repo-controlled and must not be able to
    // inject their own terminal escapes; only our highlighting below may.
    const highlighted = sanitizeForTerminal(tpl.content).replace(VAR_PATTERN, (raw, varName) => {
        // Colour the tag exactly as written so padded tags ({{ name }}) are
        // shown as the author typed them.
        if (hasDefault.has(varName)) {
            return `\x1b[33m${raw}\x1b[0m`;
        }
        return `\x1b[31m${raw}\x1b[0m`;
    });
    console.log(sanitizeForTerminal(`Template: ${tpl.name} (${tpl.path})`) + '\n');
    console.log(highlighted);
    console.log('\n\x1b[31mred\x1b[0m = required  \x1b[33myellow\x1b[0m = has default');
}
export function printEnv() {
    console.log('Auto-detected variables:\n');
    for (const name of AUTODETECT_VARS) {
        const value = autodetect(name);
        if (value !== undefined) {
            const display = name === 'diff' ? previewValue(value) : value;
            console.log(`  \x1b[32m{{${name}}}\x1b[0m = ${sanitizeForTerminal(display)}`);
        }
        else {
            console.log(`  \x1b[90m{{${name}}}\x1b[0m = (not detected)`);
        }
    }
    console.log('');
}
//# sourceMappingURL=commands.js.map