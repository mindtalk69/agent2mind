# Round-2 independent review: store-cache-fix (copilot c977620 vs base a620968, PRD T13c)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** store-cache-fix
- **Base:** `a620968` (`agent/copilot/store-cache`)
- **Head:** `c977620` (`agent/copilot/store-cache-fix`)
- **Fix brief:** `tasks/agent-copilot-store-cache-fix.md` (committed on main; the muse-B1 + dsh-N2 fix brief)
- **Original brief:** `tasks/agent-copilot-store-cache.md` (PRD T13c)
- **Full T13c range also reviewed:** `git diff 0574304 c977620`
- **Verdict:** **ACCEPT** — the two named defects (muse B1, dsh N2) are fixed and the fix is cheap on the unchanged path. No blocking and no should-fix findings. Two notes remain: the fingerprint window is only the trailing 4 KiB, and the updated fast-path test does not pin the "one small read" cost.
- Read-only review. Only the two report files were written. No server on 7317/7417, no external network, no implementation file touched.

## Context

Round 2 of PRD T13c. Round 1 (`agent/muse/review-store-cache`, REJECT) found **B1**: a same-inode
truncate-and-rewrite to a *larger* file was treated as an append, resurrecting old jobs and slicing
new ones mid-line. Round 1's dsh review accepted with **N2**: a same-size rewrite inside one mtime
tick was served stale. The fix brief asks for a fingerprint of the bytes before the cached offset on
both the growth and the unchanged paths, a full reload on mismatch, one small read per unchanged
call, and regression tests for both scenarios. The lead notes say the worker ran on `mai-code-2`;
`docs/agents/fleet.json:214` pins that model and the commit is authored by `orca-agent`, but I did
not inspect the live Copilot process, so worker attribution is taken from the lead/brief and the
pin, not independently observed.

## Scope and diff

- `git diff --stat a620968 c977620` is 2 files, +66/−18: `src/assessment.mjs` and
  `test/assessment-store-cache.test.mjs`. Both are in the fix brief's `Files:` allowlist.
- `git diff --check a620968 c977620` is clean. `package.json`/lockfiles are unchanged; the diff adds
  no dependency and no secret.
- The full T13c range `git diff --stat 0574304 c977620` is 3 files, +253/−13: the two above plus the
  lead's `tasks/agent-copilot-store-cache.md` brief (documentation, not implementation). The original
  cache implementation at `a620968` and the fix at `c977620` were both read in context: `withLock`,
  `readAll`, `write`, all `readAll()`/`store.get()`/`store.list()` call sites in `src/assessment.mjs`,
  `claim`, `claimCompletion`, and the store's public API. The original cache's clone-on-return
  additions (`list`/`get`/`submit`/`claim`/`claimCompletion`) still trace to the original brief's
  item 4 and are unchanged by this fix.

## What the fix does, and why the two named defects are closed

`fingerprint(data)` hashes the last ≤4,096 bytes of a buffer (`src/assessment.mjs:188`), and
`readRange` reads an exact byte range with partial-read handling (`:189-198`). On each `readAll()`:

1. `fstat` the open file; `sameFile` requires the same dev/ino, a non-shrinking size, and the cached
   offset still equal to the cached size (`:206-207`).
2. When `sameFile`, read the ≤4,096 bytes ending at the cached offset and compare their fingerprint
   with the stored one (`:208-211`).
3. `reload` is forced by a new/shrunk/replaced file, a prefix mismatch, or an equal size with a
   changed mtime (`:212-213`).
4. If the size and mtime are equal and the prefix matches, return the in-memory map without parsing
   (`:214`) — one small read, no re-parse.
5. Otherwise read from the cached offset (append) or from 0 (reload), and store the fingerprint of
   the last ≤4,096 bytes ending at the new offset (`:240-248`).

That closes the named B1 case (growth no longer trusts the old offset without checking the bytes
before it) and the named N2 case (an equal size/mtime no longer means "unchanged" without a content
check). The check is performed on both paths, as the lead notes require.

## Brief verification

