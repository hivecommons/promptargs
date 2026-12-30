# Mutation nightly failed or timed out

`.github/workflows/mutation.yml` runs Stryker over the whole tree every night. It is advisory and never blocks a merge, but a red nightly means `reports/stryker-incremental.json` was not refreshed, so pull request mutation runs lose their incremental seed. The failed run opens (or comments on) an issue titled `Mutation nightly failed`; a later green nightly closes it.

## Check

1. Open the run linked from the issue and read the "Stryker (nightly, whole tree)" step. The final progress line shows elapsed time and tested mutants.
2. If the step was cancelled at its `timeout-minutes` budget, the run produced no report and the "Report missing nightly mutation report" step turned the run red. Compare the elapsed time with previous nights: it grows with the mutant count and the per-mutant test time.
3. If the step crashed earlier, the log shows the Stryker error. Download the `mutation-report` artifact if one was uploaded.

## Act

- Timed out: GitHub-hosted jobs are capped at 360 minutes, so the budget cannot grow much further. Reduce the per-mutant cost or the nightly scope (for example, rotate file subsets across nights) in `stryker.config.json` and `mutation.yml`. `commandRunner.command` runs once per tested mutant, so keep anything that does not depend on the active mutant, such as the compile, in `buildCommand`, which runs once.
- Crashed: fix the cause, then re-run with `workflow_dispatch`.
- Keep the "Report missing nightly mutation report" gate: it is the loud signal for a run that produced nothing.
