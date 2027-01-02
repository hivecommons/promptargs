# promptargs Roadmap

promptargs is pre-1.0 (see [Releases](https://github.com/hivecommons/promptargs/releases) for the current version). This page states what a 1.0 would require, which agent hosts are supported at which level, and what is deliberately out of scope (#624). It sets no dates. The criteria below are a proposed bar, not a commitment: they are a maintainer call, so until they are ratified or amended, treat them as the working proposal that triage decisions are checked against.

---

## 1.0 exit criteria

Proposed, in verifiable terms. Items marked *enforced today* are already CI gates.

- **Tests, build, smoke test**: `npm run lint`, `npm run build` and `npm test` pass on every PR across the Node 22/24/26 × ubuntu/macOS matrix, the committed `dist/` mirror stays in sync with `src/`, and the CLI smoke test (`node dist/cli.js help`, `env`, an inline run and an array run) passes (*enforced today*).
- **Coverage gate**: `npm run test:coverage` holds at its thresholds — 98% lines, 96% branches, 100% functions (*enforced today* on the Node ≥ 22.8 matrix legs).
- **Docs and skill drift suite**: the tests that pin the README, `skills/promptargs/SKILL.md`, the per-tool skill copies, the runbooks and CONTRIBUTING.md to the CLI surface keep passing (*enforced today*), so a release cannot document a flag the CLI rejects, an install path that does not exist, or a skill command that hangs an agent session.
- **Template syntax stability**: the grammar a template can rely on — `{{name}}` and `{{name=default}}` blanks (names of letters, digits, `_` and `-`; padding inside braces; a default allowed on any occurrence, first one winning), Mustache comments, the value syntax (comma-separated lists, `\,` and `\\,` escapes, globs, `@file`), and zip vs `--cross` iteration — is documented in the README and pinned by tests. From 1.0 it changes only in a breaking way with a major version bump. Mustache sections, partials and set-delimiter tags are not on the path to 1.0: they stay as they are today (parsed but never filled, or rejected with an error) and documented as such.
- **Exit codes**: today the CLI exits 0 on success and 1 on every failure — usage errors, unknown flags, an unfilled blank under `--no-interactive`, a template not found. Proposal: 1.0 pins exactly that contract, documents it in the README and pins it with a test, so scripts and skills can rely on *non-zero means no text was produced*. A finer-grained exit-code scheme (usage vs not-found vs missing value) would be an additive change after 1.0, not a requirement for it.
- **Skill install paths**: every documented install destination stays valid and test-pinned — the canonical skill at `skills/promptargs/SKILL.md` (installed to `~/.copilot/skills/`, `~/.claude/skills/` or the shared `~/.agents/skills/`, or via `gh skill install`), the per-tool copies (`.claude/commands/promptargs.md`, `.goose/agents/promptargs.md`, `.bob/skills/promptargs.md`), and the project-scoped `.github/skills/`, `.claude/skills/` and `.agents/skills/` variants — with raw file URLs pinned to release tags, never a branch (*enforced today*: the drift suite runs every command the skill documents against the built CLI and checks every file the install snippets reference exists).
- **Library surface**: the ES-module exports (`parseVars`, `expand`, `autodetect`, `autodetectAll`, `AUTODETECT_VARS`, `loadTemplates`, `findTemplate`, `resolve`, `renderStatus`) are documented in the README and change in a breaking way only with a major version bump.
- **Mutation signal**: the advisory mutation report keeps running (PR-scoped and nightly). A floor on the nightly whole-tree score may be set the same way the coverage thresholds were — once enough healthy nightlies establish a stable baseline — and is not a 1.0 blocker until that baseline exists.
- **Release hygiene**: every release ships through the version-bump and auto-release workflows, with `changelog.d/` fragments rendered into the release notes (*enforced today*).
- **Open correctness issues**: no open issue reporting a wrong expansion, a lost or extra run, or a value filled from the wrong source. A bug in the documented template-run path blocks 1.0; a missing feature does not.

### Adoption scope

1.0 measures engineering quality, not audience: no download, star or usage milestone is an exit criterion. promptargs is published for anyone who fills blanks in prompts, and 1.0 waits only on the bar above.

---

## Supported-host matrix

promptargs ships as a CLI and as an Agent Skill. Any tool that accepts piped input works with the CLI (see "Pipe to any CLI" in the README); that path is host-agnostic and always available. Skill support per host is derived from what this repository tests and documents today:

| Host | Level | Install source | Evidence |
|------|-------|----------------|----------|
| GitHub Copilot (CLI, cloud agent, VS Code agent mode) | First-class | Canonical `skills/promptargs/SKILL.md` → `~/.copilot/skills/`, or `gh skill install` | README documents install and in-session use; `.github/copilot-instructions.md` ships for sessions inside this repository |
| Claude Code | First-class | Canonical skill → `~/.claude/skills/`, plus a slash-command copy → `~/.claude/commands/promptargs.md` | README documents `/promptargs` in-session use; both the skill and the slash-command copy are pinned by the drift suite |
| OpenAI Codex | First-class | Canonical skill → shared `~/.agents/skills/` | README documents `$promptargs` and `/skills` |
| Gemini CLI | First-class | Canonical skill → shared `~/.agents/skills/` | README documents the consent prompt and `/skills list` |
| Goose | Best-effort | Hand-maintained copy `.goose/agents/promptargs.md` → `~/.config/goose/skills/promptargs/SKILL.md` | Copy is pinned for `--no-interactive` and the two documented pitfalls, but it is a second file that can drift from the canonical skill |
| Bob (IBM) | Best-effort | Hand-maintained copy `.bob/skills/promptargs.md` → `~/.bob/skills/promptargs/SKILL.md` | Same pinning as Goose; neither host's skill discovery is verified here |

Levels meaning:

- **First-class**: the host consumes the canonical, spec-validated `skills/promptargs/SKILL.md`, and every command that file documents is executed against the built CLI in CI, so regressions in the documented skill surface are expected to be caught here.
- **Best-effort**: the host consumes a hand-maintained per-tool copy. The copy is pinned for the always-on switch and the known pitfalls, but it is a separate document that can drift from the canonical skill, and the host's own discovery behaviour is not verified in this repository. Bug reports are welcome; fixes are reviewed like any other PR.

No host's loading behaviour is verified end to end in CI — that would require running the host itself. The levels above describe what this repository guarantees about the artifact each host loads, not the host's behaviour.

Promoting a host to first-class means pointing its install path at the canonical skill (or adding a test that keeps the per-tool copy in lockstep with `SKILL.md`) and updating this table in the same PR.

---

## Non-goals

- **Executing prompts or driving agents.** promptargs produces text; it never runs the review, sends output to a model, or opens an agent session. You inspect the result and pipe it yourself.
- **A full Mustache engine.** Sections, partials and set-delimiter tags stay out of scope — parsed but never filled, or rejected with an error, as documented today. 1.0 does not add them.
- **Telemetry.** No metrics, no exporter, no network diagnostics. Diagnostics stay local, opt-in (`PROMPTARGS_LOG=json`) and stderr-only.
- **New network calls in auto-detection.** `gh pr view` (for `{{pr}}`, under a timeout) remains the only one; every other detector is a local git, `gh` or environment read.
- **Filling credential-shaped values.** Auto-detection refuses credential-looking names and values, and that exclusion only grows. An explicit `--flag=value` can still pass any value — that is a choice you make, not auto-detection.
