# Fix: perf proof and measurements for the indexed coordination reader (stall fix 1)

Type: core

## Goal
Continue on `agent/aider/ql-perf-coord-index-qwen-rf89ffdd006e9d87a` (aider, commit 47c7281). The
reader and the equivalence/incremental tests are accepted as they are. The quality gate failed on
`large unchanged reads are substantially faster ...`: warm ≈12 ms vs cold ≈115 ms on 20 MiB (~10×).
That is expected: a warm read still parses the up-to-500 selected lines and sorts the index, so the
20× ratio in the original brief was too strict (orchestrator decision). Replace it with a proof that
does not depend on machine load:

1. **Structural test** in `test/coordination-index.test.mjs`: wrap `fs.readSync` (the module uses the
   default `fs` import, so assign a counting wrapper on the `node:fs` default export and restore it
   in `finally`). On a warm read of an unchanged 20 MiB log with `limit: 50`, the bytes read must be
   at most the selected lines' total length plus 8 KiB (fingerprint windows). On an append of 10
   rows, the bytes read must be at most the appended bytes plus the selected lines plus 8 KiB.
2. **Ratio test** kept as a sanity check, relaxed to `warm < cold / 5`, with `limit: 50`.
3. **Measurements** on a copy of the real log, never the original:
   `cp ~/.config/agent2mind/coordination.jsonl "$TMPDIR/coord.jsonl"`; cold and warm
   `readCoordination({ file, shared: null, limit: 1000 })` wall time and `process.memoryUsage().rss`.
   Put the numbers and a list of the five items from `tasks/ql-perf-coord-index-cont.md` with their
   status in the **commit message**.

Files:
- test/coordination-index.test.mjs
- src/coordination.mjs (only if item 1 reveals a read beyond the bound)

## Acceptance criteria
- [ ] Items 1–3 done; existing tests in the file unchanged.
- [ ] `npm test` green; no file outside `Files:`; nothing written under `~/.config/agent2mind`.

## How to verify
```bash
node --check src/coordination.mjs
node --test test/coordination-index.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.
