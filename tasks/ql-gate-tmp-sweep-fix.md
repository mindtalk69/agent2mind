# Task: gate temp sweep, fix: never sweep from tests (continue your branch)

Type: core

## Goal
Continue `agent/codex/ql-gate-tmp-sweep`, your 4 commits. The quality gate failed:
- `verify` passed (2481);
- `suite-head` passed (43 s);
- `suite-merged` **hung after test 2453 of 2454** and timed out at 20 minutes.

The orchestrator reproduced it on your branch: across 3 runs of `npm test`, one hung, one failed a
timing test (`test/startup-responsive.test.mjs`, "cold /api/roles waited 946ms"), and one passed.

**Root cause, blocking (B1).** `startAssessmentSupervisor` defaults to `sweepGateDirs = true`.
Several tests start the supervisor without that option:
- `test/assessment-supervisor.test.mjs`;
- `test/assessment-supervisor-events.test.mjs`;
- `test/assessment-store.test.mjs`.

So **every test run sweeps the real `os.tmpdir()`**. That run deleted a real 24 GB gate directory and
its worktree, and the test process stayed alive until the delete finished, which caused the hang. Tests
must never touch the real `/tmp`.

Fix:
1. **The default is off.** Change the signature to
   `startAssessmentSupervisor({ ..., sweepGateDirs = false })`.
   - Only the service turns it on: `src/server.mjs` around line 452 passes `sweepGateDirs: true`.
   - The sweep then also takes `tmpDir` from an option, `sweepTmpDir`, defaulting to `os.tmpdir()`,
     so a test can point it at a temp directory.
2. **Make the sweep unable to hold the process open** (where possible), or at least keep it from
   blocking `stop()`:
   - `stop()` must not wait for it;
   - a test that calls `stop()` must end promptly even while a sweep is running.
3. **Tests:**
   - a supervisor started with defaults performs no sweep: inject a spy through a new option
     `sweepImpl`, defaulting to `sweepStaleGateDirs`, and assert it is not called;
   - with `sweepGateDirs: true, sweepTmpDir: <temp>, sweepImpl: spy`, the spy is called once with
     that `tmpDir`;
   - one test for `src/server.mjs` is enough if an existing server-start test can observe the
     option; otherwise assert it by reading the source call site.
   - Do not edit existing test assertions.

Files:
- src/assessment.mjs
- src/server.mjs
- test/quality-gate-sweep.test.mjs

## Context
- Skills to load: none.
- Before you report, run `npm test` **three times** in a row. All three must finish (no hang) with
  0 fail, and no `agent2mind-quality-*` directory may be created or removed in the real `/tmp` by
  them. Compare `ls -d /tmp/agent2mind-quality-* | sort` before and after, and report both lists.
- Never use the real `~/.config` or the real `/tmp` in tests.
- Commit after each numbered step.

## Classification and review
- Required capabilities: core. Impact: high (directory deletion).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main, continuing from `agent/codex/ql-gate-tmp-sweep`.

## Acceptance criteria
- [ ] `grep -n "sweepGateDirs = false" src/assessment.mjs` matches, and `src/server.mjs` passes
      `sweepGateDirs: true`.
- [ ] Three consecutive `npm test` runs finish with 0 fail, and the real `/tmp` listing is unchanged.
- [ ] `git diff main -- test/quality-gate.test.mjs test/quality-gate-lease.test.mjs test/assessment-supervisor.test.mjs` has no removed lines.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/server.mjs
node --test test/quality-gate-sweep.test.mjs test/assessment-supervisor.test.mjs
grep -n "sweepGateDirs = false" src/assessment.mjs && grep -n "sweepGateDirs: true" src/server.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
