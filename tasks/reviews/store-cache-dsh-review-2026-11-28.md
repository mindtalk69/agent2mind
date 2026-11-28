# Independent review: store-cache (copilot a620968 vs base b9189ee, PRD T13c)

- Reviewer: `dsh/deepseek-flash`, 2026-11-28
- Branch: `agent/copilot/store-cache`, head `a620968`, base `b9189ee`
- Brief: `tasks/agent-copilot-store-cache.md`, committed on main at `b9189ee` and
  byte-identical to the working copy; PRD T13c
  (`docs/prd/2026-11-27-autonomous-loop.md:102`); AGENTS.md "Current direction"
  rule 10 (karpathy-guidelines)
- Scope: read-only review; wrote only this report and its verdict JSON
- Verdict: **accept** — the brief's acceptance points are implemented, the full
  suite is green, and the cache changes no observable store behaviour I could
  find. Two notes remain (warm `list()` still deep-clones every unique job; a
  same-size in-place rewrite whose mtime is unchanged is served stale); neither
  is blocking and neither is a current production path.

## What was reviewed

`git diff --stat b9189ee a620968` is 2 files, +159/−13:
`src/assessment.mjs` (+61/−13) and `test/assessment-store-cache.test.mjs`
(+98/−0). Both are in the brief's `Files:` allowlist; `package.json`/lockfiles
are unchanged, the diff adds no dependency and no secret, and
`git diff --check b9189ee a620968` is clean. `git log b9189ee..a620968` is the
single implementation commit.

The whole store was read in context: `createAssessmentStore` including
`withLock`, `readAll`, `write`, and every `readAll()`/`store.get()`/`store.list()`
call site in `src/assessment.mjs`; the new test file; and the supervisor/store
lifecycle in `src/assessment.mjs:595-605` and `src/hermes-runtime.mjs:43` (the
store is long-lived per process, so the cache is a real win on repeated ticks,
not a per-request cost).

Provenance note: the lead's notes say the worker that ran was GPT-6.1-Terra via
Copilot Auto rather than the `mai-code-2` lane pin still present at
`docs/agents/fleet.json:214`. T31 is not in this checkout, so I did not verify
the attribution; it does not affect the diff review. The commit is authored by
`orca-agent` and the brief's `Files:` were respected.

The change is a real fix, not a cosmetic one. The old `readAll()` re-read and
`JSON.parse`d the whole file on every call; the new one serves an in-memory `Map`
when dev/ino/size/mtime and the byte offset all match, otherwise reads only
`[snapshot.offset, size)` and keeps a partial last line in `tail` with a
`tailUndo` restore for a previously visible provisional record. `list()`/`get()`
deep-clone what they return, and the same clone was added in `claim` and
`claimCompletion` so a caller mutating a returned job cannot reach the cache.

## Brief verification

