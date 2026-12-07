# Contributing to promptargs

Thank you for helping improve promptargs.

## Finding something to work on

- Browse [`good first issue`](https://github.com/hivecommons/promptargs/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) for small, well-scoped tasks, or [`help wanted`](https://github.com/hivecommons/promptargs/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22) for work maintainers would welcome help with.
- Want promptargs to support another AI tool? Use the [integration request form](https://github.com/hivecommons/promptargs/issues/new?template=integration_request.yml) (`.github/ISSUE_TEMPLATE/integration_request.yml`).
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

## Changelog fragments

For a user-visible change, add one Markdown file to `changelog.d/` named `<category>-<slug>.md`, where the category is `added`, `changed`, `stricter` (a parsing change that now rejects input previously accepted — state old and new behavior), or `fixed`. The file holds a single user-facing line describing the change, ending with the PR or issue number, for example `(#86)`. See the existing files in `changelog.d/` for the style. `scripts/release-notes.mjs` renders these fragments, grouped by category, into the GitHub release notes when `auto-release.yml` publishes a release. Fragments stay in place and are not deleted; only fragments added since the previous tag appear in a release's notes (all fragments if there is no previous tag).

## Releases

Releases ship from a version bump in `package.json`. See [runbooks/release-rollback.md](runbooks/release-rollback.md) for how a release is published and how to roll one back.

If a published version is broken for users, follow [runbooks/incident-response.md](runbooks/incident-response.md) for triage, communication, and the postmortem template.

If `promptargs ui` will not start or the page answers `Forbidden`, see [runbooks/ui-wont-start.md](runbooks/ui-wont-start.md).

If a user reports `Template "<name>" not found.` or a template missing from `promptargs list`, see [runbooks/template-not-found.md](runbooks/template-not-found.md).

## Pull requests

- Work on a feature branch; do not push directly to `main`.
- Keep changes focused and include tests or verification notes for behavior changes.
- Sign commits with the Developer Certificate of Origin: `git commit -s`.
- Use clear PR titles and describe user-visible changes, risks, and validation performed.
- Security-sensitive workflow changes should pin reusable workflows or third-party actions to immutable refs.

For larger changes or unclear behavior, open an issue first at https://github.com/hivecommons/promptargs/issues.
