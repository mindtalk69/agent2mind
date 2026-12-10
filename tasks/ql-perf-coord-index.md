# Task: incremental indexed coordination reader (stall fix 1)

Type: core

## Goal
`tasks/reports/ql-stall-profile.md` (merged 2026-12-10) measured `readCoordination` at ~5 s wall,
~1 GB RSS and a ~4.8 s event-loop stall per call on the live state copy: `readLines`
(`src/coordination.mjs:120-136`) reads and `JSON.parse`s every line of both `coordination.jsonl`
(131 MiB, 53k lines) and its shared mirror on every call. Callers: the dashboard live poll
(`src/server.mjs:344`, 1 Hz), `appendCoordination`'s correlation lookup on **every write**
(`src/coordination.mjs:188`, `correlationId` filter, limit 200), `superviseCoordination`
(`:739`, limit 2000, every 30 s), the assessor (`src/assessment.mjs:1120`, limit 500), and the CLI.
`readCoordinationInbox` (`:808`) does the same on a 13 MiB file.

Replace the full parse with a per-file incremental **index**, keeping every function's return value
identical:

1. A module-level cache per resolved file path: `{ dev, ino, size, mtimeMs, offset, fingerprint,
   tail, entries }`. Reuse the change-detection rules of the assessment store `readAll`
   (`src/assessment.mjs:438-495`): same file + size grown + unchanged fingerprint of the bytes before
   `offset` → read only the new bytes; anything else (rotation, truncation, rewrite by compaction,
   same size with new mtime) → rebuild from 0. Keep a trailing partial line buffered, not indexed.
2. Each index entry is small: `{ id, at, type, project, correlationId, to, start, length }` (byte
   range of the line). New lines are parsed once to build their entry; the parsed object is not
   retained.
3. `readCoordination`: filter entries (project / correlationId / since, same semantics as today),
   dedupe by id with the same precedence as today (shared first, then file; later line wins), sort
   by the same comparator, slice the limit, **then** read and `JSON.parse` only the selected lines
   (positioned reads on an fd). Return `{ events, warnings, sources }` unchanged.
4. `readCoordinationInbox`: the same index (type and `to` are in the entry); parse only the returned
   ≤200 lines.
5. Torn or invalid lines: skipped exactly as today, and an invalid complete line must not be
   re-parsed on every call.
6. Export a test hook `resetCoordinationCache()`.

Files:
- src/coordination.mjs
- test/coordination-index.test.mjs

## Context
- Pattern: assessment store `readAll`, `readFingerprintWindow`, `fingerprint`, `readRange` in
  `src/assessment.mjs` (copy the logic; do not import private helpers by changing their exports
  unless trivial — if you must export, keep it in `src/assessment.mjs` unchanged otherwise and add it
  to `Files:` reasoning in the commit message; prefer a local copy).
- Existing coordination tests must pass unchanged.

## Classification and review
- Capabilities: core. Complexity: difficult. Incorrect-result impact: **high** (every routing and
  supervision decision reads these events).
- Review: independent reviewer through Hermes; orchestrator line-by-line review. Base: main.

## Acceptance criteria
- [ ] Equivalence test: on a generated log (≥5,000 lines, two files with overlapping ids, torn last
      line, invalid line, several projects and correlation ids), every combination of
      `{limit, project, correlationId, since}` returns exactly what the previous implementation
      returned (keep a copy of the old `readLines`-based function inside the test as the oracle).
- [ ] Incremental test: append lines → next read returns them; append a torn line then complete it →
      appears once; truncate/rewrite the file (compaction) → full rebuild, correct result.
- [ ] Perf test (generous bounds, CI-safe): on a generated 20 MiB log, the second unchanged read is
      at least 20× faster than the first, and a read after appending 10 lines does not re-parse the
      old lines (count `JSON.parse` calls via an injected counter or by timing ratio).
- [ ] Measure and paste in the commit message: on a copy of the real state
      (`cp ~/.config/agent2mind/coordination.jsonl /tmp/...`), cold and warm `readCoordination({limit:1000})`
      wall time and RSS. Do not touch the real file.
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
