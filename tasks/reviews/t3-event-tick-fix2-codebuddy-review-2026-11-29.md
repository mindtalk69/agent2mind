# Independent review — T3 event tick fix2 (round 3)

- Reviewer: codebuddy/hy3
- Branch under review: `agent/codex/t3-event-tick-fix2`, head `e489b98`, base `5326666`
- Brief: `/srv/orca/briefs/agent2mind/codex-t3-event-tick-fix2.md` (round-3 task; also `codex-t3-event-tick-fix2.base` = `5326666`)
- Cumulative baseline checked: `git diff $(cat /srv/orca/briefs/agent2mind/codex-t3-event-tick.base) HEAD -- src/assessment.mjs` (round-1 base `c481399`)
- Guidelines: `.agents/skills/karpathy-guidelines/SKILL.md`; AGENTS.md "Current direction" rule 10
- **Verdict: ACCEPT** (no blocking or should-fix findings)

## What the diff does

`git diff 5326666 e489b98` touches exactly two in-scope files:
`src/assessment.mjs` (+40/-27 in total diff) and `test/assessment-supervisor-events.test.mjs` (+20/-3).

1. `createAssessmentStore` gains a private `bytesWritten` BigInt counter (`src/assessment.mjs:188`). The single
   store-file append path `write()` (`src/assessment.mjs:261-268`) now builds the exact `Buffer` it appends and
   increments the counter by `record.length`; `store.writtenBytes()` (`src/assessment.mjs:271`) exposes the value
   read-only (no setter, BigInt by value).
2. `tickWithStoreWrites` and the `AsyncLocalStorage`-based `store.put` monkey-patch are deleted. The supervisor now
   samples `store.writtenBytes()` immediately before and after `a.tick()` in a `finally`
   (`src/assessment.mjs:1443-1450`) and derives `ownBytes = after - before`. The round-2 settle rule is preserved:
   a follow-up settles when the file kept its identity and grew by exactly `ownBytes`
   (`ownWritesOnly`, `src/assessment.mjs:1458-1463`).
3. Tests: new "a follow-up settles after submitting and claiming a job"; the external-append-during-follow-up test
   now writes through a *separate* store instance so it represents a genuine external writer.

## Checks performed

- **Scope**: `git diff --name-only 5326666 e489b98` → only `src/assessment.mjs`,
  `test/assessment-supervisor-events.test.mjs`. No implementation file outside the brief's allowlist was touched by
  this review (read-only).
- **Every append to the store file goes through `write()`**: `grep -n "appendFileSync\|writeFileSync\|write(" src/assessment.mjs`
  shows the only store-file append at `src/assessment.mjs:264`, inside `write()`. The other append calls are a
  different file each: `src/assessment.mjs:605` (coordination inbox), `src/assessment.mjs:614` (project ROUTING-LOG),
  `src/assessment.mjs:335` (policy temp file, via `writeFileSync` + `renameSync`), `src/assessment.mjs:1222` (task
  brief). `put`, `submit` (including the supersede path at `:289`), `claim`, and `claimCompletion` all call `write()`
  (`:274`, `:301`, `:312`, `:323`), so dsh S1 is resolved.
- **Byte count is the appended Buffer**: `record = Buffer.from(JSON.stringify(job) + '\n')` and
  `bytesWritten += BigInt(record.length)` (`src/assessment.mjs:263-265`). The count is derived from the very object
  passed to `appendFileSync`, not a re-derived JSON format — codebuddy C1 is resolved. The new test submits an
  objective containing `Résumé`, so multi-byte UTF-8 accounting is exercised.
- **Patch is gone**: `grep -n "AsyncLocalStorage\|store.put =" src/assessment.mjs` → no output. `grep -rn writtenBytes`
  returns only the definition (`:271`) and the two supervisor reads (`:1445`, `:1448`). dsh N1 (shared-store
  monkey-patch) is resolved.
