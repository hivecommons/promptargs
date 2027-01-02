# Contributing to promptargs

Thank you for helping improve promptargs.

## Finding something to work on

- Browse [`good first issue`](https://github.com/hivecommons/promptargs/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) for small, well-scoped tasks, or [`help wanted`](https://github.com/hivecommons/promptargs/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) for work maintainers would welcome help with.
- Want promptargs to support another AI tool? Use the [integration request form](https://github.com/hivecommons/promptargs/issues/new?template=integration_request.yml) (`.github/ISSUE_TEMPLATE/integration_request.yml`). See [ROADMAP.md](ROADMAP.md) first for the supported-host matrix (first-class vs best-effort) and the non-goals.
- Ask setup and contributor questions on [Discord](https://hivecommons.dev/discord).
- Meet the maintainers at the biweekly [Hive Commons community meeting](https://docs.hivecommons.dev/docs/community/meetings).

## Local setup

Use Node.js 22 or newer, then install dependencies:

```bash
npm ci
```

## Build, lint, and test

Before opening a pull request, run:

```bash
npm run lint
npm run build
npm test
```

CI also smoke-tests the built CLI with `node dist/cli.js help`; run it after `npm run build` to check the compiled entry point starts.

`npm run build` compiles TypeScript into `dist/` and copies the UI HTML. Keep `dist/` in sync when changing `src/` because the package publishes compiled files.

`npm run test:coverage` (Node >= 22.8) runs the same suite with coverage thresholds enforced; use it to check that new code does not drop coverage below the gate.

## Code layout

`src/` holds the TypeScript source; `dist/` is its compiled mirror and is committed, because the npm package publishes compiled files (`package.json` points `main` and `bin` at `dist/`). A change to `src/` is incomplete until `npm run build` has been run and the rebuilt `dist/` is committed — CI fails when the two drift.

A template run flows through the modules in roughly this order:

- `cli.ts` — the `promptargs` binary. Parses argv, dispatches subcommands, and drives the template run.
- `flags.ts` — the argument grammar: `parseFlags`, the reserved switch and subcommand name sets, flag validation, and `UsageError`.
- `commands.ts` — the `init`, `list`, `show` and `env` subcommands.
- `loader.ts` — finds and reads templates from `.prompts/` (project) and `~/.prompts/` (user).
- `parser.ts` — parses `{{var}}` and `{{var=default}}` blanks and expands them with Mustache.
- `resolver.ts` — fills each blank: flag value → auto-detected value → template default → interactive prompt. Also expands array values (comma-separated, glob, `@file`) into one run per value.
- `autodetect.ts` — detects environment values (`branch`, `repo`, `org`, `user`, `date`, `diff`, `pr`) from git and `gh`.
- `iterate.ts` — dependency-free value splitting and zip/cross-product iteration, shared by the resolver and the browser builder so both surfaces run the same logic.

Output and support modules:

- `status.ts` — renders the one-line `--status` fill state.
- `log.ts` — opt-in structured diagnostics: with `PROMPTARGS_LOG=json`, `diag()` emits one JSON object per line to stderr.
- `sanitize.ts` — strips terminal escape sequences from untrusted text (templates, diff output, environment values) before it reaches the terminal.
- `tool-path.ts` - finds `git` and `gh` as absolute paths on `PATH` (absolute entries only, never the working directory) and runs them without a shell.
- `truncate.ts` — dependency-free value truncation shared by `ui.ts`, `commands.ts` and `status.ts`; kept separate from `ui.ts` so importing it never pulls in the HTTP server.
- `ui.ts` — serves the builder UI: a loopback-only HTTP server that renders `ui.html` with environment values embedded and a one-time token in the URL.
- `ui.html` / `ui-harness.ts` — the browser builder app, and the test helper that compiles its inline script so coverage can see it.
- `index.ts` — the library entry point: exports `parseVars`/`expand`, `autodetect`, `loadTemplates`/`findTemplate`, `resolve` and `renderStatus`.

Around `src/`:

- `scripts/run-tests.mjs` runs the compiled tests from `dist/` plus the `scripts/*.test.mjs` suites; `scripts/release-notes.mjs` renders `changelog.d/` fragments into release notes.
- `promptargs init` writes the starter templates embedded as inline constants in `src/commands.ts` (`EXAMPLE_REVIEW`, `EXAMPLE_EXPLAIN`, `EXAMPLE_FIX`); it does not read `examples/`. To change what `init` ships, edit those constants. `examples/` holds human-readable copies of those three templates, kept identical by `src/examples.test.ts`, plus `translate.md`, an extra sample that `init` does not write.
- `runbooks/` holds the operator runbooks (see Releases below); `skills/promptargs/` holds the packaged agent skill.

Claims in the README, `SKILL.md`, the runbooks and this file are pinned by drift tests in `src/*.test.ts` and `scripts/*.test.mjs` — they assert that documented flag and subcommand names, emitted log events, linked runbooks and tarball contents match the code. When you change documented behaviour, expect to update the matching test too; that is the convention, not an accident.

## Changelog fragments

For a user-visible change, add one Markdown file to `changelog.d/` named `<category>-<slug>.md`, where the category is `added`, `changed`, `stricter` (a parsing change that now rejects input previously accepted — state old and new behavior), or `fixed`. The file holds a single user-facing line describing the change, ending with the PR or issue number, for example `(#86)`. See the existing files in `changelog.d/` for the style. `scripts/release-notes.mjs` renders these fragments, grouped by category, into the GitHub release notes when `auto-release.yml` publishes a release. Fragments stay in place and are not deleted; only fragments added since the previous tag appear in a release's notes (all fragments if there is no previous tag).

## Releases

Releases ship from a version bump in `package.json`. See [runbooks/release-rollback.md](runbooks/release-rollback.md) for how a release is published and how to roll one back.

If a published version is broken for users, follow [runbooks/incident-response.md](runbooks/incident-response.md) for triage, communication, and the postmortem template.

If `promptargs ui` will not start or the page answers `Forbidden`, see [runbooks/ui-wont-start.md](runbooks/ui-wont-start.md).

If a user reports `Template "<name>" not found.` or a template missing from `promptargs list`, see [runbooks/template-not-found.md](runbooks/template-not-found.md).

If a run succeeds but has wrong values or the wrong number of runs, see [runbooks/wrong-values.md](runbooks/wrong-values.md).

If the mutation nightly failed or timed out, or its `Mutation nightly failed` tracking issue is open, see [runbooks/mutation-nightly-failed.md](runbooks/mutation-nightly-failed.md).

If the required-checks drift nightly failed, or its `Required checks drifted on main` tracking issue is open, see [runbooks/required-checks-drift.md](runbooks/required-checks-drift.md). That nightly runs `node scripts/check-required-checks.mjs` on the live repository rulesets to verify every ubuntu leg of the `build-and-test` matrix is merge-blocking on `main` — the required contexts of classic branch protection are a live setting CI cannot read, which is how #615's drift went unnoticed.

## Pull requests

- Work on a feature branch; do not push directly to `main`.
- Keep changes focused and include tests or verification notes for behavior changes.
- Sign commits with the Developer Certificate of Origin: `git commit -s`.
- Use clear PR titles and describe user-visible changes, risks, and validation performed.
- Security-sensitive workflow changes should pin reusable workflows or third-party actions to immutable refs.

For larger changes or unclear behavior, open an issue first at https://github.com/hivecommons/promptargs/issues.
