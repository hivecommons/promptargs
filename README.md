<p align="center">
  <img src="docs/assets/promptargs-logo.svg" alt="Promptargs" width="120" height="120">
</p>

# promptargs 🏴‍☠️

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

Template arguments for AI prompts.

You write a prompt with blanks (`{{like_this}}`), and promptargs fills them in.

```
Review {{file}} for {{focus}} issues.
```

becomes...

```
Review src/app.ts for security issues.
```

That's it. That's the whole idea.

Works as a **CLI** (a command you run in a terminal) and as a **skill**
(instructions your coding agent loads) in Claude Code, Copilot, Codex, Gemini CLI, Goose, and Bob.

---

## Install

Requires Node.js 22 or newer.

### CLI

```bash
npm install -g @hivecommons/promptargs
```

Or just run it without installing:

```bash
npx @hivecommons/promptargs help
```

### As an Agent Skill

promptargs ships an [Agent Skill](https://agentskills.io/specification) at [`skills/promptargs/SKILL.md`](skills/promptargs/SKILL.md), loaded by GitHub Copilot (CLI, cloud agent, VS Code agent mode), Claude Code, OpenAI Codex, and Gemini CLI.

**With the GitHub CLI** (2.90.0 or later):
```bash
gh skill install hivecommons/promptargs promptargs
```

**Manually:** first obtain a checkout, then run the copy command for your agent
from its top-level folder, where `skills/promptargs/` exists:

```bash
git clone https://github.com/hivecommons/promptargs.git
cd promptargs
```

Choose the relevant destination below (Codex and Gemini share a destination):

```bash
# Copilot
mkdir -p ~/.copilot/skills
cp -r skills/promptargs ~/.copilot/skills/

# Claude Code
mkdir -p ~/.claude/skills
cp -r skills/promptargs ~/.claude/skills/

# Codex and Gemini CLI (both read the shared ~/.agents/skills directory)
mkdir -p ~/.agents/skills
cp -r skills/promptargs ~/.agents/skills/
```

Use `.github/skills/`, `.claude/skills/` or `.agents/skills/` inside a project instead to share it with your team.

### As a Slash Command (other tools)

**Claude Code:**
```bash
mkdir -p ~/.claude/commands
curl -o ~/.claude/commands/promptargs.md \
  https://raw.githubusercontent.com/hivecommons/promptargs/v0.11.3/.claude/commands/promptargs.md
```

Goose and Bob load a skill only from a `SKILL.md` inside its own folder, so
these commands save the file as `promptargs/SKILL.md`:

**Goose:**
```bash
mkdir -p ~/.config/goose/skills/promptargs
curl -o ~/.config/goose/skills/promptargs/SKILL.md \
  https://raw.githubusercontent.com/hivecommons/promptargs/v0.11.3/.goose/agents/promptargs.md
```

**Bob (IBM):**
```bash
mkdir -p ~/.bob/skills/promptargs
curl -o ~/.bob/skills/promptargs/SKILL.md \
  https://raw.githubusercontent.com/hivecommons/promptargs/v0.11.3/.bob/skills/promptargs.md
```

---

## Quick Start (3 steps)

Open a terminal in the project folder where you want `.prompts/` to live.
These commands produce prompt text; they do not execute a code review or send
the text to an agent. Inspect the result, then choose whether to pass it to one.

### Step 1: Make some templates

```bash
promptargs init
```

This creates a `.prompts/` folder with 3 starter templates. You need write
access to the current directory to create `.prompts/`, or to `.prompts/` itself
if it already exists. See the [runbook](runbooks/template-not-found.md) if
`init` reports a permission error.

### Step 2: See what you have

```bash
promptargs list
```

```
Available templates:

  review
    vars: {{file}}  {{focus=correctness}}  {{tone=concise}}

  explain
    vars: {{file}}  {{style=simple}}  {{audience=junior developer}}

  fix
    vars: {{issue}}  {{file}}  {{expected}}  {{actual}}
```

### Step 3: Use a template

```bash
promptargs review --file=src/app.ts
```

```
Review src/app.ts for correctness issues.
Be concise in your feedback.
Focus on real bugs, not style nitpicks.
```

Variables with `=something` already have a default. Variables without one will ask you to fill them in.

For later reference, see [template locations and file restrictions](#where-templates-live),
[detected variables](#auto-magic-variables-), and
[privacy and diagnostics](#privacy--diagnostics). None is needed to expand this
first template, but review the privacy rules before using environment values
or sharing diagnostic output.

---

## How Blanks Work

Powered by [Mustache](https://mustache.github.io/) — a logic-less template language available in every major language.

A blank looks like this: `{{name}}`

A blank with a default looks like this: `{{name=hello}}` (promptargs extension)

Padding inside the braces is fine too — `{{ name }}` and `{{ name=hello }}` mean the same thing, and so does `{{ name = hello }}` (padding around `=` is not part of the default).

Names may use letters, digits, `_` and `-` (`{{file-name}}`).
For a first template, stick to plain blanks and comments.

<details>
<summary>Advanced reference: reserved names and unsupported Mustache features</summary>

Dotted names such as `{{repo.owner}}` are rejected with an error — use `{{repo_owner}}`; likewise any other tag Mustache would read as a variable whose name is not letters, digits, `_` and `-` (e.g. `{{code block}}`, `{{why?}}`) is rejected the same way instead of rendering empty (comments, sections, partials and triple-mustache tags are not affected); the switch names `no-interactive`, `cross`, `json`, `status` and `help` are also rejected, as they are reserved for CLI switches. Likewise, the template file names `help`, `env`, `ui`, `init`, `list` and `show` are reserved for the subcommands of the same name; such a template is listed as unreachable by `promptargs list` (and `show` warns), because the subcommand always wins.

A default may appear on any occurrence of a blank (`{{name}} … {{name=hello}}`); if two occurrences give different defaults, the first one wins.

That's the basics. Mustache comments (`{{! ignore me}}`) work as documented and are safe to use.

Mustache **sections** (`{{#flag}}...{{/flag}}`) and **partials** (`{{>name}}`) are parsed too, but aren't practically usable yet: promptargs only resolves plain `{{name}}` / `{{name=default}}` tags from `--flag=value`, auto-detected context, defaults, or interactive fill — a section's condition name is never filled this way (so its content is always dropped, or always kept for an inverted `{{^name}}` section), and partial content is never supplied, so `{{>name}}` always expands to nothing. Set-delimiter tags (`{{=<% %>=}}`) are rejected with an error because promptargs cannot track delimiter changes. Stick to plain blanks and comments; avoid sections and partials for now.

</details>

### Red means "you need to fill this in"

```bash
promptargs show review
```

Shows the template with **red** blanks (required) and **yellow** blanks (has a default).

---

## Fill Blanks Your Way

### From the command line

```bash
promptargs review --file=main.go --focus=security --tone=detailed
```

### Interactively (just run it, it asks you)

```bash
promptargs review
  file: main.go
```

Only `file` is asked for: `focus` and `tone` already have defaults, so they are filled in silently (override them with `--focus=...` / `--tone=...`).

### Inline (no template file needed)

```bash
promptargs "Explain {{thing}} to a {{audience=5-year-old}}" --thing=recursion
```

```
Explain recursion to a 5-year-old
```

---

## The Fun Part: Arrays! 🎰

Want to review 5 files? Don't run the command 5 times. Use a comma:

```bash
promptargs review --file=api.go,auth.go,db.go,cache.go,main.go
```

promptargs runs the template **once for each value** and prints each expanded result separated by `---`:

```
Review api.go for correctness issues.
Be concise in your feedback.
Focus on real bugs, not style nitpicks.
---
Review auth.go for correctness issues.
Be concise in your feedback.
Focus on real bugs, not style nitpicks.
---
Review db.go for correctness issues.
...
```

Status lines showing iteration progress go to stderr:

```
✅ review [1/5]: file=api.go  focus=correctness(default)  tone=concise(default)
✅ review [2/5]: file=auth.go  focus=correctness(default)  tone=concise(default)
...
```

### Three ways to pass arrays

| Syntax | What it does |
|--------|-------------|
| `--file=a.go,b.go,c.go` | Comma-separated list |
| `--expected="returns 200\, not 500"` | `\,` is a literal comma: one value, no fan-out |
| `--dir='C:\out\\,D:\out'` | `\\,` is a literal backslash then a separator: two values `C:\out\` and `D:\out` |
| `--file="src/*.go"` | Glob pattern (expands to matching files) |
| `--file="src/**/*.go"` | Recursive glob (`**` matches any depth) |
| `--file=@list.txt` | Reads one value per line from a file |

A directory the glob cannot read (e.g. missing permissions) is skipped: its files are left out of the expansion and one line goes to stderr naming how many directories were skipped (`resolver_glob_dir_unreadable` with a `count` and `error_class` under `PROMPTARGS_LOG=json`). Missing paths are ordinary non-matches and stay silent.

### Multiple arrays: zip vs cross-product

**Zip mode (default):** arrays pair up 1:1:

```bash
promptargs "Review {{file}} for {{focus}}" \
  --file=api.go,auth.go,db.go \
  --focus=security,perf,correctness
```

```
✅ inline [1/3]: file=api.go  focus=security
✅ inline [2/3]: file=auth.go  focus=perf
✅ inline [3/3]: file=db.go  focus=correctness
```

When arrays have different lengths, the number of runs is the length of the longest array, and shorter arrays repeat (cycle around):

```bash
promptargs "Review {{file}} for {{focus}}" \
  --file=api.go,auth.go,db.go \
  --focus=security
```

```
✅ inline [1/3]: file=api.go  focus=security
✅ inline [2/3]: file=auth.go  focus=security
✅ inline [3/3]: file=db.go  focus=security
```

Or with two unequal arrays:

```bash
promptargs "Review {{file}} for {{focus}}" \
  --file=a.go,b.go,c.go \
  --focus=x,y
```

```
✅ inline [1/3]: file=a.go  focus=x
✅ inline [2/3]: file=b.go  focus=y
✅ inline [3/3]: file=c.go  focus=x
```

**Cross-product mode (`--cross`):** every combination of every value:

```bash
promptargs "Review {{file}} for {{focus}}" \
  --file=api.go,auth.go,db.go \
  --focus=security,perf,correctness \
  --cross
```

```
✅ inline [1/9]: file=api.go  focus=security
✅ inline [2/9]: file=api.go  focus=perf
✅ inline [3/9]: file=api.go  focus=correctness
✅ inline [4/9]: file=auth.go  focus=security
✅ inline [5/9]: file=auth.go  focus=perf
✅ inline [6/9]: file=auth.go  focus=correctness
✅ inline [7/9]: file=db.go  focus=security
✅ inline [8/9]: file=db.go  focus=perf
✅ inline [9/9]: file=db.go  focus=correctness
```

3 files × 3 focuses = 9 runs. Use `--cross` when you want the full matrix.

---

## Where Templates Live

| Location | What it's for |
|----------|--------------|
| `.prompts/` | Your project's templates (commit these!) |
| `~/.prompts/` | Your personal templates (available everywhere) |

Project templates override personal ones with the same name.

Symlinked `*.md` entries are followed only when their real target is inside the same `.prompts/` directory (a sub-directory is fine); a symlink whose target escapes the directory is listed with an error and refused when run, so a cloned repo cannot make `promptargs` read files elsewhere on your machine. Symlinks to directories and dangling symlinks are skipped. The project `.prompts/` entry itself must be a real directory: if it is a symlink, it is refused with a diagnostic on stderr (`loader_dir_symlink` under `PROMPTARGS_LOG=json`) and no project templates are loaded (`~/.prompts/` is yours and may be a symlink).

---

## Auto-Magic Variables ✨

promptargs discovers variables from two sources:

Run `promptargs env` any time to preview exactly what's auto-detected in your current shell before you run a template:

```bash
promptargs env
```

### 1. Git context (always detected)

These variable names fill themselves automatically when you're in a git repo:

| Variable | Auto-fills with |
|----------|----------------|
| `{{branch}}` | Current git branch |
| `{{repo}}` | Repository name |
| `{{org}}` | GitHub org/user |
| `{{user}}` | Git config user name |
| `{{date}}` | Today's date |
| `{{diff}}` | Staged or unstaged diff |
| `{{pr}}` | Current PR number |

Three of these need more than a git repo:

- `{{repo}}` and `{{org}}` are read from the `origin` remote only. A remote with any other name is ignored.
- `{{pr}}` comes from `gh pr view`, so it needs the [GitHub CLI](https://cli.github.com/) installed and signed in (`gh auth login`), and a pull request for the current branch.
- `git` and `gh` must be resolvable through an absolute `PATH` entry. Since 0.11.3 every detector above looks them up in the absolute entries of `PATH` only — relative and empty entries, and on Windows the working directory, are never searched — so a tool reachable only that way counts as not installed. See the [wrong-values runbook](runbooks/wrong-values.md) for the silent symptom.

When one of these is missing, promptargs prints no warning: `promptargs env` shows the variable as `(not detected)`, and a template uses its default or prompts you. With `--no-interactive` and no default, the run fails with `Missing value for {{pr}}` (or `{{repo}}`, `{{org}}`). Pass the value as a flag, such as `--pr=123`, to skip detection.

### 2. Terminal environment (env vars)

Environment variables in your terminal fill template variables of the same name, except the credential exclusions at the end of this section:

```bash
# If your terminal has AWS_REGION and NODE_ENV set:
promptargs "Deploy to {{AWS_REGION}} in {{NODE_ENV}} mode"
```

In the **Builder UI** (`promptargs ui`), click "Show terminal env" to see all available env vars from your shell. Click any one to insert it at the cursor.

Common useful env vars: `NODE_ENV`, `AWS_REGION`, `CI`, `USER`, `EDITOR`, `PATH`, `SHELL`.

Credential-looking names are intentionally **excluded** from auto-detection: anything containing `TOKEN`, `SECRET`, `PASSWORD`/`PASSWD`/`PASSPHRASE`, `CREDENTIAL`/`CREDENTIALS`/`CREDS`, `API_KEY`/`ACCESS_KEY`/`PRIVATE_KEY`, `BEARER`, `COOKIE`, `WEBHOOK`, `JWT`, `HMAC`, `OAUTH`, `AUTHORIZATION`/`AUTHORISATION`, `CONNECTION_STRING`, or the `_`-delimited words `AUTH`, `KEY`/`KEYS`, `PWD`, `PAT`, `PASS`, `DSN` (so `GITHUB_TOKEN`, `SIGNING_KEY`, `MYSQL_PWD`, `GITHUB_PAT`, `SLACK_WEBHOOK_URL` and `HTTP_AUTHORIZATION` are all refused, while `PATH`, `PWD`, `KEYBOARD`, `AUTHOR` and `AUTHORIZED_USERS_FILE` still work). Credential-**shaped** values are excluded whatever the name: URLs with a password in them (`postgres://user:pass@host/db`), PEM blocks, JWTs, and well-known token prefixes (`ghp_`, `github_pat_`, `glpat-`, `sk-`, `xoxb-`, `AKIA…`, `npm_…`, `hf_`, `pypi-`, `dop_v1_`, `lin_api_`, `shpat_`, `SG.`, `dapi`, `glc_`, `ya29.`, …). A repo-controlled template can therefore never expand `{{GITHUB_TOKEN}}` or `{{DATABASE_URL}}` into a secret, even though an explicit `--flag=value` can still pass any value you choose. This also applies to the Builder UI's "Show terminal env" list.

### Priority

You can always override any auto-detected value with a flag. The order is:

1. `--flag=value` (explicit, always wins)
2. Auto-detect from environment (git context and terminal env vars)
3. Template default (`{{name=fallback}}`)
4. Interactive prompt — only for variables still unfilled, and only without `--no-interactive`

A variable that auto-detects or has a default is never prompted for; pass `--name=value` to override it.

---

## Output Formats

### Plain text (default)

```bash
promptargs review --file=main.go
```

### JSON

```bash
promptargs review --file=main.go --json
```

### Status line (for IDE integration)

```bash
promptargs review --file=main.go --status
```

```
✅ review: file=main.go  focus=correctness(default)  tone=concise(default)
```

When a value expands to multiple iterations:

```bash
promptargs review --file=a.go,b.go,c.go --status
```

```
✅ review [1/3]: file=a.go  focus=correctness(default)  tone=concise(default)
```

---

## Builder UI

Don't want to memorize flags? Open the visual builder:

```bash
promptargs ui
```

Opens a browser at `http://localhost:3700/?t=<token>` — the token is random per run and printed at startup — with:

- **Preset examples** — 8 clickable templates (review, explain, fix, test, migrate, security, docs, refactor)
- **Template editor** — type your template, variables auto-populate below
- **Variable table** — set values, arrays (comma-separated), and sources (manual, glob, @file)
- **Environment panel** — git context vars + all terminal env vars, click any to insert `{{var}}` at cursor
- **Mustache cheatsheet** — collapsible syntax reference for template features
- **Zip / Cross toggle** — switch array iteration mode
- **Live preview** — see expanded output update as you type
- **CLI command** — copy the generated command with one click

Use `--port=N` if 3700 is taken, or `--port=0` to let the OS pick a free port:

```bash
promptargs ui --port=4000
promptargs ui --port=0
```

---

## Privacy & Diagnostics

promptargs does not collect or export telemetry. There is no telemetry SDK, metrics endpoint, or observability backend configured anywhere in this package — nothing you run ever phones home.

All runtime diagnostics are human-readable console output (CLI status/errors, UI startup/port messages). The **Builder UI** (`promptargs ui`) binds to loopback only (`127.0.0.1`), rejects requests with a non-local `Host` header, and only serves the page to a client presenting the random per-run token in the URL it prints at startup, so the page — including the auto-detected Git and terminal environment values it embeds (see [Auto-Magic Variables](#auto-magic-variables-)) — is never reachable from other machines on your network, nor from other accounts sharing the same machine's loopback interface.

**Opt-in structured diagnostics:** set `PROMPTARGS_LOG=json` to make diagnostics (CLI errors and iteration progress, UI Host and token rejections, asset failures, unreadable or symlinked prompts directories, a count of skipped dangling or non-file template entries, a count of directories a glob value could not read, a `git` or `gh` auto-detection that timed out or overflowed, a `git` or `gh` that was found but cannot be started, templates shadowed by a subcommand, one line per UI request that passes the Host and token checks (rejected requests are counted only by the one-shot rejection events and the shutdown totals, so their line volume cannot be driven up by another local process), and the UI rejection totals when the server stops, including on Ctrl+C or SIGTERM) print as JSON lines on stderr with a fixed field set: `event`, plus `status`, `duration_ms`, `error_class` (`usage`, `not_found`, `io`, `port_in_use`, `unknown`), `count`, `current`, `total`, `var` where relevant. Template contents, argument values, paths and error messages are never logged. Only the exact value `json` enables structured diagnostics; any other non-empty value (for example `JSON`, `1` or `true`) is ignored, with one warning line on stderr naming the ignored value. When unset, output is unchanged. Nothing is sent over the network.

If observability is ever added in the future, it will be explicit opt-in, bounded to local diagnostics, and will exclude environment values, template/prompt content, file paths, diffs, and user identifiers. No network exporter will be added unless you explicitly configure a backend yourself.

**gh auto-detection timeout:** `{{pr}}` runs `gh pr view`, the only network call on the startup path, under a timeout so a stalled `gh` (hung proxy, expired auth) cannot hang startup: `gh` is given 5 seconds. Set `PROMPTARGS_GH_TIMEOUT_MS` to a positive integer in milliseconds to change the bound; when it is unset or holds anything else, the 5-second default applies. There is no upper bound — a value above the default is your own choice to wait longer — and the timeout never applies to the `git` detectors.

---

## Use as a Library

The package also exports its building blocks as an ES module (Node.js 22+). Install it first with `npm install @hivecommons/promptargs`.

```js
import { parseVars, expand } from '@hivecommons/promptargs';

const template = 'Review {{file}} for {{focus=correctness}} issues.';

parseVars(template);
// [{ name: 'file', ... }, { name: 'focus', defaultValue: 'correctness', ... }]

expand(template, { file: 'src/app.ts', focus: 'security' });
// 'Review src/app.ts for security issues.'

expand(template, { file: 'src/app.ts' });
// 'Review src/app.ts for correctness issues.'  (defaults fill missing values)
```

Variables with no value and no default are left as `{{name}}` in the output. Other exports: `autodetect`, `autodetectAll`, `AUTODETECT_VARS`, `loadTemplates`, `findTemplate`, `resolve` and `renderStatus`.

---

## Write Your Own Template

Create a file in `.prompts/` with any name ending in `.md`:

**.prompts/buddy.md**
```
Hey {{name=buddy}}! Can you help me understand {{topic}}?
I learn best with {{style=examples and analogies}}.
```

Now use it:

```bash
promptargs buddy --topic="async/await"
```

```
Hey buddy! Can you help me understand async/await?
I learn best with examples and analogies.
```

---

## Use with AI Coding Tools

### Pipe to any CLI

promptargs works with any AI tool that accepts piped input:

```bash
# Claude
promptargs review --file=src/main.ts --no-interactive | claude -p "do this review"

# Goose
promptargs review --file=src/main.ts --no-interactive | goose run

# Codex (piped text is context, the argument is the instruction)
promptargs review --file=src/main.ts --no-interactive | codex exec "do this review"

# Gemini CLI
promptargs review --file=src/main.ts --no-interactive | gemini -p "do this review"

# Copilot CLI (needs the standalone `copilot` CLI, installed and signed in)
copilot -p "$(promptargs review --file=src/main.ts --no-interactive)"
```

### As a skill inside your AI tool

If you installed the skill (see [Install](#as-an-agent-skill)), use it directly inside your session:

**Claude Code:**
```
/promptargs review --file=src/api.ts
```

**Goose / Bob:** The skill is automatically available after install — ask your agent to "use promptargs" or run a template.

**Copilot:** Installed skills load automatically; ask Copilot to use promptargs.

**Codex:** Type `$promptargs` (or pick it from `/skills`), or ask Codex to use promptargs.

**Gemini CLI:** Ask Gemini to use promptargs; it activates the skill after you approve the consent prompt. `/skills list` shows it is installed.

---

## Cheat Sheet

| Command | What it does |
|---------|-------------|
| `promptargs ui` | Open the visual builder in your browser |
| `promptargs init` | Create `.prompts/` with examples |
| `promptargs list` | Show all available templates |
| `promptargs show review` | Preview template with highlighted blanks |
| `promptargs review --file=x` | Run template with flags |
| `promptargs review` | Run template interactively |
| `promptargs "inline {{var}}"` | Use inline template |
| `promptargs env` | Show auto-detected variable values |
| `--no-interactive` | Skip questions, use defaults only |
| `--cross` | Cross-product mode (all combinations) |
| `--json` | Output as JSON |
| `--status` | Output status line only (never prompts; implies `--no-interactive`) |
| `... \| claude -p "do this"` | Pipe to Claude |
| `... \| goose run` | Pipe to Goose |
| `... \| codex exec "do this"` | Pipe to Codex |
| `... \| gemini -p "do this"` | Pipe to Gemini CLI |

The switch names `no-interactive`, `cross`, `json`, `status` and `help` are reserved and cannot be used as template variable names. Switches take no value: `--json=false` is rejected with a usage error. A flag that names no blank in the template (e.g. a typo like `--fiel=x`) is also an error. So is a blank left unfilled under `--no-interactive` or piped stdin: `promptargs` exits 1 with `Missing value for {{name}}: ...` rather than printing the raw placeholder.

---

## Contributing & Community

promptargs is part of [Hive Commons](https://hivecommons.dev), a family of tools for working with AI agents.

- Want to contribute? See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks, and pull request guidelines.
- Curious where this is headed? See [ROADMAP.md](ROADMAP.md) for the proposed 1.0 criteria, the host support matrix, and the non-goals.
- Found a bug or have an idea? Open an [issue](https://github.com/hivecommons/promptargs/issues).
- Have a question? Ask on [Discord](https://hivecommons.dev/discord), or watch the hive live on [Twitch](https://www.twitch.tv/hivecommons).
- Want to talk to the maintainers live? Join the biweekly [Hive Commons community meeting](https://docs.hivecommons.dev/docs/community/meetings).
- Reporting a security vulnerability? Follow [SECURITY.md](SECURITY.md) to report it privately, not through public issues.
- Please follow the [Hive Commons Code of Conduct](https://github.com/hivecommons/.github/blob/main/CODE_OF_CONDUCT.md).

---

## License

Apache-2.0

Pirate flag icon: [Twemoji](https://github.com/twitter/twemoji), [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/).