- **No write outside `tick()` on the supervisor's store in this process**: `src/server.mjs:418-427` — the worker's
  `parentPort.on('message')` handler only calls `store.list()` and builds rows; no `put`/`submit`/`claim`.
  `createAssessor`'s `deps.store` (`src/assessment.mjs:621`) is the same object `tick()` uses via `save`
  (`:658`), `claim` (`:709`), `submit` (`:970`, `:1313`) and `claimCompletion` (`:1142`). The main HTTP thread has
  no assessment-store write path. External producers (hermes/MCP) use their own store objects/processes, so their
  bytes are correctly *not* counted as own.
- **Advisory review gate re-saves each tick without looping**: the gate saves through `save()` → `store.put`
  (`src/assessment.mjs:658`, `:1231`, `:1250`) and `store.submit` (`:1226`), all through `write()` → counted.
  Tick 1 sets `pending=true` because `followUp` is false; tick 2 (the follow-up) has `ownWritesOnly === true` and
  settles. `test('store writes reported within a tick cannot keep re-queuing it')` confirms exactly 2 calls.
- **Submit/claim follow-up settles**: new test at `test/assessment-supervisor-events.test.mjs:133-145` calls
  `submit` + `claim` on each tick and asserts `calls() === 2`. On base `5326666` this test would have reached the
  `call > 4` guard (base counts only `put`), so it is a meaningful regression test.
- **External append still triggers**: `test/assessment-supervisor-events.test.mjs:168-190` appends via
  `createAssessmentStore({ file }).put(...)` during the follow-up and asserts a third tick; passes. The
  late-event and null-filename tests (`:147-166`, `:192-207`) still pass.
- **Verification commands (real output)**:
  - `node --check src/assessment.mjs` → OK.
  - `node --test test/assessment-supervisor-events.test.mjs` → `# tests 14 / # pass 14 / # fail 0`
    (13 existing + 1 new).
  - `grep -n "AsyncLocalStorage\|store.put =" src/assessment.mjs` → no output (clean).
  - `npm test` → `# tests 1410 / # pass 1410 / # fail 0 / # cancelled 0 / # skipped 0 / # todo 0`.
- **Karpathy rules**: changes are surgical (import removal, counter, one `write()` body change, helper deletion,
  four-line measurement in the tick, renamed predicate/comment, two test edits). No new dependency, no new
  abstraction, no adjacent refactor. The cumulative diff vs round-1 base shows the round-2 `put` patch is fully
  removed rather than left as dead code.

## Findings

### N1 — note (non-blocking): the byte counter is per-store-instance, not scoped to the tick's async context

`src/assessment.mjs:1445-1450` (counter defined at `:188`, exposed at `:271`). The round-2 `AsyncLocalStorage`
scope was removed, so `ownBytes = after - before` counts **any** write to the same store object during the tick,
not just writes originating from `a.tick()`.

Concrete scenario if the assumption breaks: a future in-process caller of the supervisor worker (e.g. a new
`parentPort.on('message')` handler that calls `store.submit(...)`) writes during a follow-up tick. Its bytes are
added to `ownBytes`; if the file growth then equals `ownBytes`, `ownWritesOnly` is true and the follow-up settles,
so that genuine submission waits for the 30 s interval (R6 "no idle wait").

Today this cannot happen: the only in-process writer to that store object is `a.tick()` itself, and the current
message handler only lists (see Checks). The brief explicitly prescribes this counter design, so this is a
documented assumption, not a defect in this revision. No change requested.

## Areas not verified

- No live server was started on 7317/7417 (per constraint). Real `fs.watch` delivery timing, EMFILE recovery and
  debounce behaviour under load were not exercised end-to-end; the tests inject a fake `watch`.
- The cumulative diff was reviewed statically; no runtime comparison against a round-1 build was performed.
- A hypothetical second in-process writer to the *same* store object was not exercised (it does not exist in the
  current runtime); the conclusion in N1 rests on source inspection of `src/server.mjs` and `createAssessor`.
- Concurrency between a separate-process external appended and the counter was verified only through the injected
  fake-watch tests, not with two real OS processes appending simultaneously.
