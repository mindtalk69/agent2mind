# Independent review — T3 event tick, round 3 (count own writes in the store)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t3-event-tick-fix2`; brief `tasks/agent-codex-t3-event-tick-fix2.md` (committed on `main` at `ab778ce`)
- **Base:** `5326666` (`agent/codex/t3-event-tick-fix`, round 2)
- **Head:** `e489b98` (`agent/codex/t3-event-tick-fix2`, one commit; `5326666` is an ancestor)
- **Verdict:** **ACCEPT** — no blocking or should-fix findings. The two round-2 should-fixes and the N1 note are addressed: all store appends now go through the private `write` counter, `writtenBytes()` is the single byte source of truth, and the `AsyncLocalStorage`/`store.put` patch is gone. Two notes record a residual same-instance-writer attribution corner (not reachable in this codebase) and the optional round-2 C3 item that was not implemented.

Read-only review. Only the two report files were written; no implementation file was changed, no server was started on 7317/7417, and no external network was used. Probe scripts ran in throw-away `/tmp` directories.

## Brief item verification

| Brief requirement | Result | Evidence |
|---|---|---|
| `createAssessmentStore`'s private `write` adds the exact appended byte count and exposes `store.writtenBytes()` | **pass** | `write` serializes once to a `Buffer`, appends that same buffer, then adds `record.length` (`src/assessment.mjs:261-266`); `writtenBytes()` returns the counter (`:271`). Probe: file size and counter matched at 0/51/418/848/899 bytes across `put`, a Unicode `submit`, `claim` and another `put`. |
| Every append path goes through `write` | **pass** | Only `write` appends to the assessments file: `put` (`:274`), `submit`'s supersede record (`:289`) and new job (`:301`), `claim` (`:312`), `claimCompletion` (`:323`). `writePolicy` writes only the separate policies file (`:335`); `writeInbox`/`appendRoutingLog` write other files (`:605`, `:614`); `fs.writeFileSync` at `:1222` writes a review brief. No `appendFileSync`/`writeFileSync` targets the store file elsewhere in `src/` (`assessments.jsonl` is named only at `:161`). |
| Supervisor uses `before`/`after` around `a.tick()`; own bytes = after − before | **pass** | `src/assessment.mjs:1445`, `:1448`, `:1450`; `ownWritesOnly` at `:1458` keeps the round-2 identity + exact-growth rule. |
| Fake store without `writtenBytes` still allows one follow-up | **pass** | Optional chaining leaves `ownBytes = 0n`, so `ownWritesOnly` is false and the round-2 "one follow-up on change" behaviour is preserved (`:1445-1458`). |
| `AsyncLocalStorage` / `store.put =` patch removed; unused import removed | **pass** | `grep -n "AsyncLocalStorage\|store.put =" src/assessment.mjs` prints nothing (exit 1); the import is gone from the diff. |
| Follow-up whose own write is `submit`/`claim` settles | **pass** | New test `test/assessment-supervisor-events.test.mjs:133` asserts 2 calls; red on `5326666` (13/14, only this test fails) and green here. My probe of the S1 shape `submit`+`claim`+`put` each iteration settled at 2 calls too. |
| External append during the follow-up still triggers another tick | **pass** | `test/...:168` now appends through a second store instance and asserts 3 calls; `test/...:147` covers a late external append. |
| No loop when the advisory review gate re-saves each tick | **pass** | `test/...:116` (`store.put` each tick) still settles at 2 calls; the gate's `save` → `store.put` is the counted own write. |
| `node --check`, focused tests, `npm test` | **pass** | See "Verification runs". |
| Optional C3 (store absent + null-filename create event → tick) | **not implemented (optional)** | See N2. |
| Tests unchanged outside the allowlist; `tick()` untouched | **pass** | Round-3 diff is `src/assessment.mjs` (+16/−24) and `test/assessment-supervisor-events.test.mjs` (+17/−3); no `tick()` body change, no `package.json`/lockfile, no new dependency, no secret. |

## Scope and diff

- `git diff --numstat 5326666 e489b98`: `src/assessment.mjs` +16/−24, `test/assessment-supervisor-events.test.mjs` +17/−3 — exactly the brief's `Files:` allowlist.
- Cumulative vs the round-1 base `c481399` (`git diff $(cat /srv/orca/briefs/agent2mind/codex-t3-event-tick.base) e489b98`): `src/assessment.mjs` +136/−5 and `test/assessment-supervisor-events.test.mjs` +288/−0. No file outside the brief.
- `git diff --check 5326666 e489b98` clean.
- Karpathy rule 10: the fix is surgical (one counter in `write`, one before/after window, one patch deleted), no speculative abstraction, a regression test per probe. The test change from `store.put` to `store.submit` in the external-append test keeps the same assertion and exercises the broader counted path.

## Lead-note checks

