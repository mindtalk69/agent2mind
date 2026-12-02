# Independent re-review of CI1 after fix round 3 (final) — r4

- branch: `agent/codex/coordination-intake-once-fix3-r08efcffa01d7aa56`
- base: `bce1b9b`, head: `d37d158` (rounds `cec1130`, `67fe4b2`, `7204fa3`)
- briefs: `tasks/coordination-intake-once.md`, `-fix.md`, `-fix2.md`, `-fix3.md`
- verdict: **accept** (no blocking findings; 3 notes)

I wrote these findings from the diff and the code only. I did not read any other
review report for this revision (none exists yet under `tasks/reviews/`).

## Scope inspected

- `git diff bce1b9b d37d158`: only `src/assessment.mjs` (+169/−36) and
  `test/assessment.test.mjs` (+374). No other files touched.
- Surrounding code at head `d37d158`: `taskRevision` (~155), `stoppedDuringRun`
  (:185), `readDeliveries` (:243), `matchesLegacyDelivery` / `hasDeliveryForJob` /
  `writeDelivery` (:275–295), `readAll` (:298), `backfillDeliveries` (:383),
  `store.submit` (:406), `api.submit` (:1213), intake loop (:1603).
- Ran everything in a detached worktree at `d37d158` (temp dir, project tests
  use temp dirs; no `~/.config/agent2mind` touched, no servers started).

## Checks performed (observed output)

1. Focused suites: `node --test test/assessment.test.mjs
   test/assessment-supervisor.test.mjs test/assessment-store.test.mjs` →
   **80/80 pass, 0 fail**.
2. Full suite: `npm test` → **1676/1676 pass, 0 fail**.
3. `node --check src/assessment.mjs` → clean (no output).
4. `gate-push -C <worktree> <brief> bce1b9b d37d158` → exit 0,
   `{"verdict":"accept","failed":"","criteria":{"tests":0.92}}`.
   Caveat: no dispatch brief for this fix is stored in `/srv/orca/briefs/`, so I
   reconstructed the brief faithfully from `tasks/coordination-intake-once-fix3.md`
   (same `Files:` allowlist, same spec); `--dry` offline checks also pass
   (`dry-ok`). The deterministic scope/test-deletion checks therefore ran against
   the real file list; only the brief wording is reconstructed.
5. Base-behavior probe: copied the head test file into a detached `bce1b9b`
   worktree and ran the 5 core CI1 tests there → 4 fail, 1 passes:
   - `cancelled assessment stopped across ticks` fails because the replay
     re-triggers the job (`triggered: [{id, reason: 'task received'}]`, run 2) —
     exactly the production failure from the brief.
   - `accepted legacy ... revision formula change`, `superseded legacy`, and
     `distinct coordination event can reuse the correlation` fail on missing
     receipt/`sourceEventId` behavior; `MCP submission after cancellation`
     passes on both (it guards unchanged behavior, so passing on base is correct).
   - The round-3 backfill tests cannot fail "for the right reason" on base in a
     stronger sense: `backfillDeliveries` does not exist there, so they error at
     the call. The brief's original fail-on-main criteria (cancel-stick,
     revision-change, MCP-resubmit, two-distinct-events) are covered by the 5
     tests above and behave as stated.
6. `grep lastDuplicateSourceEventId` at head → no hits (fully removed).
7. `grep sourceEventId` at head → the only producer is the intake loop (:1606);
   `decide`/reassess (:1377), retry (:1395), plan reassess (:1647) and local
   submit (:1530) pass no `sourceEventId`.
8. `readCoordination` always assigns an event id (`input.id || generated...`,
   `src/coordination.mjs:145`), so `sourceEventId: e.id` is never undefined for
   real coordination events.

## Lead questions

### 1. Legacy jobs, cancel-stick, revision change, wrong swallowing

After deploy every existing job lacks `sourceEventId`. The first post-deploy
intake tick calls `backfillDeliveries` (:1604, :383), which writes one receipt
per in-window event whose `correlationId`+`taskId` matches an existing job, then
creates the deliveries file so it never runs again. From then on:

- Replay of a recorded event hits the receipt check (:408–412) and returns
  duplicate **before any state or revision comparison**, so a replay can neither
  reopen a cancelled/superseded legacy job nor re-create a finished one after a
  revision-formula change.
- A legacy job missed by the backfill (its event already aged out of the
  500-event replay window, or the log was unreadable on that tick) has no
  receipt, so the fallback (:416–421) matches it by `[correlationId, taskId]`
  and also returns duplicate in any state, before the revision check. Cancel
  still sticks; revision change still cannot re-create.
