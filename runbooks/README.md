# Runbooks

Start here when something is wrong with a promptargs release or a user's promptargs command.

| Symptom | Runbook |
| --- | --- |
| A release failed to publish, or a published version must be withdrawn or superseded | [release-rollback.md](release-rollback.md) |
| A published version is broken for users, or an incident needs a postmortem | [incident-response.md](incident-response.md) |
| `promptargs ui` exits at startup, prints no URL, or the page answers `Forbidden` | [ui-wont-start.md](ui-wont-start.md) |
| `Template "<name>" not found.`, a template is missing from `promptargs list`, or the wrong one runs | [template-not-found.md](template-not-found.md) |
| `promptargs init` reports `EACCES` while creating `.prompts/` or writing a starter template | [template-not-found.md](template-not-found.md) |
| A run succeeds but the prompt holds a literal pattern or `@name`, files are missing, or the run count is wrong | [wrong-values.md](wrong-values.md) |
| The mutation nightly failed or timed out, or its tracking issue is open | [mutation-nightly-failed.md](mutation-nightly-failed.md) |
| The required-checks drift nightly failed, or its `Required checks drifted on main` tracking issue is open | [required-checks-drift.md](required-checks-drift.md) |
