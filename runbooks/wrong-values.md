# A run has the wrong values or the wrong number of runs

Use this runbook when `promptargs <template>` succeeds but the prompt is wrong: it holds a pattern or `@name` where file names belong, files are missing, or there are more or fewer runs than expected. Everything here happens on the user's machine.

Exit status 0 does not mean a `--var` value expanded. Ask the reporter for the command line, the directory they ran it from, and the stderr output of a re-run with `PROMPTARGS_LOG=json` set. Adding `--status` shows the first value and the run count (`[1/N]`) without printing the prompt.

Check the reporter's version first (`npm ls -g @hivecommons/promptargs` for a global install; there is no `--version` flag). `promptargs` 0.11.2 and earlier do not report `resolver_glob_dir_unreadable` or `autodetect_failed`, so on those versions the absence of either message rules nothing out: check the permissions of the directories the glob crosses, and pass auto-detected values as flags.

| Symptom | `event` | Cause | Fix |
| --- | --- | --- | --- |
| The prompt holds the pattern itself, such as `src/*.gp` | none | The glob matched nothing, so it is used as literal text. Relative patterns start at the current working directory | Correct the pattern, or `cd` to the directory it is relative to |
| The prompt holds `[...]` or `{...}` text | none, or `cli_iteration` if a comma split it into several runs | Only `*`, `?` and `**` are glob syntax. `[ab]` is literal, and `{go,ts}` is split at the comma | List the patterns separately: `--file="src/*.go,src/*.ts"` |
| The prompt holds `@list.txt` | none | No file of that name exists relative to the current working directory, so the text is used as is | Correct the path after `@` |
| Files are missing and stderr says `glob value skipped N unreadable directory` (or `directories`) | `resolver_glob_dir_unreadable` (`error_class` `io`) | A directory the glob crosses cannot be read. The run still exits 0 | Fix the permissions, or narrow the pattern so it does not cross that directory |
| `{{pr}}`, `{{diff}}` or another auto-detected blank holds its default or the unstaged diff, and stderr says `auto-detection with gh` (or `git`) `for {{<var>}} failed` | `autodetect_failed` (`status` `gh` or `git`, `var` naming the blank, `error_class` `io`) | The command timed out (`gh` is given 5 seconds by default; `PROMPTARGS_GH_TIMEOUT_MS` overrides it) or its output was too large. The run still exits 0 | Fix the `gh` connection or login, or pass the blank named by `var` as a flag, such as `--pr=123` |
| `{{branch}}`, `{{repo}}`, `{{org}}`, `{{diff}}`, `{{user}}` or `{{pr}}` holds its default, and stderr says `git was found but cannot be started` (or `gh`) | `tool_unstartable` (`status` `git` or `gh`, `error_class` `unknown`) | On Windows the resolved tool is a `.cmd` or `.bat` shim that cannot be started safely: its path contains `%` or `"`, or `cmd.exe` cannot be found. The run still exits 0 | Install the tool as an `.exe`, or move the shim to a path without `%` or `"`, or pass the value as a flag, such as `--branch=main` |
| `{{branch}}`, `{{repo}}`, `{{org}}`, `{{diff}}`, `{{user}}` or `{{pr}}` holds its default, with nothing on stderr | none | 0.11.3 and later look for `git` and `gh` only in the absolute `PATH` entries. If the tool is reachable only through a relative or empty entry (or, on Windows, the working directory), it counts as not installed. Confirm with `command -v git` (or `gh`): on an affected machine it prints a relative path, and `promptargs env` shows the blank as `(not detected)`. If the path is absolute and stderr shows no message, check the other silent causes: not in a repository, no `origin` remote, no pull request for the branch, or `gh` not signed in | Put the tool's directory on `PATH` as an absolute path, or pass the value as a flag, such as `--branch=main` |
| Hidden files are missing, with nothing on stderr | none | `*` and `?` skip names starting with `.`, and `**` skips hidden files and directories | Name the dot in the pattern, such as `.github/*.yml` |
| A template default such as `{{file=src/*.go}}` is not expanded | none | Only flag values and typed answers are expanded, not defaults | Pass `--file="src/*.go"` |
| `Unexpected argument: <path>` and exit code 1 | `cli_error` (`error_class` `usage`) | An unquoted glob after `--file ` was expanded by the shell into several arguments | Quote it: `--file="src/*.go"` |
| A value appears in more than one run | `cli_iteration` | By default arrays are zipped and the shorter one repeats | Pass `--cross` for every combination, or give lists of equal length |

A script that must not send a half-filled prompt has to check stderr and the run count, not only the exit status.

## Do not

- Do not ask the reporter to paste the expanded prompt or their list file into the issue. Both can hold private content and paths.
