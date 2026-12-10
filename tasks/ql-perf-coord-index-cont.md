# Task: finish the indexed coordination reader (stall fix 1, continuation)

Type: core

## Goal
Continue `tasks/ql-perf-coord-index.md` on goose's branch
`agent/goose/ql-perf-coord-index-r12d5783157ac0043` (commit 7426979). The previous attempt timed
out after 60 min. The committed `readIndex` / `readIndexedEvents` / `readCoordination` /
`readCoordinationInbox` rewrite is the right shape and is kept. An uncommitted edit in the old
worktree (a `selected.length === values.length` shortcut calling `fs.openSync` without closing) is
**not** wanted; do not add it.

Remaining work, in this order:
1. **Fingerprint bug.** `snapshot.fingerprint` is computed over the last 4096 bytes of `data`, which
   include the buffered partial `tail`, while the next call's probe reads the 4096 bytes ending at
   `snapshot.offset` (excluding the tail). Whenever the log ends with a partial line the prefix check
   fails and the whole file is re-indexed. Compute the fingerprint over the bytes ending at the new
   `offset` (i.e. exclude the tail), so probe and fingerprint cover the same range.
2. **Equivalence oracle test** (from the original brief): a copy of the old `readLines`-based
   `readCoordination` / `readCoordinationInbox` inside the test; generated logs ≥5,000 lines, two
   files with overlapping ids, torn last line, invalid line, several projects and correlation ids;
   every combination of `{limit, project, correlationId, since}` and inbox `{limit, owner}` matches.
3. **Incremental tests:** append → visible; torn line then completed → appears once; partial-line
   tail followed by appends does **not** re-index (assert via a parse counter or index identity);
   truncate/rewrite (compaction) → rebuild, correct.
4. **Perf test** (CI-safe): 20 MiB generated log, second unchanged read ≥20× faster than the first.
5. **Measure** on a copy of the real file (`cp ~/.config/agent2mind/coordination.jsonl /tmp/...`,
   never touch the original): cold and warm `readCoordination({limit:1000})` wall time and RSS; put
   the numbers in the commit message.

Files:
- src/coordination.mjs
- test/coordination-index.test.mjs

## Classification and review
- Capabilities: core. Complexity: difficult. Incorrect-result impact: **high**.
- Review: independent reviewer through Hermes; orchestrator line-by-line review. Timeout 120m.

## Acceptance criteria
- [ ] Items 1–5 done; the existing coordination tests pass unchanged.
- [ ] `npm test` green; `node --check src/coordination.mjs`; no file outside `Files:`.

## How to verify
```bash
node --check src/coordination.mjs
node --test test/coordination-index.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- Return shapes and filter semantics unchanged. No new dependency. Never write to
  `~/.config/agent2mind`.
