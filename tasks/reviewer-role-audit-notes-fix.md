# Task: RR2-fix — audit tests must not read the real assessment journal; one read per tick

Type: core

## Goal
RR2 gate (opencode, 2026-12-05) on branch `agent/codex/reviewer-role-audit-notes`:

1. **S1 (should-fix).** The default `readDryAgents` in `runFleetAudit` (`src/audit-schedule.mjs` ~line 33) makes
   the existing `test/audit-schedule.test.mjs` tests read the operator's real assessment journal (~50 MB,
   7.4 s instead of 0.28 s) and depend on machine state. Give the test fixture (`deps`, ~line 40) an injected
   `readDryAgents: () => new Map()`, and make every test in that file that calls `runFleetAudit` or
   `scheduleTick` use injected deps, so no test reads the default assessment store.
2. **N2.** `scheduleTick` calls `runFleetAudit` once per project (~line 224), and each call builds a new store
   and re-reads the journal. In `scheduleTick`, read the marks once per tick (`deps.readDryAgents` if
   given, else the default reader; a read error leaves them undefined) and pass
   `readDryAgents: () => marks` into each `runFleetAudit` call.
3. **N1.** `auditMarkdown` writes `- **Role:** ...`; the sibling bullets are `- **Pool** ...`. Use `- **Role** ...`.

Files:
- src/audit-schedule.mjs
- src/fleet-audit.mjs
- test/audit-schedule.test.mjs
- test/fleet-audit.test.mjs

## Classification and review
- Incorrect-result impact: low (test isolation, one read per tick, a label). Base: agent/codex/reviewer-role-audit-notes.

## Acceptance criteria
- [ ] test/audit-schedule.test.mjs: a test proves `scheduleTick` over two projects calls an injected
      `readDryAgents` exactly once; no test in the file relies on the default reader.
- [ ] `node --test test/audit-schedule.test.mjs` runs without touching `AGENT2MIND_ASSESSMENTS` or the state dir
      assessment journal (set `AGENT2MIND_ASSESSMENTS` to a missing temp path in the test run if needed to prove it).
- [ ] Markdown Role bullet is `- **Role** `; fleet-audit tests updated.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/audit-schedule.mjs && node --check src/fleet-audit.mjs
node --test test/audit-schedule.test.mjs test/fleet-audit.test.mjs
npm test
```

## Out of scope
- Store caching elsewhere, credit-mark semantics, roles.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only; no network.
