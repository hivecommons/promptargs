# A template is not found or not listed

Use this runbook when a user reports `Template "<name>" not found.`, when a template is missing from `promptargs list`, or when `promptargs` runs a different template than they expected. Everything here happens on the user's machine. Templates are loaded from exactly two places: `.prompts/` in the current working directory (project) and `~/.prompts/` (user).

Ask the reporter for the output of `promptargs list` run from the same directory, and for a re-run with `PROMPTARGS_LOG=json` set. Where a cause has an `event`, the row below names it as it appears in stderr. With `PROMPTARGS_LOG=json` set, each message is replaced by its JSON line, so take the symptom from the first run and the `event` from the second. A missing template and an unreadable one both log `cli_error` with `error_class` `usage`; tell them apart with `promptargs list`.

| Symptom | `event` | Cause | Fix |
| --- | --- | --- | --- |
| `Template "<name>" not found.` and the template is absent from `promptargs list` | `cli_error` (`error_class` `usage`) | Run from a subdirectory or another checkout. The project directory is `.prompts/` in the current working directory only and is not searched for upward | `cd` to the directory that holds `.prompts/`, or copy the template to `~/.prompts/` |
| Same, and the file is in the right `.prompts/` | `cli_error` (`error_class` `usage`) | The file does not end in `.md`, or the name differs from the file name without `.md` (the match is case-sensitive) | Rename the file to `<name>.md` |
| Same, and the file is a symlink or a directory named `<name>.md` | `cli_error` (`error_class` `usage`) | Dangling symlinks, symlinks to directories and directories ending in `.md` are skipped without a message. With `PROMPTARGS_LOG=json` set, a `loader_entries_skipped` line with a `count` comes before the error; its `status` is `project` for `.prompts/` or `user` for `~/.prompts/` | Point the link at an existing file inside the same `.prompts/`, or replace the `<name>.md` directory with a file |
| `promptargs: <dir> is a symlink; the project .prompts directory must be a real directory`, and no project templates load | `loader_dir_symlink` | The project `.prompts/` is itself a symlink, which is refused so a cloned repo cannot redirect it | Replace the link with a real directory. `~/.prompts/` may stay a symlink |
| `promptargs: cannot stat`, `cannot read` or `cannot resolve <dir>`, and no templates load from that directory | `loader_dir_unreadable` (`error_class` `io`, `not_found`, `unknown`) | The directory is unreadable (permissions), is a file rather than a directory, or vanished while loading | Fix the permissions, or move the file and run `promptargs init` |
| `.prompts/` exists but `promptargs list` shows none or only some of `review.md`, `explain.md`, `fix.md` after an interrupted first `init` (Ctrl+C, crash, full disk) | none | A first `promptargs init` was killed between creating `.prompts/` and writing the three example templates, leaving a partial directory the old init refused to touch | Re-run `promptargs init`: it writes only the missing example templates and leaves every existing file untouched |
| Listed with `(error: could not be read: ...)`, and running it exits 1 | `cli_error` (`error_class` `usage`) | The file is unreadable, or it is a symlink whose target is outside `.prompts/` | Fix the permissions, or move the target inside `.prompts/`. Do not suggest relaxing the escape check |
| Listed with `(unreachable: name collides with the "<name>" subcommand; rename the file)` | `cli_subcommand_collision` (from `promptargs show <name>`) | The template is named after a subcommand such as `list` or `ui` | Rename the file |
| The wrong template text runs | none | A project template overrides a user template with the same name | Rename one of them. `promptargs list` marks user templates with `(user)` |

If none of these rows fit and a fresh install in an empty directory with `promptargs init` also fails, treat it as a broken release (see [incident-response.md](incident-response.md)).

## Do not

- Do not ask the reporter to paste template contents into the issue. They can hold private prompts. The `PROMPTARGS_LOG=json` output never includes contents, argument values or paths.