| Brief item | Result | Evidence |
|---|---|---|
| Unchanged file → no re-read | **pass** | `src/assessment.mjs:192-193` returns `jobs` on an exact dev/ino/size/mtime/offset match. The committed test mocks `fs.readSync` and asserts the call count does not grow across `list()`/`get()` (`test/assessment-store-cache.test.mjs:20-26`). My probe across 1, 100, 10k and 100k unique-job fixtures counted exactly one `readSync` on the first `list()` and zero on the next two. |
| Appended bytes parsed only (other writers) | **pass** | `src/assessment.mjs:198-205` reads from `snapshot.offset`; `:214-228` parses only complete new lines and keeps the remainder. The test asserts the appended read starts at the old size (`test/assessment-store-cache.test.mjs:27-32`). Probe: a separate Node child appended one line and the parent's next `list()` saw it. |
| Torn last line handled, parsed once complete | **pass** | `tail` is a `Buffer`, so a split UTF-8 sequence is never decoded early; `parse(tail, true)` is provisional and `tailUndo` restores the previous value/absence on the next read (`src/assessment.mjs:209-228`). Tests: split `é` (`test/...:36-44`), a valid final record without a newline that later turns invalid (`:46-54`). Probe: write JSON, read it provisionally, append the newline separately → same result; split mid-string then complete → correct. |
| Shrink / replacement / missing → full reload | **pass** | The reload condition is `!snapshot || dev/ino change || size < snapshot.size || (same size && mtime change)` (`src/assessment.mjs:196-197`); the missing-file catch clears the cache (`:231-236`). Test: truncate, rename-replace, same-size rewrite with a new mtime, unlink, recreate (`test/...:56-74`). Probe: delete → `[]`, recreate → the new job. |
| `submit` of an identical revision still deduplicates | **pass** | `submit` reads through `readAll` under `withLock` and returns `structuredClone(existing)`; `src/assessment.mjs:257-262`. Test: a second store sees `duplicate: true` (`test/...:80-83`). Probe: same-store `submit` twice returned `duplicate: false` then `true` with the same id and one stored row. |
| `list()`/`get()` do not hand out the cached object | **pass** | `:249-250` clone both; `claim`/`claimCompletion` clone before spreading (`:289`, `:299-302`) so nested `task`/`steps` cannot alias the cache. Test mutates `duplicate.job.task.files`, `listed[0].task.files`, `got.task.files`, `claimed.task.files` and `completion.task.files` and re-reads `['a']` (`test/...:76-97`). |
| Writes under `withLock` reflected on the next read | **pass** | `write()` still appends under the existing lock (`src/assessment.mjs:241-246`, `:251-303`); the next `readAll()` sees the size growth and applies the appended line. Probe: `put` → `get` returned the written job; `claim` → `get` returned `state: running`. |
| Measurement: `list()` on 100k lines, first vs repeated | **pass, shape-dependent** | The lead notes carry 324 ms first / 59 ms repeated. On head I measured a 100k-line fixture with 10k unique ids at 280 ms / 44 ms, which matches that order of magnitude. A 100k-line fixture with 100k unique ids is 799-1115 ms first / 480-740 ms repeated because `list()` deep-clones every unique job (finding N1). On the real store (156,016,670 bytes, 26,402 records, only 129 unique ids) head is **1,950 ms cold / 34-44 ms warm**, versus **2,005-2,018 ms per call** for the old full re-read. |
| `node --check src/assessment.mjs` | **pass** | `node --check src/assessment.mjs` → OK. |
| `node --test test/assessment-store-cache.test.mjs` | **pass** | 5 tests, 5 pass, 0 fail (172 ms). |
| `npm test` | **pass** | 1,224 tests, 1,224 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (18.8 s). |

## Findings

### N1 — warm `list()` still deep-clones every unique job per call (note)

File: `src/assessment.mjs:249` (also `:250`)

The cache removes the whole-file re-parse, but `list()` still does

```js
[...readAll().values()].map((job) => structuredClone(job))
```

on every call. The 100k-line/59 ms claim is fixture-shape dependent: 100k lines
that map to 10k unique ids are 280 ms first / 44 ms repeated, while 100k lines
with 100k unique ids are 480-740 ms per repeated `list()`. The real store is
small in unique ids (26,402 records but only **129 unique jobs**), so warm reads
are 34-44 ms — a 46-58× improvement over the 2.0 s full re-read — and the fix
meets the T13c goal on today's data. The residual cost is the brief's own
"never hand out the cached object" requirement, so this is not a defect; it is a
future-growth ceiling: a store with many unique jobs would put a tick-scale
O(unique jobs) copy on every `list()`. A later change could clone lazily/freeze,
but that changes the API and is out of scope here.

Suggested follow-up (not for this task): if unique-job counts grow, keep a
per-call clone budget or document that `list()` is O(unique jobs) with a deep
copy, and include the fixture's unique-id count in any future measurement.

### N2 — a same-size in-place rewrite with an unchanged mtime is served stale (note)

File: `src/assessment.mjs:192` (guard at `:196-197`; test at
`test/assessment-store-cache.test.mjs:66-69`)

The only same-size rewrite detection is the `mtimeMs` comparison. The kernel's
inode timestamp is coarse, so two rapid same-size writes can carry the same
`mtimeMs`; the fast path at `:192-193` then returns the old map. Probe: write a
~100-byte line, read it, rewrite the file with a different id but the same
length, then read → **45/50** fresh stores returned the old job and did not see
the new one. The committed "same-size rewrite" test hides this by forcing the
mtime forward 2 s with `fs.utimesSync` (`test/...:67-68`); a real same-size
rewrite within one timestamp tick would not be detected.

