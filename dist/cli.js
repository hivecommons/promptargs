#!/usr/bin/env node
/**
 * promptargs CLI — Template arguments for AI prompts.
 *
 * Usage:
 *   promptargs <template>              # interactive mode
 *   promptargs <template> --var=value   # fill from flags
 *   promptargs list                     # show available templates
 *   promptargs init                     # create .prompts/ with examples
 *   promptargs show <template>          # show template with vars highlighted
 */
import { parseVars, expand } from './parser.js';
import { findTemplate } from './loader.js';
import { resolve } from './resolver.js';
import { renderStatus } from './status.js';
import { startUI } from './ui.js';
import { UsageError, assertKnownFlags, assertNoReservedVars, assertNoArgs, parseFlags, parsePort, wantsHelp, SUBCOMMANDS, assertOnlyFlags, isInlineTemplate } from './flags.js';
import { diag, classifyError, warnUnsupportedLogValue } from './log.js';
import { doInit, doList, doShow, printEnv } from './commands.js';
import { sanitizeForTerminal } from './sanitize.js';
const HELP = `
promptargs — Template arguments for AI prompts 🏴‍☠️

Usage:
  promptargs <template>                Run a template (interactive)
  promptargs <template> --var=value    Fill variables from flags
  promptargs list                      Show available templates
  promptargs init                      Create .prompts/ with examples
  promptargs show <template>           Preview a template
  promptargs env                       Show auto-detected variable values
  promptargs ui [--port=N]             Open the builder UI in your browser
  promptargs help                      Show this help

Flags (place after the template name; -h/--help works anywhere):
  --no-interactive    Skip interactive prompts (use defaults/auto only)
  --cross             Cross-product mode: all combinations of array values
  --json              Output as JSON instead of plain text
  --status            Print status line only (for IDE integration)
  -h, --help          Show this help
  --var value         Same as --var=value (switches above take no value)
  --port=N            Port for "promptargs ui" (default 3700; --port=0 lets the OS pick a free port)

Array values:
  --file=a.go,b.go    Comma-separated → one run per value
  --file="src/*.go"   Glob → expands to matching files
  --file=@list.txt    File → one value per line

Iteration modes:
  Default (zip):      --file=a,b --focus=x,y  → 2 runs (a+x, b+y); shorter arrays repeat
  Cross-product:      --file=a,b --focus=x,y --cross  → 4 runs (a+x, a+y, b+x, b+y)

Templates live in:
  .prompts/           Project-level (checked into repo)
  ~/.prompts/         User-level (personal templates)
`;
// The shared set supplies the runtime gate and its names supply the key union.
// The Record makes adding a subcommand without a handler (or vice versa) a type error.
const SUBCOMMAND_HANDLERS = {
    help: () => {
        console.log(HELP);
        printEnv();
    },
    env: (args) => {
        assertNoArgs(args);
        printEnv();
    },
    ui: (args) => {
        const flags = parseFlags(args);
        assertOnlyFlags(flags, ['port'], 'ui');
        startUI(parsePort(flags));
    },
    init: (args) => {
        assertNoArgs(args);
        doInit();
    },
    list: (args) => {
        assertNoArgs(args);
        doList();
    },
    show: (args) => {
        assertNoArgs(args.slice(1));
        doShow(args[0]);
    },
};
function isSubcommand(value) {
    return SUBCOMMANDS.has(value);
}
async function main() {
    warnUnsupportedLogValue();
    const args = process.argv.slice(2);
    if (args.length === 0 || wantsHelp(args)) {
        console.log(HELP);
        printEnv();
        return;
    }
    const command = args[0];
    if (isSubcommand(command)) {
        await SUBCOMMAND_HANDLERS[command](args.slice(1));
        return;
    }
    // Run a template
    const templateName = args[0];
    if (templateName.startsWith('--')) {
        throw new UsageError('Missing template: the template name must come before any flags (promptargs <template> --var=value)');
    }
    const flags = parseFlags(args.slice(1));
    const cross = 'cross' in flags;
    const asJson = 'json' in flags;
    const statusOnly = 'status' in flags;
    const interactive = !flags['no-interactive'] && !statusOnly && process.stdin.isTTY === true;
    // Check for inline template (quoted string with {{vars}})
    let content;
    let name;
    if (isInlineTemplate(templateName)) {
        content = templateName;
        name = 'inline';
    }
    else {
        const tpl = findTemplate(templateName);
        if (!tpl) {
            throw new UsageError(`Template "${templateName}" not found.\n` +
                'Run "promptargs list" to see available templates.\n' +
                'Run "promptargs init" to create example templates.');
        }
        content = tpl.content;
        name = tpl.name;
    }
    const vars = parseVars(content);
    assertNoReservedVars(vars);
    assertKnownFlags(flags, vars, name);
    if (vars.length === 0) {
        // No variables — skip expand() so Mustache-style content that is not a promptargs blank stays untouched
        if (statusOnly) {
            console.log(renderStatus(name, vars, {}, undefined, new Set()));
        }
        else if (asJson) {
            console.log(JSON.stringify(content, null, 2));
        }
        else {
            console.log(content);
        }
        return;
    }
    const { iterations, defaulted } = await resolve(vars, flags, interactive, cross);
    if (statusOnly) {
        const iteration = iterations.length > 1
            ? { current: 1, total: iterations.length }
            : undefined;
        const status = renderStatus(name, vars, iterations[0], iteration, defaulted);
        console.log(status);
        return;
    }
    const missing = vars.filter(v => iterations.some(values => !Object.hasOwn(values, v.name)));
    if (missing.length > 0) {
        const first = missing[0].name;
        // A flag that expanded to nothing (e.g. --file= or --file=@empty.txt) was passed but filled no blank
        const supply = Object.hasOwn(flags, first)
            ? `give --${first} a non-empty value`
            : `pass --${first}=<value>`;
        const tail = flags['no-interactive']
            ? 'or run without --no-interactive to be asked.'
            : 'or give the blank a default; stdin is not a terminal, so it cannot be asked for.';
        throw new UsageError(`Missing value for ${missing.map(v => `{{${v.name}}}`).join(', ')}: ${supply} ${tail}`);
    }
    const results = [];
    for (let i = 0; i < iterations.length; i++) {
        const values = iterations[i];
        const expanded = expand(content, values);
        if (iterations.length > 1) {
            const status = renderStatus(name, vars, values, {
                current: i + 1,
                total: iterations.length,
            }, defaulted);
            diag('cli_iteration', { current: i + 1, total: iterations.length }, status);
        }
        results.push(expanded);
    }
    if (asJson) {
        console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
    }
    else {
        console.log(results.join('\n---\n'));
    }
}
main().catch(err => {
    diag('cli_error', { error_class: classifyError(err) }, sanitizeForTerminal(String(err.message)));
    process.exit(1);
});
//# sourceMappingURL=cli.js.map