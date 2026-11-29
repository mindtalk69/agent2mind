# Task: T3 event tick - count own writes in the store, not by patching put (round 3)

Type: perf

## Goal
Round 2 (`agent/codex/t3-event-tick-fix`, head 5326666) was accepted by dsh and codebuddy; both should-fixes have one root
cause: `tickWithStoreWrites` (src/assessment.mjs ~1383) monkey-patches `store.put` and re-derives its byte format.
- dsh S1: `store.submit`, `store.claim`, `store.claimCompletion` also append through the store's private `write`
  (~:261-266) and are not counted, so a follow-up whose own writes bypass `put` never settles (endless re-tick risk).
- codebuddy C1: the byte count copies `write`'s append format; a later change there silently breaks it.
- dsh N1: patching the shared store object can misattribute writes.
codebuddy C2 confirmed the byte accounting itself is needed (the advisory review gate re-saves every tick, so a plain
"settle when start == end" rule would loop).

Files:
- src/assessment.mjs
- test/assessment-supervisor-events.test.mjs

## Scope
- In scope:
  1. `createAssessmentStore`: the private `write` adds the exact number of bytes it appended to a counter, exposed
     read-only as `store.writtenBytes()` (BigInt or Number; one source of truth - count what `write` actually passes
     to the append call). Every path (put, submit, claim, claimCompletion, ...) goes through `write` already; if any
     appends without it, route it through `write`.
  2. `startAssessmentSupervisor`: replace `tickWithStoreWrites` / `AsyncLocalStorage` / the `store.put` patch with
     `const before = store.writtenBytes?.()` / `after` around `a.tick()`; own bytes = after - before. Keep the
     round-2 settle rule otherwise (follow-up settles when the file kept its identity and grew by exactly own bytes).
     A store without `writtenBytes` (fakes) falls back to the round-2 behaviour of always allowing one follow-up.
     Remove the `AsyncLocalStorage` import if unused.
  3. Tests: a follow-up whose own write is a `submit`/`claim` (not `put`) settles; an external append during that
     follow-up still triggers another tick; existing 13 tests pass.
  4. codebuddy C3 (optional, if trivial): store file absent + null-filename create event → tick.
- Out of scope - do NOT touch: `tick()` logic, any other file.

## Acceptance criteria
- [ ] `grep -n "AsyncLocalStorage\|store.put =" src/assessment.mjs` prints nothing.
- [ ] Tests above pass; existing tests pass.
- [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-supervisor-events.test.mjs
grep -n "AsyncLocalStorage\|store.put =" src/assessment.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy.
