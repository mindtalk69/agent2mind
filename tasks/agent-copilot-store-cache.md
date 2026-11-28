# Task: the assessment store stops re-parsing its whole file on every read (PRD T13c)

Type: core

## Goal
`createAssessmentStore` (src/assessment.mjs) keeps jobs in an append-only JSONL file. Every `list()` and `get()` calls `readAll()`,
which reads and JSON-parses the entire file. On this machine that file is 148.8 MB / 26,402 lines
(`~/.config/agent2mind/assessments.jsonl`), so each call blocks the event loop for ~2 s, and the supervisor tick calls them many times
(found by dsh in T13b). Make reads incremental while keeping the store's behaviour and API exactly the same.

Files:
- src/assessment.mjs
- test/assessment-store-cache.test.mjs

## Scope
- In scope (only inside `createAssessmentStore`):
  1. Keep an in-memory `Map` of the latest job per id plus the byte offset, size, mtime and inode (`fs.statSync`) of what was read.
  2. On `list()`/`get()`: if the file is unchanged, serve from memory; if it only grew (same inode, size >= offset), read and parse
     only the appended bytes (handle a torn last line: keep the partial tail and parse it on the next read); if it shrank, was
     replaced (inode changed) or is missing, reload fully.
  3. Writes (`put`, `submit`, ...) still append under the existing `withLock`; after a write the cache must reflect it (either
     update the map directly or let the next read pick up the appended bytes). Other processes appending to the same file
     (another supervisor, the CLI, the MCP server) must be seen on the next read.
  4. `list()` and `get()` keep returning the same objects/shape as today (callers may mutate results; return copies if the old code
     effectively did, i.e. never hand out the cached object itself).
- Out of scope - do NOT touch: compaction of the file, other modules, the tick logic, plan store, server.

## Acceptance criteria
- [ ] Tests: unchanged file → no re-read (spy on the read count or use a counter hook); appended by another writer → seen; torn last
      line → parsed once complete; file truncated/replaced → full reload; `submit` of an identical revision still deduplicates;
      returned objects are not the cached ones (mutating a result does not change the next read).
- [ ] A measurement in the report: time of `list()` on a generated 100k-line file, first call vs repeated call.
- [ ] `npm test` green; `node --check src/assessment.mjs`.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-store-cache.test.mjs
npm test
```

## Constraints
No new dependencies; no change to the file format or public API. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Budget: project default. Reviewers: two (muse + codebuddy or dsh).

<!-- agent2mind: agent=copilot branch=agent/copilot/store-cache base=0574304 -->
