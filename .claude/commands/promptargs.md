---
name: promptargs
description: Run prompt templates with variable substitution — fill blanks, iterate arrays
---

# promptargs — Template arguments for AI prompts

Use this skill when the user wants to:
- Run a prompt template with variable substitution
- List or preview available templates
- Create new templates
- Iterate a prompt over multiple files or values

## How to use

### Run a template

```bash
promptargs <template> --var=value --no-interactive
```

Example:
```bash
promptargs review --file=src/main.ts --focus=security --no-interactive
```

### Run with array iteration

Comma-separated values run the template once per value:
```bash
promptargs review --file=api.go,auth.go,db.go --no-interactive
```

Cross-product mode (all combinations):
```bash
promptargs review --file=api.go,auth.go,db.go --focus=security,perf --cross --no-interactive
```

Other array formats:
- `--file=@list.txt` — one value per line from a file
- `--file="src/*.go"` — glob expansion

### Inline template (no file needed)

```bash
promptargs "Explain {{concept}} to a {{audience=beginner}}" --concept=recursion --no-interactive
```

### List templates

```bash
promptargs list
```

### Preview a template

```bash
promptargs show review
```

### Create starter templates

```bash
promptargs init
```

Creates `.prompts/` with review, explain, and fix templates.

## Template syntax

- `{{variable}}` — required blank, must be filled
- `{{variable=default}}` — blank with a default value

Templates are `.md` files in `.prompts/` (project) or `~/.prompts/` (user).

## Auto-detected variables

These fill automatically from git context if not provided:
- `{{branch}}` — current git branch
- `{{repo}}` — repository name
- `{{org}}` — GitHub org/user
- `{{user}}` — git config user name
- `{{date}}` — today's date
- `{{diff}}` — staged or unstaged diff
- `{{pr}}` — current PR number

## Integration with Claude

Pipe output directly to Claude:
```bash
promptargs review --file=src/main.ts --no-interactive | claude -p "do this"
```

Or use the expanded prompt as context for the current conversation — read the output and act on it directly.

## Status line

Run `promptargs env` first to show auto-detected variable values.

After running a template with `--status`, show the fill state:
```bash
promptargs review --file=main.go --status
```

Output: `✅ review: file=main.go  focus=correctness(default)  tone=concise(default)`

## When invoked as /promptargs

When the user types `/promptargs`, ALWAYS start by running `promptargs env` and displaying the auto-detected variable values. This is mandatory — the user must always see what values promptargs already knows before any template expansion.

### Step 1: ALWAYS show env vars first

Run `promptargs env` and display the output. Example:

```
Auto-detected variables:

  {{branch}} = feat/auth-refactor
  {{repo}} = my-project
  {{org}} = hivecommons
  {{diff}} = (not detected)
  {{pr}} = (not detected)
  {{user}} = Andy Anderson
  {{date}} = 2026-07-02
```

### Step 2: Then handle the command

- `/promptargs` (no args) — after showing env, run `promptargs list` to show available templates
- `/promptargs review --file=src/api.ts` — after showing env, show status line (`--status`), then run the template and perform the review
- `/promptargs list` — after showing env, list templates
- `/promptargs init` — create starter templates
- `/promptargs env` — just show env (already done in step 1)

## Pitfalls

- A blank with no value and no default is a usage error under `--no-interactive` (or piped stdin): the run exits 1 with `Missing value for {{name}}`. Pass `--name=value`, give it a default, or check with `promptargs show <template>` or `--status`.
- A comma in a value fans the run out into one run per value; escape it as `\,` to keep it in a single value (`--expected="returns 200\, not 500"`), and double the backslash (`\\,`) to end a value with a backslash before the separator comma. Escaping applies to flag values, interactive answers and `@file` lines alike.