| Brief item | Result | Evidence |
|---|---|---|
| B1: truncate in place and rewrite larger with different jobs → full reload, no resurrected/dropped jobs | **pass** | Committed test `truncate and rewrite to a larger file reloads instead of reading an append` (7/7 suite). My probe on a 13-byte→64-byte same-inode rewrite returned exactly `new-a`, `new-b`; a 100-record→150-record same-inode rewrite returned all 150 `new-*` jobs and no `job-*`. |
| N2: same-size in-place rewrite with the same mtime → detected | **pass** | Committed test forces `utimesSync` back to the same timestamp and expects the new record; it passes. My probe with a 23-byte file and an 8,490-byte file (change inside the trailing 4 KiB) both served the new record. |
| same fingerprint check on the unchanged path | **pass** | `src/assessment.mjs:208-214`; unchanged 23-byte and 8,490-byte fixtures both hit the fast path only when the probe matched. |
| full reload on mismatch | **pass** | `src/assessment.mjs:212-219`; probes D/E (growth) reloaded and discarded the old map. |
| cheap when nothing changed: one small read, no re-parse | **pass** | Probe: 8,490-byte file, three unchanged reads each did exactly one 4,096-byte `readSync` at position 4,394 and **0** `JSON.parse` calls. The 23-byte file did one whole-file (168-byte) read per call and 0 parses. |
| existing cases still pass | **pass** | `node --test test/assessment-store-cache.test.mjs`: 7 tests, 7 pass, 0 fail (174 ms). Normal append still reads only the appended 37 bytes, keeps the old jobs and adds the new one; torn/split-UTF-8, no-newline, truncation/replacement/removal, and clone-isolation cases unchanged. |
| no other changes; no new dependency; no format/API change | **pass** | Two-file diff in the brief's allowlist; `package.json`/lockfiles unchanged; `git diff --check` clean; no new exports or file-format change. |
| the new tests are real regression tests | **pass** | Running the head test file against the base `a620968` source (throwaway `/tmp` archive) fails 3/7: the updated unchanged-read test and both new tests (`truncate and rewrite to a larger file…`, `same-size rewrite with the same mtime…`). With the head source they pass 7/7. |

Full suite: `npm test` → **1,226 tests, 1,226 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**
(19.3 s). `node --check src/assessment.mjs` → OK. The count is +2 over round 1 (1,224), matching the
two added tests.

## Findings

No blocking findings. No should-fix findings. Two notes:

### N1 (note) — the fingerprint window is only the trailing 4 KiB, so a rewrite that preserves that window is still misread as an append or served stale

**File:** `src/assessment.mjs:209` (probe range) and `src/assessment.mjs:240-247` (stored fingerprint)

**Concrete scenario (reproduced).** Prime an 8,490-byte store of 100 records with `list()`. Rewrite
the file in place, same inode, to 8,527 bytes by changing only the first record's id
(`job-0` → `job-X`, same byte length) and appending one record, keeping the last 4 KiB before the old
EOF byte-identical. The probe at `:209` matches, so `:212-216` takes the growth branch: `list()`
returns stale `job-0` (resurrected), misses `job-X` (dropped), and adds `appended`. The same-size,
same-mtime variant (change only `job-0` to `job-X`, restore `utimesSync`) is also served stale from
the fast path at `:214`. Both were reproduced with throwaway probes.

**Why this is a note, not a blocking finding.** The fix brief explicitly offers "sha256 of the last
4 KiB read, or of the whole read prefix if smaller"; the implementation follows that contract. The
named B1/N2 scenarios and the committed tests use rewrites that change the tail, and those are fixed.
The residual needs a rewrite that changes only bytes outside the trailing 4 KiB while preserving
that window; a full rewrite/compaction of an append-only log will normally change the tail, and the
store's own writer is append-only. A stronger check (fingerprint a longer prefix, or re-read after
the append) would cost the cheap path the brief is trying to preserve. Worth documenting as the
cache's invalidation window.

### N2 (note) — the unchanged-path test checks "no re-parse" but not the "one small read" cost

**File:** `test/assessment-store-cache.test.mjs:28`

