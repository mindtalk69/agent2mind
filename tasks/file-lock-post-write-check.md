# Task: SL3 — confirm lock ownership after writing the holder line, before running fn

Type: core

## Goal
SL2b (merged 6d9249a) takes over a lock only when its holder is dead, or when the holder line is empty and the lock is
older than `staleMs` (30 s). Both SL2b reviewers (dsh N1, opencode note) pointed at the gap that remains in
`withFileLock` (`src/file-lock.mjs` ~84–107):

1. A creates the lock with `openSync(lock, 'wx')`. The file is empty.
2. A is suspended for more than 30 s before `writeFileSync(fd, holder)` (SIGSTOP, swap, a VM pause).
3. B sees an empty holder line with an old mtime, treats it as stale, removes it and creates its own lock.
4. A resumes, writes its holder line into the now-unlinked inode, and runs `fn` while B runs `fn` too.

Once A's holder line is in the file, A cannot be taken over (its pid is alive). So the only unsafe window is between
`openSync` and the end of the write, and one check after the write closes it.

Files:
- src/file-lock.mjs
- test/file-lock.test.mjs

## Scope
1. After `fs.writeFileSync(fd, …)` and before `fn()`, check `sameInode(owner, fs.statSync(lock))`. If the stat fails or the
   inode differs, we lost the lock before we could name ourselves:
   - do not run `fn`;
   - do not unlink `lock` (it is someone else's now, or gone);
   - close `fd`, write `lost <label> lock before <method> started; retrying` to stderr, and continue the acquire loop under the
     same wait budget (the loop's existing timeout and error text apply).
2. The `finally` release path must not also log `lost <label> lock during <method>` for this case (one line per event).
3. Add one short comment that names the invariant: after the check, the lock holds a live pid, so no waiter can take it over.
4. No other behaviour changes: stale rules, takeover lock, backoff, wait budget, error texts, release.

## Acceptance criteria (each a test in test/file-lock.test.mjs)
- [ ] Lost before write: wrap `fs.writeFileSync` (the module calls it through the shared `fs` default export) so that on the
      first call for the lock fd it first unlinks the lock and creates a foreign lock holding a live pid (`process.ppid` or a
      spawned sleeping child). With a small `waitMs`, `withFileLock` never calls `fn`, leaves the foreign lock and its content
      untouched, logs the "before … started; retrying" line once, and then times out naming the foreign holder.
- [ ] Same setup, but the foreign lock is released during the wait: `withFileLock` retries, acquires, and runs `fn` exactly once.
- [ ] Normal path unchanged: no extra stderr line; `fn` runs once; lock removed afterwards.
- [ ] Existing SL1/SL2/SL2b tests pass; `npm test` green.

## How to verify
```bash
node --check src/file-lock.mjs
node --test test/file-lock.test.mjs test/assessment-store-lock.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Base: main. No changes outside Files. No new dependencies. No sleeps-only race tests; inject the interleaving.
