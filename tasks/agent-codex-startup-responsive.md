# Task: cold cheap routes stay fast during startup scans (flaky scan-async + PRD T13e)

Type: perf

## Goal
`test/scan-async.test.mjs:183` ("server stays responsive during cold/refresh scans and shares one refresh") asserts
`/api/roles` answers within 200 ms while a cold scan is running. It fails in the full `npm test` on the main tree under
load (passes alone and in a clean worktree) - seen 4 times on 2026-11-28/29. Separately (PRD T13e) the first request to the
7417 dashboard after a restart takes ~1.0 s. Find what blocks the event loop during startup/cold scan, fix the cause, and
keep the test meaningful (do not just raise the 200 ms budget unless you show the remaining time is outside the server).

Files:
- src/server.mjs
- src/scan.mjs
- src/audit-schedule.mjs
- test/scan-async.test.mjs

## Scope
- In scope:
  1. Investigate first (skill `.agents/skills/investigate-first/SKILL.md` if present): measure event-loop delay during boot
     and a cold scan (e.g. `perf_hooks.monitorEventLoopDelay`), list the synchronous work on that path (sync fs reads,
     JSON parses of big files, the fleet-audit warm-up at +2.5 s, capability refresh), with numbers, in the report.
  2. Fix the biggest blocker(s) in the listed files (move to async, defer, chunk, or skip on the request path). The
     audit-schedule warm-up may move later (e.g. 60 s) if it is a contributor.
  3. Make the test robust to a loaded machine without losing its purpose (e.g. measure server-side handling time, or
     retry the timing once) and explain the choice.
- Out of scope - do NOT touch: other files; behaviour of routes.

## Acceptance criteria
- [ ] Report with before/after numbers (event-loop max delay during cold scan; first /api/roles after boot).
- [ ] `node --test test/scan-async.test.mjs` 5 runs in a row green while another `npm test` runs in parallel (paste counts).
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/server.mjs && node --check src/scan.mjs && node --check src/audit-schedule.mjs
for i in 1 2 3 4 5; do node --test test/scan-async.test.mjs | grep -E '^# (pass|fail)'; done
npm test
```

## Constraints
No new dependencies. Tests that spawn `src/server.mjs` pass `A2M_FLEET_AUDIT: 'off'`. Do not start servers on 7317/7417.
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy (muse if codebuddy is rate limited).
