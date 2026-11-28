# Task: find and remove the blocking work at server startup (PRD T13b)

Type: core

## Goal
After T13 the server stays responsive in steady state (cheap `/api/roles` 3 ms during a 7.5 s refresh), but right after a
restart (2026-11-28) the same request waited 5.6 s while the first state build, the assessment supervisor's warm tick
(src/assessment.mjs ~1030, 4 s after start) and the capability registry ran. Something synchronous still blocks the event loop.

Files:
- src/server.mjs
- src/capability-registry.mjs
- src/scan.mjs
- src/capacity.mjs
- test/startup-responsive.test.mjs

## Classification and review
- Capabilities: core, perf. Impact: moderate. Reviewer: agy. Base: fe39487

## Scope
- In scope:
  1. Measure first: start the server on a spare port (not 7317/7417) with `A2M_ASSESSMENTS=off` and separately with it on,
     probe `/api/roles` every 200 ms for the first 30 s, and find which call blocks (e.g. `node --cpu-prof`, or timing logs).
     Report the culprit with file:line and the measured blocking time.
  2. Fix it inside the allowed files (async variant, defer, or worker thread), keeping results identical.
  3. If the culprit is in src/assessment.mjs or another file outside the list, do NOT change it: report it precisely.
- Out of scope - do NOT touch: src/assessment.mjs, src/jev.mjs, mcp/, UI.

## Acceptance criteria
- [ ] Before/after numbers: max `/api/roles` latency in the first 30 s after start.
- [ ] A test that would fail if the identified call became synchronous again (inject a slow fake).
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
for f in src/server.mjs src/capability-registry.mjs src/scan.mjs src/capacity.mjs; do node --check $f; done
node --test test/startup-responsive.test.mjs
npm test
```

## Constraints
No new dependencies. Never touch the live services on 7317/7417. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=dsh branch=agent/dsh/startup-blocking base=fe39487 -->