**Concrete scenario.** The updated test asserts that `readSync` calls increased and that
`JSON.parse` calls did not (`:28-29`). It does not assert the probe length is ≤4,096 or that exactly
one probe read happens per unchanged call. A future change that fingerprints the whole prefix — reads
the whole file but still returns the cached `jobs` without parsing — would pass this test while
breaking the brief's "cheap: one small read per call". My probe confirms the current head reads 4,096
bytes at `size-4096` and parses 0 for an 8,490-byte file, so the behavior is correct today; asserting
the probe call's length/position (and count) would pin it. Not blocking: the correctness defect the
test targets (re-parse / stale map) is covered.

## Karpathy guidelines (AGENTS.md "Current direction" rule 10)

1. **Think before coding.** The fingerprint/`readRange` state is derived from the existing
   snapshot/tail model, and both the growth and unchanged paths are handled; the two named failure
   modes have a direct check.
2. **Simplicity first.** One helper, one hash of a bounded window, one new snapshot field — no new
   config, dependency or abstraction. The redundant size/mtime terms at `:214` are harmless.
3. **Surgical changes.** Only the two files in the fix brief; no adjacent refactor, no behavior or
   format change outside `createAssessmentStore`'s read path.
4. **Goal-driven execution with verification.** Each brief bullet has a committed test; the new
   tests fail on the base source and pass on the head. The 800-step differential fuzz against a
   full-read oracle (appends, partial lines, truncations, same-size tail rewrites, grow rewrites,
   inode replacement, unlink/recreate, touches, `put`) produced **0 mismatches**.

## Checks performed

- `git diff a620968 c977620` read in full; full T13c `git diff 0574304 c977620` (src, test, docs
  brief) read; `withLock`, `write`, every `readAll()`/`get()`/`list()` call site, `claim` and
  `claimCompletion` read in context; `git diff --check` clean; `git diff --name-only` = the two
  in-scope files; no package/lock/dependency/secret change.
- `node --check src/assessment.mjs` → OK.
- `node --test test/assessment-store-cache.test.mjs` → 7 tests, 7 pass, 0 fail (174 ms).
- `npm test` → 1,226 tests, 1,226 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo (19.3 s).
- Head regression test file against base `a620968` source in a throwaway `/tmp` archive → 4 pass,
  3 fail (the updated unchanged test and both new B1/N2 tests), confirming the new tests reproduce
  the old defects.
- Independent probes under `/tmp` (repo untouched): unchanged small and 8,490-byte files (one
  ≤4,096-byte read per call, 0 parses); normal append (probe + appended-only read, old jobs
  retained); B1 small and large (full reload, no stale/dropped jobs); N2 small and large-tail (new
  record); residual N1 cases (stale `job-0` with the trailing 4 KiB preserved).
- 800-step differential fuzz against a full-read oracle → 0 mismatches.
- 100k-line synthetic measurement (9.88 MB, 10k unique ids): first `list()` 174.7 ms, repeated
  23.1 ms / 25.5 ms (the warm cost is `structuredClone` per unique job, as in round 1).

## Areas not verified

- A concurrent in-place rewrite between the probe read (`src/assessment.mjs:209`) and the appended
  read (`:216`): the check and the read are not atomic, so a writer rewriting the file inside that
  window could still be parsed as an append. I did not reproduce this deterministically without
  instrumenting `readSync`; the named B1 case (rewrite between calls) is fixed. The store's own
  writer is append-only and serialized by `withLock`, so this would need a third-party rebuilder.
- A live supervisor tick / multi-process writer on the deployed service; no server or network was
  used. Appends from a separate OS process were not re-run in this round (round 1's dsh review did
  that); the in-process tests and my probes cover the cache logic.
- The real 148.8 MB/26,402-line `~/.config/agent2mind/assessments.jsonl`; I used synthetic fixtures,
  including a 100k-line one, and did not re-measure the production file.
- The original T13c brief's implementer measurement report (100k-line first vs repeated) is not in
  this checkout; I reproduced a 100k-line number (above) but did not validate the implementer's
  reported figures.
- Filesystems with different inode/mtime semantics (coarse timestamps, Windows `ino` 0, network
  filesystems); the N1/N2 behavior is demonstrated on this ext4-like filesystem only.
- Worker attribution to `mai-code-2`: taken from `docs/agents/fleet.json:214`, the brief and the
  lead notes; the live Copilot process model was not inspected.
