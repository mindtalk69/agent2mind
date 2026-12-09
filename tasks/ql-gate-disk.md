# Task: quality gate disk use: one shared Cargo target per gate, gate dirs off the root disk

Type: core

## Goal
On 2026-12-09 an open-agent2mind gate used 66 GB of `/tmp`, and the root disk (115 GB, which holds
`/tmp`) reached 99%. `runQualityGate` (`src/quality-gate.mjs`) runs the verify and suite commands in
up to three detached worktrees, one after another: `head`, `merged` and `base`. Each worktree builds
its own Rust `target/` (about 22 GB each). The gate also runs `git clean -ffdx` in the head tree
(around line 137), which wipes any target dir inside a worktree.

`/home` is a separate 234 GB disk.

1. **Shared Cargo target per gate.** In `runQualityGate`, pass every rung command (the `run` helper,
   around line 109) an environment of
   `{ ...process.env, CARGO_TARGET_DIR: path.join(dir, 'cargo-target') }`:
   - `dir` is the gate's own temp dir, created by `worktree()`, so the target sits outside every
     worktree and survives `git clean`;
   - the existing `finally` cleanup removes it with `dir`;
   - if the command runs before `dir` exists, create `dir` first (reuse the same `mkdtemp` and
     `.owner` logic, and do not duplicate it);
   - keep any `CARGO_TARGET_DIR` already set in `process.env` (an operator override wins);
   - a command that sets its own value inline still wins, because bash handles that.
2. **Gate dirs default off the root disk.** The default `tmpDir` for gates becomes
   `process.env.A2M_GATE_TMPDIR || path.join(os.homedir(), '.cache', 'agent2mind', 'gates')`, created
   with mode 700 (`recursive: true`).
   - Put it in one exported helper, `gateTmpDir()`, in `src/quality-gate.mjs`.
   - Use it for the `runQualityGate` default `tmpDir` and in the assessment supervisor's sweep default
     (`sweepTmpDir` in `startAssessmentSupervisor`, `src/assessment.mjs`).
   - The service sweep at start also sweeps the old location (`os.tmpdir()`) once, so leftovers there
     are still cleaned: call the sweep for both directories when they differ.
3. **Tests:**
   - `test/quality-gate.test.mjs`, added tests only: every rung exec call receives
     `env.CARGO_TARGET_DIR === <gate dir>/cargo-target`, and the directory is gone after the gate;
   - an existing `process.env.CARGO_TARGET_DIR` is kept (set and restore it inside the test);
   - `gateTmpDir()` honours `A2M_GATE_TMPDIR` and otherwise returns the `~/.cache` path. Use a fake
     home through an injected parameter or env; never create anything in the real home;
   - the supervisor sweeps both directories when they differ (inject `sweepImpl`).

Files:
- src/quality-gate.mjs
- src/assessment.mjs
- test/quality-gate.test.mjs
- test/quality-gate-sweep.test.mjs

## Context
- Skills to load: none.
- Never use the real `/tmp`, the real `~/.cache` or the real `~/.config` in tests.
- Do not change rung order, commands, timeouts or results.
- Commit after each numbered step.

## Classification and review
- Required capabilities: core. Impact: high (every quality gate runs through this path).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] `node --test test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs test/quality-gate-lease.test.mjs` passes.
- [ ] `npm test` gives 0 fail and 0 todo. Report the counts.
- [ ] `git diff main -- test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs` has no removed lines.
- [ ] `ls ~/.cache/agent2mind/gates` is unchanged by your test runs (it may not exist).

## How to verify
```bash
node --check src/quality-gate.mjs && node --check src/assessment.mjs
node --test test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs test/quality-gate-lease.test.mjs
test -z "$(git diff main -- test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs | grep -E '^-[^-]')"
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
