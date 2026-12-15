# CI cost estimate — GitHub Actions

Date: 2026-12-15
Workflow: `.github/workflows/ci.yml`

## Why this shape is cheap

- One Linux job (`ubuntu-latest`, the cheapest runner) on one Node version (`22`), with no
  matrix, no Windows/macOS runners, no deploy, no secrets, no artifact upload, and no cache
  action (the repo has no dependencies to cache).
- Actions on a private repository draw on the account's included monthly minutes. Billable
  minutes round up per job, so combining the steps into a single job minimizes rounding.
- Triggers are only `push` to `main` and `pull_request` targeting `main`. Concurrency
  (`cancel-in-progress: true`) cancels superseded runs on the same ref.
- `timeout-minutes: 15` caps a hung job.
- Job env carries only the neutral git identity (`ci` / `ci@example.invalid`) needed by tests
  that create temporary commits. `CI: "true"` is set on the test step. No `HOME` or
  `XDG_CONFIG_HOME` variables are set or overridden, so the runner uses its clean environment.

## Measured and estimated cost

- Measured locally on a many-core machine: about **89 s wall time** and about **7 min CPU**
  for the full `node --test` suite. (A verification run in this worktree on 2026-12-15 took
  41.7 s wall and about 8.2 min CPU, 2775/2775 tests passing.)
- Estimated on a GitHub 2-core Linux runner: about **4 to 6 minutes** per run (test suite
  wall time plus checkout/setup overhead).
- With the GitHub Free allowance of **2,000 minutes/month** (unverified: the operator should
  read the actual included-minutes figure under GitHub Settings → Billing), 4–6 minutes per
  run gives roughly **400 runs per month**. Each push to `main` and each PR update to `main`
  is one run; cancelled superseded runs still consume some elapsed time.

## What to change to cut cost further

1. Drop one trigger: run only on `pull_request` to `main` (or only on `push` to `main` after
   merge) if both sides of a change do not need a check.
2. Add `paths` / `paths-ignore` filters so doc-only or report-only changes (e.g. `tasks/**`,
   `*.md`) do not start the full suite.
3. Reduce test wall time / CPU: the suite is CPU-heavy (~7 min CPU in ~90 s wall). Making the
   slowest tests faster or skipping redundant work lowers runner minutes per run.
4. Lower `timeout-minutes` (e.g. `10`) to bound worst-case spend, while leaving headroom above
   the normal 4–6 minute runtime.
5. Keep the single-job design: splitting into multiple parallel jobs would add per-job minute
   rounding and likely cost more, not less.
6. If the repository ever becomes public, standard GitHub-hosted Linux minutes are free; while
   private, the account allowance applies.

## Environment-dependent tests

No source or test files were changed. Tests that create temporary git commits are covered by
the job-level neutral `GIT_AUTHOR_*` / `GIT_COMMITTER_*` env instead of a global git config.
From the brief's clean-checkout verification (2773/2775 with an empty HOME), the two failures
were artifacts of a git-archive copy without `.git` and of a manually set `XDG_CONFIG_HOME`;
neither applies on a GitHub runner, and the suite passes 2775/2775 in this worktree's normal
git checkout.