1. **Every append to `assessments.jsonl` goes through `write()`.** Confirmed by the call-site list above; the only other `appendFileSync` targets are the coordination inbox and the routing log, and `writeFileSync` targets the policy file or a brief.
2. **`writtenBytes` counts exactly the appended Buffer.** Confirmed by code (`Buffer.from(...)`; `appendFileSync(file, record)`; `+= BigInt(record.length)`) and by probe with multibyte/Unicode content: counter equalled file size on every mutation.
3. **The supervisor reads it around `a.tick()`.** `before` at `:1445`, `a.tick()` at `:1447`, `after` in `finally` at `:1448`; the delta cannot be widened by a microtask between the awaited tick and the `finally`.
4. **Other in-process writers in the same worker.** The only in-worker user is the parentPort handler at `src/server.mjs:418-423`, which calls `store.list()` and posts rows — read-only. The dashboard's assessment routes are GET-only (`src/server.mjs:512-519`); `src/hermes-runtime.mjs` and the CLI build their own store instance (separate process). So no write outside the tick is counted as own today. Probe 2 shows the residual corner: a `setImmediate` `store.put` on the *same store instance* during the follow-up landed in the file, was included in `ownBytes`, and the chain stopped at 2 ticks (external change hidden until the interval tick). See N1.
5. **A follow-up whose own write is a `submit`/`claim` settles.** New test at `:133`; probe of `submit`+`claim`+`put` settled at 2 calls. This is the exact round-2 S1 shape (claim uncounted + put counted).
6. **An external append still triggers.** `test/...:168` uses `createAssessmentStore({ file }).put(...)` (different instance, so `writtenBytes` is not shared) and reaches 3 calls; `test/...:147` covers the late-event variant.
7. **No loop when the advisory review gate re-saves each tick.** `test/...:116` re-`put`s every tick and settles at 2; the gate's repeated `save` is a counted `put` inside the tick, so growth equals own bytes on the follow-up.
8. **The `AsyncLocalStorage`/`put` patch is gone.** Grep empty; the helper `tickWithStoreWrites` is deleted from the diff.
9. **Cumulative diff vs round-1 base.** Reviewed: the round-2 watch/version machinery is unchanged by round 3 except the own-byte source; no regression found in the cumulative read.

## Verification runs

- `node --check src/assessment.mjs` → exit 0; `node --check test/assessment-supervisor-events.test.mjs` → exit 0.
- `grep -n "AsyncLocalStorage\|store.put =" src/assessment.mjs` → no output (exit 1).
- `node --test test/assessment-supervisor-events.test.mjs` → **14 tests, 14 pass, 0 fail, 0 cancelled, 0 skipped**.
- `npm test` → **1410 tests, 1410 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, exit 0** (~19.2 s).
- Red check: head test file against the `5326666` tree in `/tmp` → **13 pass / 1 fail**, and the only failure is the new "submitting and claiming" test — the regression test pins the S1 fix.
- Probes: byte-exactness (Unicode, `put`/`submit`/`claim`), mixed `submit`+`claim`+`put` settle, and same-instance concurrent-writer attribution (N1).
- Read `createAssessmentStore`/`withLock`, all store mutators, the supervisor tick loop, the advisory review-gate `save`, and the server worker handler.

## Findings

### N1 (note) — `writtenBytes()` is store-instance-global, so a same-instance writer outside the tick is counted as own

**File:** `src/assessment.mjs:1445` (before/after window; counter at `:271`)

`ownBytes` is `after − before` on a counter that every `write()` on that store object increments. A same-instance writer that appends while `a.tick()` is awaited but is not part of the tick's logical work has its bytes added to `ownBytes`; because the file then grew by exactly those bytes, `ownWritesOnly` (`:1458`) is true and the follow-up is suppressed — the external change is processed only at the next interval tick. Probe 2: a `setImmediate` `store.put` through the same store instance during the follow-up landed in the file and the chain stopped at 2 ticks. This is **not reachable today**: the worker handler only lists (`src/server.mjs:418-423`), assessment HTTP routes are GET-only, and CLI/hermes writers hold separate store instances. This is the round-2 N1 corner narrowed to same-instance concurrency; a per-tick write token or a store write sequence would remove it, but that is more API than the brief asked for. No action required now.

### N2 (note) — optional round-2 C3 remains: absent store + null-filename event is still ignored

**File:** `src/assessment.mjs:1412`

The watcher filter returns early when `version` and `storeVersion` are both `null` and `filename == null`. If the store file is absent and a platform delivers a null-filename create event before `stat` can see the file, no tick is requested and wake-up waits for the interval tick (default 2 s). The brief marked this item optional; the existing null-filename test (`test/...:192`) starts from an existing file, so it still passes. Recorded as carryover, not a defect.

## Unverified

- Real Linux `fs.watch` delivery; the event path is exercised through the injected fake watcher, and the null-filename case is synthetic.
- A live advisory review-gate tick with real fleet/roles/JEV/dispatch inputs; termination is inferred from code plus the synthetic always-writes and mixed-write tests, not a running supervisor against a real verifying job.
- Real dispatch spawn / `bin/agent-project --bg` and multi-process append races; a second store instance covered the "external writer" semantics but not concurrent OS-level appends.
- Whether any future in-worker writer will share the supervisor's store instance (N1 is a design observation from a probe).
- No servers started on 7317/7417 and no end-to-end dashboard verification, per constraints.
