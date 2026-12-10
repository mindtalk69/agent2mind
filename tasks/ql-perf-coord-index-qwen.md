# Task: finish the indexed coordination reader on qwen (stall fix 1, third attempt)

Type: core

## Goal
Same goal and acceptance as `tasks/ql-perf-coord-index-cont.md` (read it first; it lists items
1–5). Goose worked on it twice (timeout at 60 min, then stopped at 78 min by the operator's 60-min
switch rule). Start from its latest commit on `agent/goose/ql-perf-coord-index-cont-run-3`
(`bfabdf6`: work-in-progress saved when the run was stopped; it may be incomplete or failing).

First, run `node --test test/coordination-index.test.mjs` and `git diff 7426979 bfabdf6` to see which
of items 1–5 are done; keep what is correct, fix what is not, finish the rest. Report in the commit
message which items you completed and the real-copy measurements (item 5).

Files:
- src/coordination.mjs
- test/coordination-index.test.mjs

## Classification and review
- Capabilities: core. Complexity: difficult. Incorrect-result impact: **high**.
- Review: independent reviewer through Hermes; orchestrator line-by-line review.

## Acceptance criteria
- [ ] All acceptance criteria of `tasks/ql-perf-coord-index-cont.md`.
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
