# Task: notices feed reads the agent's own log (T10d part a, round 3)

Type: core

## Goal
dsh rejected round 2 (B1, blocking): `runFailures` reads `<worktreeRoot>/<dir>.dispatch.log`, but `agent-dispatch` writes
only its wrapper summary there; the agent's provider output (429 / 402 / auth errors) goes to `<worktree>/<dir>/.agent.log`.
On this host 4 of 5 real failed runs classify `unknown`. (The lead's original brief named the wrong file.) S1: the
regression test put the 429 in `.dispatch.log`, so it never exercised production.

Files:
- src/notices.mjs
- test/notices.test.mjs

## Scope
- In scope:
  1. `runFailures`: read the last 64 KB of `<dir>/.agent.log` (same `readTail` safety: O_NOFOLLOW, regular file only) and
     the last 64 KB of `<dir>.dispatch.log`; classify on the agent log first, joined with the dispatch log
     (`agentLog + '\n' + dispatchLog`), so a provider refusal in either is found. The absolute reset-time parse uses the
     same joined text. Keep `readLogTail` injectable (tests); its call now covers both files.
  2. Tests: the fixture writes the wrapper summary (`[done] codebuddy on ... (exit 0), 0 commit(s) ahead of ...`) to
     `.dispatch.log` and the 429 line to `<dir>/.agent.log`, and asserts the plan-limit notice with the absolute reset;
     a failed run with `insufficient balance` only in `.agent.log` → top-up; a run whose `.agent.log` is a symlink is
     classified from the dispatch log only.
- Out of scope - do NOT touch: other files.

## Acceptance criteria
- [ ] Tests above; existing notices tests pass.
- [ ] Real output: print `runFailures()` classes on this host in the report (dsh saw 4 of 5 `unknown` before).
- [ ] `npm test` green; `node --check src/notices.mjs`.

## How to verify
```bash
node --check src/notices.mjs
node --test test/notices.test.mjs
npm test
```

## Constraints
No new dependencies. Never return or print log text beyond `classifyFailure`'s 160-char signal.
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + muse.
