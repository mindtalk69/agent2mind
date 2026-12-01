# Task: stop the review-gate write loop and make the assessment store readable past 512 MB (ST1)

Type: core

## Goal
On 2026-12-01 `~/.config/agent2mind/assessments.jsonl` reached 537 MB: 72,960 records for 178 jobs (4.5 MB if only the
latest record per job is kept). Two defects:

1. **Write loop.** In the supervisor's review-gate loop (`src/assessment.mjs` ~1346-1349) every gated `verifying`
   implementation whose reviews are not all finished is re-saved on every tick:
   `job = save(job, { steps: { reviewGate: gate } })`, even when `gate.jobs` is unchanged. Each save appends the full
   job (~14 KB) with only `updatedAt` changed. Two services tick about once a second, so one parent with a queued
   review wrote 95 of the last 200 records (`asm-jev-escalation-research-0d2b6b1643002367`, ~9 KB/s, ~650 MB/day).
2. **Silent empty store.** `createAssessmentStore().readAll` (~210-268) decodes the whole file with
   `raw.subarray(...).toString('utf8').split('\n')`. Above V8's max string length (~512 MiB) that throws, the `catch`
   returns an empty `Map` and drops the snapshot. A fresh process (MCP `assessment_decide`, a service restart) then sees
   **zero jobs** ("unknown assessment"); a restarted supervisor would run on an empty store. The running services only
   survive because they read incrementally.

Files:
- src/assessment.mjs
- test/assessment-store.test.mjs

## Spec
1. **Gate save only on change.** In the review-gate loop, save `steps.reviewGate` only when the stored gate differs
   from the new one (compare `jobs` ids and order; the rest of the gate object is unchanged by this step). When nothing
   changed, keep using the stored `job` and continue the loop as today (the `failed`/`finished`/verdict logic below is
   unchanged). No other write in the loop changes.
2. **Line-wise parse.** In `readAll`, parse the buffer line by line (find each `\n` with `Buffer#indexOf` and decode
   one line at a time) instead of decoding the whole buffer into one string. Same results for every existing case:
   incremental tail reads, the provisional last line (`tailUndo`), malformed lines skipped, fingerprint/snapshot logic.
3. **No silent empty store on a read error.** If reading fails after a store was already loaded, keep the previous
   `jobs` (do not replace them with an empty map). On a first load that fails for a reason other than "file does not
   exist" (`ENOENT` keeps returning an empty map as today), throw an error naming the file, so callers report it
   instead of acting on zero jobs.
4. No change to the record format, `put`/locking, `AssessmentRunStopped`, or any other supervisor step. No compaction
   in this task (the operator compacts the live file separately).

## Acceptance criteria
- [ ] Test (fails on main): a supervisor with one gated `verifying` implementation whose single review job stays
      `qualified` across 5 ticks appends at most one record for that implementation (count records by id in the store
      file before/after).
- [ ] Test (fails on main): `readAll` handles a record set decoded line by line. Use an injected small limit or a
      store whose lines are parsed without `toString` of the whole buffer: e.g. stub `Buffer.prototype.toString` in the
      test to throw when called on a buffer longer than 1 MB, write 2 MB of records, and assert `list()` returns them
      all (fails on main because the whole-buffer decode throws and the store comes back empty).
- [ ] Test: a missing store file still gives `list()` → `[]`; an unreadable existing file (e.g. a directory at the
      path) on first load throws instead of returning `[]`.
- [ ] Existing `test/assessment*.test.mjs`, `test/reviewer-gate.test.mjs`, `test/review-gate.test.mjs` pass;
      `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment-store.test.mjs test/reviewer-gate.test.mjs test/review-gate.test.mjs && npm test
```

## Constraints
- Only the files above (create `test/assessment-store.test.mjs` if it does not exist). No new dependency.
- Do not read, edit or copy `~/.config/agent2mind/assessments.jsonl`; tests use temp dirs.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
