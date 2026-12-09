# Task: sweep quality-gate temp dirs left by interrupted gates

Type: core

## Goal
`runQualityGate` (`src/quality-gate.mjs`) creates `os.tmpdir()/agent2mind-quality-XXXXXX`, adds
detached worktrees in it (`base`, `head`, `merged`), and removes both in its `finally` block (around
lines 172–180). When the service process stops during a gate (a systemd restart, a crash, the OOM
killer), `finally` never runs. The directory stays, and so does its worktree registration in the
project repository.

On 2026-12-09 the root disk filled to 100%: one interrupted gate left 24 GB of Rust `target/` output
in `/tmp/agent2mind-quality-ezanfn/head`, still registered as an open-agent2mind worktree. There
are also 78 empty leftover directories.

Add a sweep that removes the leftovers of **dead** gates only.

1. **Owner marker.** In `runQualityGate`, right after `fs.mkdtemp`, write `<dir>/.owner` (mode 600)
   with `{"pid": process.pid, "host": os.hostname(), "startedAt": <iso>, "repoRoot": <repoRoot>}`.
   The normal `finally` cleanup is unchanged.
2. **`export async function sweepStaleGateDirs({ tmpDir = os.tmpdir(), exec, isAlive, now, minAgeMs = 3_600_000 } = {})`**
   in `src/quality-gate.mjs`, returning `{ removed: [dir], kept: [{ dir, reason }], warnings: [] }`.
   - Consider only direct children of `tmpDir` named `agent2mind-quality-*` that are real
     directories, not symlinks (use `lstat`). Never follow a symlink, and never touch anything
     outside `tmpDir`.
   - **Keep** a directory when:
     - its `.owner` names this host and a live pid (`isAlive(pid)`, default
       `process.kill(pid, 0)`, where `EPERM` counts as alive); or
     - it has no readable `.owner` and its mtime is newer than `minAgeMs`.
   - **Remove** otherwise. For each subdirectory whose `.git` is a file (a worktree):
     1. run `git -C <repoRoot> worktree remove --force -- <subdir>`, where `repoRoot` comes from
        `.owner` or else from the `gitdir:` line of that `.git` file (`<repo>/.git/worktrees/<name>`
        → `<repo>`);
     2. then run `git -C <repoRoot> worktree prune`;
     3. then `fs.rm(dir, { recursive: true, force: true })`.
   - A failure on one directory adds a warning and moves on to the next.
3. **Call it** once when the assessment supervisor starts (`startAssessmentSupervisor` in
   `src/assessment.mjs`, around line 2748):
   - fire and forget, without blocking the first tick;
   - log the removed count and the freed directories to stderr;
   - make it skippable with `startAssessmentSupervisor({ sweepGateDirs: false })`. Existing
     supervisor tests that do not want it must still pass unchanged; pass the option there only if
     needed.
4. **Tests** (`test/quality-gate-sweep.test.mjs`, new):
   - use a temp `tmpDir` and a real temp git repo with a worktree inside a fake gate dir;
   - a dead-owner dir is removed, and its worktree is unregistered (`git worktree list` no longer
     shows it);
   - a live-owner dir is kept;
   - an ownerless dir is kept when young and removed when old (inject `now`);
   - a symlink named `agent2mind-quality-x` pointing outside is neither followed nor removed;
   - a non-matching name is untouched;
   - `runQualityGate` writes `.owner` (extend `test/quality-gate.test.mjs` with an added test only).

Files:
- src/quality-gate.mjs
- src/assessment.mjs
- test/quality-gate-sweep.test.mjs
- test/quality-gate.test.mjs

## Context
- Skills to load: none.
- Never use the real `/tmp` or the real `~/.config` in tests; always pass `tmpDir`.
- Do not change any other behaviour of `runQualityGate`, and do not edit existing test assertions.
- Commit after each numbered step.

## Classification and review
- Required capabilities: core. Impact: high (it deletes directories; it must never delete a live
  gate's tree or anything outside `tmpDir`).
- Review: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] `node --test test/quality-gate-sweep.test.mjs test/quality-gate.test.mjs test/quality-gate-lease.test.mjs` passes.
- [ ] `npm test` gives 0 fail and 0 todo. Report the counts.
- [ ] `git diff main -- test/quality-gate.test.mjs test/quality-gate-lease.test.mjs` has no removed lines.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs.

## How to verify
```bash
node --check src/quality-gate.mjs && node --check src/assessment.mjs
node --test test/quality-gate-sweep.test.mjs test/quality-gate.test.mjs test/quality-gate-lease.test.mjs
test -z "$(git diff main -- test/quality-gate.test.mjs test/quality-gate-lease.test.mjs | grep -E '^-[^-]')"
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.
