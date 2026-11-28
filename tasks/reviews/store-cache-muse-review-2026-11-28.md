# Review: store-cache (agent/copilot/store-cache @ a620968 vs base b9189ee)

**Verdict: REJECT** — one blocking invalidation bug (B1). Everything else passes.
**Reviewer:** muse/spark · **Task:** store-cache · **Base:** b9189ee · **Head:** a620968
**Brief:** `tasks/agent-copilot-store-cache.md` · **Worker that ran:** GPT-6.1-Terra via Copilot Auto

## Scope kept

`git diff b9189ee a620968 --stat` touches exactly two files: `src/assessment.mjs`
(+61/−13, all inside `createAssessmentStore`) and the new
`test/assessment-store-cache.test.mjs` (98 lines). No compaction, tick, plan-store,
or server changes. No new dependencies, no file-format or API change. Surgical per
karpathy rule 3; the `structuredClone` additions in `claim`/`claimCompletion` trace
directly to brief item 4 (cache isolation).

## What passes (verified by running, not by reading)

- `node --check src/assessment.mjs` — clean.
- `node --test test/assessment-store-cache.test.mjs` — 5/5 pass (unchanged-cache +
  external append with `readSync` position asserted at old size; torn + split-UTF-8;
  no-newline final record turning torn; truncation/replacement/same-size/missing;
  cross-store `submit` dedup + mutation isolation for list/get/claim/completion).
- `npm test` — **1224/1224 pass**, 0 fail.
- Real 156 MB store file (`~/.config/agent2mind/assessments.jsonl`): `list()` 129 jobs,
  **first call 1971 ms vs repeated call 41.1 ms** (~48×). Corroborates the brief's
  "~2 s per call" and the worker's reported direction (their 100k-line synth: 324 ms
  first vs 59 ms repeated; mine on a 9 MB/100k-line synth: 466 ms first vs 259 ms
  repeated — record size differs; see N2 for why repeated is not ~0).
- Correctness details I checked in code and covered by the committed tests: unchanged
  file served from memory (`src/assessment.mjs:192-193`); growth parsed incrementally
  (`src/assessment.mjs:198-205`); torn tail kept and completed later, with `tailUndo`
  rollback when a provisional tail turns out torn (`src/assessment.mjs:209-228`);
  shrink / inode-change / same-size-mtime-change / missing file all force full reload;
  other-process appends visible on next read; `put`/`submit` under `withLock` become
  visible via the next incremental read; `list()`/`get()`/duplicate-`submit` never
  hand out the cached object (`src/assessment.mjs:249-250,260,262`).

## Findings

### B1 (blocking) — same-inode truncate-and-rewrite to a LARGER file is misread as an append
**File:** `src/assessment.mjs:196-197`

The reload condition only fires when the inode changes, the size *shrinks*, or an
equal size pairs with a changed mtime. A same-inode full rewrite that lands *larger*
(size grew, same dev/ino) takes the incremental path and parses the new content
starting at the *old* byte offset — mid-line — while all pre-rewrite jobs stay in the map.

Concrete scenario (reproduced with a probe script against this head, same inode
confirmed before/after):

1. File holds `{"id":"old","v":1}\n` (17 bytes); `list()` → `[{old}]`, cache primed.
2. Another process runs `fs.writeFileSync(file, <two longer records>)` — `O_TRUNC`,
   same inode, new size > old size, no read in between.
3. `list()` now returns `[{"id":"old","v":1},{"id":"new-b",...}]` — the deleted job
   `old` is **resurrected** and the real job `new-a` is **silently dropped** (its
   first line was sliced mid-line and failed to parse).

The old code re-read the whole file every call, so it could never do this; the brief
requires "behaviour exactly the same" and lists "file truncated/replaced → full
reload" as acceptance. Size+mtime+ino cannot distinguish append-growth from
truncate-then-grow, so the incremental path needs a content check (e.g. remember a
fingerprint of the first few KB at snapshot time and compare it before trusting the
offset; that costs one small read only on the already-dirty path). The committed
"truncation … reload" test only covers shrink-to-smaller, so it gives false
confidence here — please add the larger-rewrite case to it.

### N1 (note) — same-size rewrite inside one mtime tick is missed
**File:** `src/assessment.mjs:192-197`

Equal size + unchanged `mtimeMs` is treated as "unchanged". Two full rewrites of
identical byte length within the same millisecond tick would serve stale data. The
committed test acknowledges the granularity by bumping `utimesSync` +2000 ms.
Exotic enough to note, not to block: no in-repo writer rewrites in place at all.

### N2 (note) — repeated `list()` stays O(records) because of the mandated cloning
**File:** `src/assessment.mjs:249`

My 100k-line synth measured 466 ms first vs 259 ms repeated; the repeat cost is
almost entirely `structuredClone` of every job. That cloning is exactly what brief
item 4 demands (and the mutation-isolation test pins it), so there is nothing to
"fix" — but tick-level callers that only need one job should prefer `get()` (one
clone) over `list()`. On the real 156 MB file the repeat is 41 ms because it holds
only 129 (large) jobs.

## Karpathy-guidelines (AGENTS.md rule 10) read

1. Think before coding — the tail/`tailUndo` design shows the torn-line and
   no-newline cases were thought through, including the tricky
   valid-tail-becomes-torn reversal. 2. Simplicity — proportionate; no speculative
   features. 3. Surgical — only the store closure plus one test file. 4. Goals —
   tests per acceptance bullet plus a measurement. The rejection is not a process
   complaint; it is the one invalidation hole above.

## Checks performed

- `node --check src/assessment.mjs` (pass)
- `node --test test/assessment-store-cache.test.mjs` (5 pass)
- `npm test` (1224 pass / 0 fail)
- Own probe: truncate + larger same-inode rewrite → phantom `old` + dropped `new-a` (B1)
- Own probes: 100k-line synth timing (466 ms / 259 ms); real 156 MB file timing
  (1971 ms / 41.1 ms, 129 jobs)
- `git diff --stat` scope check (2 files, both in brief's Files list)

## Not verified

- Multi-process lock contention / crash-mid-append recovery beyond what the unit
  tests simulate (single-machine, no concurrent supervisor running here).
- Memory footprint with the brief's 26k-job shape — the live file currently holds
  129 jobs, so I could not observe that regime; the retained `Map` is brief-mandated
  anyway.
- Ports 7317/7417 untouched; no network used.