- Gate review / retry / reassign do not pass `sourceEventId`, and the legacy
  check is inside `if (sourceEventId)` (:416), so they can never be swallowed by
  it. They take the generic rule (:426), which I verified is exactly equivalent
  to the base rule (see Q5). Deliberate resubmission with a **new** correlation
  misses both checks and creates a new run from a cancelled job (tested).
- Residual edge (note N3, not blocking): a backfill-missed receipt-less job hit
  by a *distinct* event that *reuses* its correlation is swallowed as duplicate.
  The brief's resubmission criterion requires different correlations, the
  protocol uses one correlation per objective, and the swallow direction is the
  safe one (no dispatch without a decision).

### 2. Delivery index consistency

- Incremental reads: same dev/ino, size growth, last-4KB fingerprint of the
  previously-read prefix must match, else reload from offset 0 (:250–265). An
  in-place rewrite with same inode and larger size but different content
  reloads from 0 — covered by the `in-place rewrite` test.
- Provisional last line: the unterminated tail is kept in `trailingDelivery`
  (:264) and consulted by both the receipt check (:410) and `hasDeliveryForJob`
  (:277); the next read re-reads from the pre-tail offset, so a completed line
  is parsed exactly once and `writeDelivery` never appends a duplicate (the
  `no extra receipt lines` test replays across ticks).
- Failed read: `readDeliveries` returns the error without touching `deliveries`,
  `trailingDelivery` or the snapshot; `submit` with `sourceEventId` then throws
  (:414) instead of deciding on a stale index, and the intake loop's `catch {}`
  defers the whole tick. Without `sourceEventId`, `readAll()` keeps the old
  ST1 fail-soft behavior — unchanged from base. The `unreadable receipt file`
  test asserts known deliveries stay duplicate, new ones throw, and the store
  file is byte-identical.
- Receipt/job disagreement: a receipt whose job write failed (or whose job was
  removed) still counts as received and returns `{duplicate: true, job: null}`
  (:411–412, documented one-line comment). This is a deliberate fail-closed
  disagreement, and `api.submit` handles the null job (intake only checks
  `r.ok && !r.duplicate`).
- I found no path where a successful `submit` leaves the in-memory `deliveries`
  map disagreeing with the file: every append updates the map in the same step
  (:286–295), every read refreshes the snapshot, and both writers hold the
  store lock.

### 3. `lastDuplicateSourceEventId` growth / race

There is nothing to race: the symbol does not exist at head (removed in fix
round 1 per `-fix.md` §3, confirmed by grep). The duplicate-revision path
(:426–428) performs **no job write at all** — it appends one receipt for the
new event and returns a clone — so it cannot trip `AssessmentRunStopped` or the
stale-run guard in `put(duringRun)`, and it cannot repeat per tick because the
next tick short-circuits on the receipt check. Store-growth concern is covered
by the `no extra receipt lines` test. No finding.

### 4. Generic duplicate-rule change (scope check)

Base:

```js
if (existing && !reassess && existing.state !== 'cancelled' && existing.state !== 'superseded') { ...duplicate... }
if (existing && reassess && ACTIVE_STATES.has(existing.state)) return duplicate;
```

Head (:426):

```js
if (existing && (reassess ? ACTIVE_STATES.has(existing.state) : !stoppedDuringRun(existing))) { writeDelivery(...); return duplicate; }
```

`stoppedDuringRun` (:185) is `cancelled || superseded`, so `!stoppedDuringRun`
is exactly `state !== 'cancelled' && state !== 'superseded'` — the non-reassess
branch is logically identical, and the reassess branch is identical. The only
delta is the (no-op for non-coordination calls) `writeDelivery`, which returns
early when `sourceEventId` is null. Conclusion: **no behavior change for MCP,
local, retry, reassign or gate-review submits**; no new resubmittable state, no
new duplicate state. The change is a pure refactor that shares the two old
branches. No finding.

### 5. New-test coverage of the four brief criteria

| Brief criterion | Test (head file line) | Result |
|---|---|---|
| Cancel sticks across ticks | `coordination replay leaves a cancelled assessment stopped across ticks` (:340) | fails on base (re-triggered), passes on head |
| Accepted + revision change → no new job | `... accepted legacy assessment closed after a revision formula change` (:360) | fails on base, passes on head |
| MCP resubmit after cancel still works | `an MCP submission after cancellation starts a new run` (:381) | passes on both (unchanged-behavior guard) |
| Two distinct events both taken in | `a distinct coordination event can reuse the correlation...` (:480) plus tick-`once` test (:328) | fails on base, passes on head |

