# Review: store-cache-fix round 2 (agent/copilot/store-cache-fix @ c977620 vs base a620968)

**Verdict: ACCEPT** — both round-1 defects are fixed as briefed, no regressions, scope clean.
**Reviewer:** muse/spark · **Task:** store-cache-fix · **Base:** a620968 · **Head:** c977620
**Brief:** `tasks/agent-copilot-store-cache-fix.md` (fix brief: muse B1 + dsh N2) · **Worker this round:** mai-code-2 via Copilot Auto (per lead notes; round 1 ran on GPT-6.1-Terra — judged the same way: against the brief, not the model)
**Original brief:** `tasks/agent-copilot-store-cache.md` · **Round-1 reviews:** `tasks/reviews/store-cache-muse-review-2026-11-28.md` (REJECT, B1), `tasks/reviews/store-cache-dsh-review-2026-11-28.md` (accept with N1/N2 notes)

## Scope kept

`git diff --stat a620968 c977620` touches exactly two files, both in the fix brief's Files list:
`src/assessment.mjs` (+34/−15, `readAll` closure only) and
`test/assessment-store-cache.test.mjs` (2 new tests + updated append-path assertions).
`git diff --check` clean, no new dependency (`createHash` was already imported at
`src/assessment.mjs:3`), no file-format or API change. The full T13c diff
`0574304..c977620` is the original T13c implementation (already round-1 reviewed) plus this
fix delta plus the two docs commits carrying the briefs — nothing else.

## What passes (verified by running, not by reading)

- `node --check src/assessment.mjs` — clean.
- `node --test test/assessment-store-cache.test.mjs` — **7/7 pass** (5 carried over, 2 new).
- `npm test` — **1226/1226 pass**, 0 fail (round 1 was 1224; +2 are the new regression tests).
- Own independent probes (oracle: expected job lists, `/tmp/r2-store-cache-probe.mjs`, `/tmp/r2-edge.mjs`):
  B1 scenario (same-inode truncate + larger rewrite) returns exactly the new jobs, no resurrected
  `old`, no dropped `new-a`; N2 scenario (same size + forced same mtime) returns the new job;
  genuine append still parses only the 2 new lines; unchanged `list()`/`get()` performs zero
  `JSON.parse` calls (cheap path: one small probe read, no re-parse).

## Brief verification

- B1 (growth path verifies already-read bytes): **pass**. On same dev/ino with `size >= snapshot.size`,
  `readAll` re-reads the last ≤4 KiB before the old offset and compares its sha256 against the stored
  fingerprint (`src/assessment.mjs:206-211`); on mismatch it takes the full-reload path
  (`:212-217`), which clears the map, tail and tailUndo before parsing from 0. My B1 probe confirms
  the exact failure from round 1 is gone.
- dsh N2 (unchanged path gets the same check): **pass**. The fingerprint comparison runs before the
  size+mtime fast path, so a same-size rewrite with an unchanged mtime now reloads
  (`:212-214`). My N2 probe (same ino/size/mtimeMs asserted before the read) confirms detection.
- Cheap when nothing changed: **pass**. Unchanged file costs one `open`+`fstat`+small probe read and
  zero parses (probe-verified above); the updated first test pins this
  (`test/assessment-store-cache.test.mjs:28-29`).
- Tests for both scenarios committed: **pass** (`:79-87` larger rewrite with same-inode assert;
  `:89-103` same-size/same-mtime with all three equalities asserted).
- Existing cases still pass; no re-parse on unchanged: covered by the 7/7 file run and the full suite.

## Findings

### N1 (note) — rewrite confined outside the trailing 4 KiB window with same size+mtime is still missed
**File:** `src/assessment.mjs:209`

The probe covers only `[offset-4096, offset)`. I confirmed with a probe: a 10045-byte file whose
first record changed `old`→`new` (same length, so same size and forced same mtime, last 4 KiB
byte-identical) is served stale (`["old","tail"]`). This is the exact trade-off the fix brief
prescribed ("fingerprint of the last 4 KiB", "one small read per call, never a full re-parse"),
and triggering it needs size, mtime tick, *and* window placement to all coincide — narrower than
either briefed scenario, with no in-repo writer doing in-place rewrites at all. Not a defect
against this brief; noted so a future compaction-style writer knows the window exists.

Prior round-1 notes disposition (not re-filed — unchanged by this delta, still true, still
non-blocking): dsh N1 / muse N2, warm `list()` stays O(unique jobs) via brief-mandated
`structuredClone`; muse N1 was promoted to a brief requirement (dsh N2) and is now fixed above.

## Karpathy-guidelines (AGENTS.md rule 10) read

1. Think before coding — the probe/fingerprint/reload interplay covers growth, torn-tail and
   provisional-tail states without disturbing them; the incremental path still prepends `tail` and
   still honors `tailUndo`. 2. Simplicity — two small closures (`fingerprint`, `readRange`),
   no new imports, no format change. 3. Surgical — only the `readAll` closure plus tests.
   4. Goals — one committed regression test per briefed scenario, each asserting its setup
   (same inode; same ino/size/mtimeMs) so the tests cannot pass vacuously.

## Checks performed

- `node --check src/assessment.mjs` (pass)
- `node --test test/assessment-store-cache.test.mjs` (7 pass)
- `npm test` (1226 pass / 0 fail)
- Own probes: B1 larger-rewrite reload, N2 same-size/same-mtime reload, append parses only new
  lines (2 parses), unchanged path zero parses, pre-window residual edge characterized
- `git diff --stat/--check/--name-only` scope check (2 files, both in brief's Files list)

## Not verified

- Multi-process lock contention / crash-mid-append recovery beyond what the unit tests simulate.
- The brief's 26k-job timing shape on this head (live store regime); the cache contract, not the
  speedup, is what this round was asked to judge.
- Ports 7317/7417 untouched; no network used.
