# Task: Hermes refuses to dispatch a task whose brief is not committed at its base (PRD T30)

Type: core · Impact: high (dispatch gate) · Depends on: ql-worker-isolation-cancel-fix2 and ql-perf-supervisor-no-clone merged (same file)

## Problem
Two reviewers could not find their brief (2026-11-28): it existed in the orchestrator's working
tree but not in the commit the worker's worktree was created from. Today the package check
(`src/assessment.mjs`, the `missing` list near the "brief (required to dispatch)" rule) checks only
that `brief` is set.

## Change
1. `src/brief-precheck.mjs`: add
   ```js
   export async function briefCommitted({ projectRoot, brief, base = null, exec = execFileAsync })
   // -> { ok: true } | { ok: false, reason }
   ```
   - The brief is resolved and must be inside `projectRoot` (reject `..` escapes and symlinks
     outside it).
   - With `base`: `git -C <root> cat-file -e <base>:<relpath>` must succeed.
   - Without `base`: the file must be tracked (`git ls-files --error-unmatch`) and unchanged
     against HEAD (`git diff --quiet HEAD -- <relpath>`).
   - Use the async `execFileAsync` from `src/exec-file.mjs` with a timeout. Never use a sync spawn:
     PRD T13 forbids blocking child processes on the server path.
2. `src/assessment.mjs`: in the assessor, before dispatch, at the step that runs the local checks
   (near the `relatedTests(task)` precheck and the `assessment.local.checked` emit), await
   `briefCommitted` for packages with `authorization.dispatch`.
   - On failure, the job goes to `blocked` with a summary
     `brief <path> is not committed at <base or HEAD>: <reason>`, and nothing is dispatched.
   - Review packages (`task.reviewOf`) are checked too: their brief is the review brief.
   - Inject `briefCommitted` through the assessor deps (`overrides.briefCommitted`), so the
     existing tests can stub it. The default is the real function.

Files: src/brief-precheck.mjs, src/assessment.mjs, test/brief-committed.test.mjs

## Tests (`test/brief-committed.test.mjs`, temp git repos only)
- A brief committed at base → ok.
- A brief present only in the working tree → blocked with that path and base in the summary; no
  dispatch call is made (stub dispatch, count calls).
- A brief modified after base, with no base given → refused.
- A path escaping projectRoot → refused.
- The existing suites pass, with the stub defaulting to ok where they create assessors.

## How to verify
```bash
node --check src/brief-precheck.mjs && node --check src/assessment.mjs && node --test test/brief-committed.test.mjs test/brief-precheck.test.mjs && npm test
```
