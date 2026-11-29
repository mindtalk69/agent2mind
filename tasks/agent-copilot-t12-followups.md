# Task: T12 follow-ups - backup before strategy rewrites, keep read error codes, end-to-end prune test

Type: core

## Goal
T12 (merged ee6cbb5) made `docs/agents/fleet.json` the assignment source. `src/strategy.mjs` now rewrites
`data/strategy.json` on its own in two places (the `removed` prune in `loadStrategy` and
`pruneRemovedAfterApply` after Apply), both via `writeStrategyAtomic`. Three review follow-ups remain:

1. **Backup (review gate rule "existing writes backed up").** `writeStrategyAtomic(file, data)`
   (src/strategy.mjs ~line 716) must call `backupFile(file)` from `src/backup.mjs` (existing helper:
   `<file>.agent2mind.bak.<stamp>`, mode 600, returns null when the file does not exist) before it writes.
   A failed backup throws (same as a failed write: the callers already report or swallow it). Do not change
   `saveStrategy` (operator saves from the dashboard stay as they are).
2. **Keep the read error code (N10).** `pruneRemovedAfterApply` throws `cannot read <file>` and loses why.
   Read the file with `fs.readFileSync` in a try/catch there and throw
   `cannot read <file>: <code or message>` (e.g. `ENOENT`, `EACCES`). The shared `read()` helper (line 14)
   stays unchanged; `applyPlan` keeps pushing the message into `result.errors` as today.
3. **End-to-end test.** `applyPlan(plan, { confirm: true })` with a real temp `data/strategy.json` whose
   project has `removed: ['x']` and a fleet.json change whose `after` no longer has lane `x` → after Apply the
   strategy file has no `removed` for that project, a `.agent2mind.bak.*` file (mode 600) exists next to it,
   and the strategy file keeps its mode. Pattern: `test/lane-model-reconciliation.test.mjs` (already calls
   `applyPlan` on temp files) and `test/strategy-removed.test.mjs` (how T12 tests point `P.DATA_FILE` at a temp
   state dir). Also a test that an unreadable strategy makes `applyPlan` return an error that contains the
   error code.

Files:
- src/strategy.mjs
- test/strategy-removed.test.mjs

## Scope
- In scope: the three items above, only inside `writeStrategyAtomic`, `pruneRemovedAfterApply`, and the tests.
- Out of scope - do NOT touch: `saveStrategy`, `loadStrategy` logic (it inherits the backup through
  `writeStrategyAtomic`), `src/backup.mjs`, any other file, the real `data/` directory.

## Acceptance criteria
- [ ] `writeStrategyAtomic` backs up an existing file first (mode 600); a new file gets no backup.
- [ ] `pruneRemovedAfterApply` error text contains the fs error code.
- [ ] New tests in `test/strategy-removed.test.mjs` as described in item 3; the 10 existing tests still pass.
- [ ] Tests never write into the repo's real `data/` (use a temp state dir); clean up temp dirs.
- [ ] `npm test` green; `node --check src/strategy.mjs`.

## How to verify
```bash
node --check src/strategy.mjs
node --test test/strategy-removed.test.mjs
npm test
git status --short data/   # must print nothing
```

## Constraints
No new dependencies. Do not start servers on 7317/7417; tests that spawn `src/server.mjs` pass
`A2M_FLEET_AUDIT: 'off'`. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: codebuddy + dsh.
