# Fix: T30 brief-committed gate breaks 273 existing tests and has no test file

Type: core · Impact: high · Continues `agent/goose/t30-brief-committed` (commit 5fcff5d). Read `tasks/t30-brief-committed.md` first; it is the spec.

## What is wrong (orchestrator review, `bash -lc 'npm test'` in the worktree)
1. `test/brief-committed.test.mjs` does not exist. The brief requires it (committed brief ok; working-tree-only brief blocked with path and base in the summary and zero dispatch calls; brief modified after base refused; path escaping projectRoot refused; symlink out of projectRoot refused).
2. 273 existing tests now fail, in about 38 suites that call `createAssessor`. They use synthetic task packages whose `brief` is not committed at their `base`, so the new check blocks them. Example: `test/assessment-jev-policy.test.mjs` "routine objection dispatches" -> `Cannot destructure property 'outcome' of 'job.steps.jev'`.
   The spec said: "The existing suites pass, with the stub defaulting to ok where they create assessors."
3. The implementation in `src/brief-precheck.mjs` and the `src/assessment.mjs` hook look right and stay as they are (async `execFileAsync`, realpath escape and symlink checks, `overrides.briefCommitted` injection, blocked summary `brief <path> is not committed at <base or HEAD>: <reason>`). Do not rewrite them.

## Change
- Add `test/brief-committed.test.mjs` per the spec (temp git repos only; no network; no writes outside a temp dir).
- Make every existing suite pass by giving its assessors a stub `briefCommitted: async () => ({ ok: true })` through the existing `overrides` path. Put the stub in ONE shared helper, e.g. `test/helpers/brief-committed.mjs` exporting `okBriefCommitted`, and import it where the suites build their assessor (most have a `setup` or `makeAssessor` factory; change the factory, not every test). Where a suite already passes its own `overrides` object, merge, do not replace.
- Do NOT add a test-mode flag, an env switch or a `NODE_ENV` check to production code, and do not weaken or delete any existing assertion. Do not make `briefCommitted` default to ok in production code.
- A suite that exercises the new gate itself (the new test file) must use the real function.

Files: test/brief-committed.test.mjs, test/helpers/brief-committed.mjs, test/*.test.mjs (only the assessor factory lines), src/assessment.mjs (only if a real defect in the hook shows up; say so in the report)

## How to verify
```bash
node --check src/brief-precheck.mjs && node --check src/assessment.mjs && node --test test/brief-committed.test.mjs test/brief-precheck.test.mjs && bash -lc 'npm test'
```
Run the full suite under `bash -lc` (the quality gate does; login-shell exports change some tests). Expected: 0 failures. Report the exact TAP summary.
