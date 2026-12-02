# Task: ST1 follow-ups: no partial store after a missing file; CLI reports a store read error cleanly (ST1b)

Type: core

## Goal
Two review notes on ST1 (merged 2b72bc8):
- **grok N1** (`agent/grok/review-st1-store-growth-r2-a`): a `put`/`submit` while the store path is missing (e.g. the
  operator moved it aside to compact) creates a new file containing only that one record (`write`, `src/assessment.mjs`
  ~351, `appendFileSync`). The next `readAll` sees a new inode, reloads from offset 0 and the cache loses every job the
  write did not contain.
- **codebuddy B2** (`agent/codebuddy/review-st1-store-growth-r2-b`): a first load that fails for a reason other than
  `ENOENT` throws a descriptive error (correct), but `src/hermes-cli.mjs` (~65) and `node src/cli.mjs hermes tick` call
  `store.get`/`store.list`/`assessor.tick()` without a catch, so the operator sees a raw stack trace.

Files:
- src/assessment.mjs
- src/hermes-cli.mjs
- test/assessment-store.test.mjs

## Spec
1. In the store's `write`, if the store had been loaded before (a snapshot exists) and the file is now missing, do not
   create a new file: throw an error naming the file ("assessment store <file> is missing; it was loaded before, so a
   write now would create a partial store. Restore or recreate it first."). A store that never existed (first write
   ever, no snapshot) is created as today. The supervisor tick already catches per-job errors; make sure a tick that
   hits this error reports it and does not crash the service.
2. In `src/hermes-cli.mjs`, wrap the store/assessor calls: on an error print one line `hermes: <message>` to stderr
   and exit 1 (no stack trace). Apply the same to the `hermes tick` path if it is in `src/hermes-cli.mjs`; if it is in
   `src/cli.mjs`, say so in the summary and leave it (that file is out of scope).
3. No other change.

## Acceptance criteria
- [ ] Test (fails on main): load a store with jobs, move the file away, call `put` → throws the named error, no new
      file is created; move it back → reads all jobs.
- [ ] Test: a brand-new store path (never loaded) still accepts the first write.
- [ ] Test: running `node src/hermes-cli.mjs` with `AGENT2MIND_ASSESSMENTS` pointing at a directory prints a single
      `hermes:` line to stderr, no `at ` stack lines, and exits 1.
- [ ] Existing tests pass; `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/assessment-store.test.mjs test/assessment.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Tests use temp dirs; do not touch `~/.config/agent2mind/`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
