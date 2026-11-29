# Task: T3 event tick - no lost wake-ups (round 2)

Type: perf

## Goal
Round 1 of `agent/codex/t3-event-tick` (head 8303f60) was accepted by codebuddy and dsh, but both found the same
should-fix: an external store append can still wait for the 30 s interval (R6 "no idle wait").
- codebuddy B1: the end-of-tick snapshot `storeVersionAfterTick` (src/assessment.mjs ~1443) is read from the file's
  current state, so an external append that landed DURING the tick is already in that snapshot; its late watcher
  event then matches (~1407) and is discarded.
- codebuddy B2 / dsh S1: `storeFollowUpQueued` is reset once per `tick()` call (~1435), outside the do/while, so in the
  follow-up iteration genuine external events are muted. Probe: tick-1 > tick-2 > external append > event → no tick-3.
- codebuddy N1 / dsh N1: `filename === null` (allowed by Node's fs.watch) never matches, so the feature silently degrades.
- dsh N2: `dispatchedWorktreeDirs` uses the module-global `execAsync` instead of the assessor's injected `exec`.

Files:
- src/assessment.mjs
- test/assessment-supervisor-events.test.mjs

## Scope
- In scope (only `startAssessmentSupervisor` and its private helpers):
  1. Rework the store-event logic so these hold: (a) any store change not written by our own tick leads to a tick
     within the debounce; (b) our own writes never cause an endless loop - a tick that leaves the store unchanged
     ends the chain. Suggested: take the store version at tick START and END; an event during a tick marks
     `pending`; after the tick, run a follow-up only if the store changed in a way not explained by our tick - simplest
     safe rule: if any event arrived during the tick, run exactly one follow-up; a follow-up whose start and end
     versions are equal and saw no new event ends the chain. Events after the tick compare against the END version.
     Check first whether a tick that finds nothing to do writes to the store at all (if it does, say so and make the
     rule still terminate). Whatever design you pick, state the invariant in a comment.
  2. `filename` null or undefined → treat as a possible change (the version check dedupes).
  3. Use the assessor's injected exec (`a.deps.exec` or how createAssessor exposes `overrides.exec`; find it) in
     `dispatchedWorktreeDirs`, falling back to `execAsync`.
  4. Tests (fake watch + fake assessor that can append to a temp store during its tick): codebuddy B1 probe (external
     append during tick, event delivered after it) → a second tick; B2/S1 probe (tick-1 > tick-2 > external append >
     event) → tick-3; a tick that writes once and then stays quiet → exactly one follow-up, then stop (no loop over
     2 s with debounce 10 ms); null filename → tick; existing 9 tests pass.
- Out of scope - do NOT touch: `tick()` itself, any other file.

## Acceptance criteria
- [ ] Tests above pass; existing tests pass.
- [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-supervisor-events.test.mjs
npm test
```

## Constraints
No new dependencies. Do not start servers on 7317/7417. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Reviewers: dsh + codebuddy.