Plus fix-round regression tests: backfill (:418), backfill-once (:451),
compaction+restart (:501), receipt-EIO-before-job (:536), missing-job receipt
(:576), failed-store-read writes nothing (:598), no per-tick receipt growth
(:633), in-place rewrite reload (:660), unreadable receipts fail closed (:687).

## Prior-round rejects — resolution

- dsh r1 **B1** (receipts rebuilt from jobs; compaction drops them → reopen):
  resolved by design — receipts live in `assessment-deliveries.jsonl`, never
  derived from the job file; the compaction test replays after a
  latest-record-per-job rewrite.
- dsh r1 **B2** (no compaction test): resolved — `:501` compacts then restarts.
- dsh r1 **B3** (MCP resubmit / superseded-legacy unnamed): resolved — named
  tests at `:381` and `:396`.
- kimi r1 **B1** (`lastDuplicateSourceEventId` job-snapshot write; stale cache
  undoes cancel): resolved — symbol removed; duplicate path writes no job
  record; `:598` asserts the store file is untouched after a failed read.
- kimi r1 **B2** (index not updated → per-tick repeat): resolved — `writeDelivery`
  updates the in-memory map synchronously; `:633` asserts no extra lines.
- kimi r2 **B1** (receipt-after-job ordering; EIO + correlation replace →
  reopen): resolved — receipt appended before the job write (:441 before :449),
  throw leaves no job, and a receipt without a job counts as received; `:536`
  and `:576` cover both halves.
- dsh r3 **B1** (legacy branch overwrites correlation, writes no receipt →
  reopen): resolved — backfill (:383) plus receipt-before-job.
- dsh r3 **B2** (legacy fallback swallows correlation-reusing distinct event for
  jobs *with* receipts): resolved — the `!hasDeliveryForJob` guard (:418);
  `:480` covers it.
- dsh r3 **N1** (fingerprint in `readDeliveries`): done (:251, :261–262);
  `:660` covers it.
- muse r2 accept **N1** (backup-critical note): present (:171–172). **N2**
  (receipt before job): done (:441).

## Findings

### N1 (note) — `src/assessment.mjs:172`: deliveries-file loss plus a correlation change can still reopen
A receipt-less replay after the deliveries file is lost (not just unreadable —
unreadable throws fail-closed at :414) falls through to the legacy check; if the
lineage's `correlationId` was also replaced in the meantime, neither check
matches and a cancelled job re-queues. That is exactly the documented
backup-critical residual (header comment), reachable only by losing the file
*and* changing the correlation *and* replaying. The fix2 ordering (receipt
before job) already shrinks the window to out-of-band loss. Accepted; no code
change asked — backups must include the deliveries file alongside the store.
Scenario: restore `assessments.jsonl` without `assessment-deliveries.jsonl`,
replay e-1/c-1 after e-2/c-2 resubmission + cancel → new run.

### N2 (note) — `src/assessment.mjs:251`: fingerprint covers only the last 4 KB
A same-size, same-inode rewrite that preserves the trailing 4 KB while changing
earlier bytes is not detected and keeps the stale index. Same pattern and
limitation as the pre-existing `readAll` fingerprint; receipts are append-only
in every writer path, and the fix3 acceptance case (rewritten prefix, larger
size) is detected and covered by test. Adversarial only; no change asked.

### N3 (note) — `src/assessment.mjs:418`: a backfill-missed legacy job swallows a correlation-reusing distinct event
If a pre-deploy job never got a backfill receipt (its event had aged out of the
replay window before the first post-deploy tick) and a later *distinct* event
reuses its `correlationId` for the same task, the legacy fallback returns
duplicate and the resubmission never runs. Safe direction (no unsupervised
dispatch), out of the brief's scope (criterion 4 requires different
correlations; one correlation identifies one objective), and self-healing: any
later event with a fresh correlation is taken in normally. No change asked.

## Areas not verified

- Real multi-process concurrency (two runners racing `backfillDeliveries` /
  `submit`): single-process tests only; the shared store lock is the same
  mechanism as the pre-existing code.
- Production replay shape (full 500-event window, real log compaction) beyond
  the mocked `readEvents` harnesses.
- JEV/dispatch behavior past the mocked assessor (mocked by design in this
  suite).
- The gate-push model score ran against a brief reconstructed from
  `tasks/coordination-intake-once-fix3.md` (identical `Files:` and spec; the
  original dispatch text is not stored in `/srv/orca/briefs/`).

## Verdict

**Accept.** Cancel sticks, revision changes cannot re-create finished lineages,
MCP/local/retry/reassign/gate paths are byte-for-byte behavior-equivalent to
base, every prior-round blocking finding is resolved with a named test, and the
full suite is green (1676/1676) with the gate accepting.