This is a latent edge rather than a current production path: the store's only
writer is the append-only `write()`, compaction is explicitly out of scope, and
the brief's invalidation contract names shrink, inode replacement and missing —
not same-size in-place rewrite. If in-place rewrites are ever allowed, compare
`mtimeNs`/`ctimeNs` (and still document the coarse-timestamp race) or treat any
same-size file as a reload; until then, say in the store comment that a
same-size in-place rewrite is outside the cache contract.

## Checks performed (observed output)

- `git diff --name-only b9189ee a620968` → `src/assessment.mjs`,
  `test/assessment-store-cache.test.mjs` (both in the brief's `Files:`);
  `git diff --numstat` → +61/−13 and +98/−0; `git diff --check` → clean; no
  `package.json`/lockfile or dependency change, no secret-like addition.
- `node --check src/assessment.mjs` → OK.
- `node --test test/assessment-store-cache.test.mjs` → 5 tests, 5 pass, 0 fail,
  0 cancelled, 0 skipped, 0 todo (172 ms).
- `npm test` (`node --test`) → 1,224 tests, 1,224 pass, 0 fail, 0 cancelled,
  0 skipped, 0 todo (18.8 s).
- Real-store measurement (read-only; `~/.config/agent2mind/assessments.jsonl`,
  156,016,670 bytes, 26,402 records, 129 unique ids, last byte `0a`): old
  `readFileSync` + split + parse = 2,018 ms and 2,005 ms for two calls; head
  `createAssessmentStore().list()` = 1,950 ms cold, 44 ms and 39 ms warm (RSS
  682 MB cold, retained heap ~23 MB after GC).
- 100k-line shape probe (`list()` first / second / third): 1 unique id
  219/0.1/0 ms; 100 unique 238/0.7/0.5 ms; 10k unique 280/49/44 ms; 100k unique
  799/480/488 ms (a second run 1,115/723/740 ms). `fs.readSync` count: 1 on the
  first call, unchanged on the next two (the fast path is real).
- Differential fuzz, 4,000 random operations against a full-re-read oracle:
  appends of complete lines, partial lines and completions, no-newline tails,
  truncations, same-size rewrites (with a forced mtime), renames, unlinks and
  touches; `list()` matched the oracle on every step (0 mismatches).
- Tail probes: JSON written without a newline then newline appended separately;
  a line split mid-string then completed; two appends between reads; append then
  truncate back to the previous size → all matched the old full-read result.
- Cross-process append probe: a `node -e` child appended one line; the parent's
  next `list()` saw it. Same-store `submit` twice → duplicate `true`, one row;
  `put` → `get` and `claim` → `get` reflected the write; unlink → `[]`,
  recreate → the new job.
- Scope/time: no servers on 7317/7417, no external network, no implementation
  file edited; `git status` was clean before this report was written.

## Areas not verified

- A live supervisor tick on the deployed service with a real worker appending
  while the cache is warm. I exercised a separate OS process appending and the
  in-process tests, but not a true concurrent partial-write interleaving with a
  running `npm start`/supervisor.
- A real store with many unique jobs. The real file has only 129 unique ids; the
  100k-unique-id cost is synthetic extrapolation (`structuredClone` per job), not
  a production measurement.
- Filesystems with different inode/mtime semantics (coarse timestamps, Windows
  `ino` 0, network filesystems). Finding N2 is demonstrated on this ext4-like
  filesystem only; the underlying coarse-timestamp race is platform dependent.
- In-place rewrite or compaction of `assessments.jsonl`: no such writer exists in
  this checkout and compaction is out of scope, so N2 is a code-level edge, not
  an exercised production path.
- End-to-end PRD T13c HTTP warm-tick timing. The ~2 s figure was measured at the
  store (`list()`), not through `/api/*` or the supervisor tick.
- Dashboard/UI effects (out of scope) and the T31 worker-attribution claim (T31
  is not in this checkout).

## Karpathy guidelines (AGENTS.md rule 10)

The diff is surgical: only `createAssessmentStore` and the two result-returning
methods plus the two write paths that would otherwise alias the cache; no other
module, no format or API change, no dependency. Every added line traces to the
brief's items 1-4. The `tail`/`tailUndo` state is the minimum needed to keep the
old full-read semantics for a torn last line, and the `claim`/`claimCompletion`
clones are required precisely because the new cache would otherwise let a
returned nested object mutate it. Verification is goal-driven: each brief
acceptance point has a test, and the differential fuzz adds an independent
old-vs-new check. N1/N2 are residual properties of the chosen cache contract,
not scope creep.
