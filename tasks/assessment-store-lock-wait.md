# Task: SL1 — store writers no longer give up while another process loads the journal

Type: core

## Goal
"assessment store is locked: …/assessments.jsonl.lock" happened three times on 2026-12-03 (GW1 assess, CR1c
review ingest, GW5 reassign), each time costing a manual reassess. Cause, measured:
- `withLock` in src/assessment.mjs (line ~233) gives up after 100 tries × 20 ms ≈ **2 s**.
- Every locked method (`put`, `submit`, `acknowledgeDispatchAfterCancel`, …, lines ~427–612) calls
  `readAll()` **inside** the lock. A process with a cold cache (every CLI call, and each service after a
  restart) then parses the whole journal while holding the lock: **3.6 s** today for 267 MB
  (7,384 records, 434 jobs).
So any second writer that arrives during a cold load fails, although nothing is wrong.

Files:
- src/assessment.mjs
- test/assessment-store-lock.test.mjs

## Classification and review
- Incorrect-result impact: high (the store is the single source of assessment truth; a lock bug can lose or
  duplicate decisions). Two independent reviewers. Base: main.

## Scope
1. **Warm before locking.** Each locked store method first calls `readAll()` (bringing the snapshot cache up
   to date) **before** `withLock`; inside the lock the existing incremental read then only parses records
   appended since. Correctness must not depend on the pre-read: the inside-lock read stays.
2. **Wait budget.** `withLock` waits up to `A2M_STORE_LOCK_WAIT_MS` (default 15000) with backoff
   (20 ms doubling to at most 250 ms) instead of 100 fixed tries. The stale-lock rule (lock file older than
   30 s is removed) is unchanged. The error message gains the waited time.
3. **Holder diagnostics.** The lock file content is `<pid> <iso time> <method>` (written after `wx` open). On
   timeout the error names that holder. A stale-lock removal is reported once to stderr with the same fields.
4. Out of scope: journal compaction (operational, needs both services stopped; memory note exists).

## Acceptance criteria (each a test in test/assessment-store-lock.test.mjs)
- [ ] A child process holds the lock for 3 s; a `put` in this process waits and succeeds (no error).
- [ ] With `A2M_STORE_LOCK_WAIT_MS=200` and a 1 s holder → error that names the holder's pid and method.
- [ ] A lock file older than 30 s is removed and the write succeeds; stderr names the removed holder.
- [ ] A locked method on a cold store reads the journal before taking the lock (spy/instrument: the full
      parse happens with no lock file present); the inside-lock read sees a record appended in between.
- [ ] Existing store tests pass; `npm test` green.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-store-lock.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Do not change any exported function signature.
