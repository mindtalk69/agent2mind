# Task: shrink live-feed patches, signatures and replay memory (stall fix 7)

Type: core

## Goal
This task covers items 2–4 of `tasks/reports/ql-perf-live-feed-profile.md` §5. With two SSE
subscribers, the dashboard:

- writes patches of 0.8–1.2 MiB on average;
- keeps 200 of them per feed (`LIVE_FEEDS`), which leaves a heap plateau of about 250 MiB and RSS
  peaks of 2.2 GiB;
- runs `JSON.stringify` on the whole ~2.3 MiB coordination snapshot on every poll, only to detect
  changes.

Root cause:

- `collectOnce` (`src/live-state.mjs` ~line 688) puts `agents`, `review` and `counts` in **every**
  patch.
- It also includes the full `coordination` object whenever its JSON differs.
- The coordination value is re-derived at least every 5 s (`LIVE_TTL_MS` in `src/server.mjs`), and
  every `ageMs` field in it moves with `now`. So the JSON differs on every re-derive, and a ~1 MiB
  patch goes out about every 5 s.

## Compatibility contract (must hold)
The browser client (`public/live-store.js` `applyPatch` ~line 438) and the Orca plugin's vendored
copy (`agent2mind-orca/vendor/agent2mind/live-store.js`, **not editable here**) already treat a
missing `agents` / `review` / `counts` / `coordination` in a patch as "unchanged", and keep the
previous value (~lines 535–558). Do not change the message shape in any other way: same types,
fields, `seq` and `revision` semantics, snapshot format, and replay behaviour. No change under
`public/`.

## Change
1. **Leave unchanged sections out.**
   - In `collectOnce`, include `agents`, `review` and `counts` in a patch only when they changed
     since the last emitted message. Compare cheap per-section signatures, and keep the last
     emitted signature on `feed`.
   - Emit a patch only when something is in it: tasks, removed, a section, connection, or
     coordination.
2. **Coordination change detection without a per-poll stringify.**
   - If `raw.coordination === feed.coordination` (the same object reference, as returned by the
     cached `collectCoordinationLive`), it is unchanged. Do not serialize it.
   - On a new reference, compute a signature that **ignores `ageMs` fields** (a `JSON.stringify`
     replacer that drops `ageMs` keys). Memoize it per object in a module-level `WeakMap`, so both
     feeds share one serialization per re-derive.
   - Include `coordination` in a patch when that signature changed. Also include it when the last
     coordination sent is older than **30 s** (`COORDINATION_REFRESH_MS`, overridable with the
     env var `A2M_LIVE_COORDINATION_REFRESH_MS` for tests), so ages shown to clients refresh
     without a per-5 s megabyte patch.
   - `stale` and `active` flags flip at thresholds and are **not** ignored by the signature. A
     flip therefore still goes out at once.
   - Drop the `feed.coordinationSig` string. Keep only the signature and a timestamp.
3. **Serialize once per message.** `src/server.mjs` SSE `send` (~line 664) calls
   `JSON.stringify(data)` for every subscriber. Cache the serialized string per message object
   (a `WeakMap`), so N subscribers cost one stringify. Keep the wire format byte-identical.
4. **Replay byte budget.**
   - `remember()` (`live-state.mjs` ~line 663) bounds `feed.patches` by count only. Add a byte
     budget, `replayBytes`, default 4 MiB, in addition to `replayLimit`.
   - Record each message's serialized size: reuse the step 3 string if it is cheap to share
     through a helper exported from `live-state.mjs`, otherwise use `Buffer.byteLength` of one
     stringify per message.
   - Evict the oldest messages while either limit is exceeded. `patchesAfter` and `missedRange`
     keep their contract: a client asking for an evicted range gets a snapshot (`null` →
     snapshot path).

## Acceptance
- New `test/live-feed-payload.test.mjs`, using `createLiveFeed` with a fake `collect`:
  - (a) A poll where only `ageMs` values change in coordination (same events) emits **no** patch.
    After `A2M_LIVE_COORDINATION_REFRESH_MS` (set to e.g. 200 ms) it emits one with
    `coordination`.
  - (b) A coordination event change, or a `stale` flip, emits a patch with `coordination` at once.
  - (c) An unchanged coordination reference across 50 polls causes zero coordination
    serializations. Assert this through an exported counter or an injected spy.
  - (d) Section omission: a task-only change emits a patch with `tasks` and no
    `agents`/`review`/`counts`. When agents change, the patch includes `agents`.
  - (e) **Client equivalence:**
    - Drive a sequence of 30 polls with mixed changes through the feed.
    - Apply every emitted message with `public/live-store.js` (`applyServerMessage`, after
      `applySnapshot` of the first snapshot).
    - Do the same with a reference feed built from the base commit's `collectOnce` logic. The
      simplest way is to set the new omissions off through an internal option only the test uses.
    - The final client stores must be deep-equal, apart from coordination `ageMs` values.
  - (f) Replay budget: with 64 KiB messages and `replayBytes` 1 MiB, `feed.patches` stays within
    the budget. `patchesAfter(oldEvictedSeq)` returns `null`, and a recent seq returns the
    contiguous tail.
- `test/live-state.test.mjs` and `test/live-store.test.mjs` still pass, and `npm test` is green.
- Report `tasks/reports/ql-perf-live-feed-payload.md`, measured on a scratch dashboard:
  - **Setup:** `PORT=7319`; temp state; a read-only copy of `~/.config/agent2mind/*.jsonl` in a
    temp dir pointed to by `AGENT2MIND_STATE`/`AGENT2MIND_DATA`, as in the profile report §1. The
    copy is the only read, and nothing is ever written there.
  - **Subscribers:** two `curl -N` SSE subscribers, dispatch and orca, for 10 minutes at the base
    commit and at this branch.
  - **Report:** patch count, mean and p95 `data:` line size for `event: patch` (from the captured
    streams), process CPU, and RSS at the end.
  - **Paste the raw command output** for every number. Numbers without raw output will be
    rejected.

## Constraints
- Never write `~/.config/agent2mind`. Never attach to the live 7317 or 7417 processes. No new
  dependency. No change under `public/`.
- Print progress at least every 60 s during measurements, and stop every scratch server.

Files: src/live-state.mjs, src/server.mjs, test/live-feed-payload.test.mjs, tasks/reports/ql-perf-live-feed-payload.md

## How to verify
```bash
node --check src/live-state.mjs && node --check src/server.mjs && node --test test/live-feed-payload.test.mjs test/live-state.test.mjs test/live-store.test.mjs && test -s tasks/reports/ql-perf-live-feed-payload.md && npm test
```
