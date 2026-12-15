# Fix: RT1 Run Tree model, six blocking findings from the codex review

Type: core · Impact: moderate (read-only derivation) · Base: `agent/agy/run-tree-rt1-model-r5cb1091e7fe4c11c`
Review: `tasks/reviews/run-tree-rt1-model-codex-review-2026-12-15-6444e1e.verdict.json` (B1-B6 blocking). It confirmed the mutations on orphans, retry, "Needs you", and limits.costUsd are caught; keep those tests. N1 (range baseline) is not a code issue.

Files: public/run-tree-model.js, test/run-tree-model.test.mjs, tasks/reports/run-tree-rt1.md

Fix each, with a test that FAILS on the current head:
- **B1 determinism (line ~448):** drop the `Date.now()` fallback. Elapsed uses recorded timestamps and `opts.now` only; with `opts.now` omitted a running attempt's elapsed is `null` (not recorded) and the model adds a warning. Test the omitted-option path with a faked clock advancing one minute: output identical.
- **B2 dispatch identity (line ~530):** `dispatch.acknowledged` records `data.branch` (`src/assessment.mjs:1945`) while live tasks have id `project/worktree@started` (`src/runs.mjs:100`, `src/live-state.mjs:268-274`; branch `agent/codex/job` <-> worktree `agent-codex-job`). Resolve a recorded branch to its live attempt before counting attempts and drawing relationships, so a running dispatch whose only link to the objective is its branch shows up and `summary.running` counts it. Test with records built through `normalizeCoordinationEvent`, `normalizeDispatchTask` and `planSummary`.
- **B3 Orca ids (line ~608, ~712):** Orca nodes use `orca:<runId>:<taskId>` while dependencies and gate task ids are bare (`src/live-state.mjs:346,383,633-639`). Resolve a bare id within the recorded Orca run so a recorded parent dependency becomes an edge and an open gate marks its task "Needs you" and counts in `openDecisions`. If a bare id matches more than one run, do not guess: no edge, one warning.
- **B4 failed vs needs-you (line ~743):** an attempt with a recorded failure and an open gate counts in BOTH `failed` and `openDecisions`. Count lifecycle and operator decision independently; the card may show Needs you while the failed total still counts it.
- **B5 numeric cost (line ~92):** accept only a finite number in `costUsd` or `cost` on the record itself; `{ usd: 2 }` and `{ totalUsd: 3 }` are not costs (cost stays null).
- **B6 order independence (line ~744):** resolve each attempt's recorded cost once (same attemptId across rows: take the one recorded numeric value, equal values agree, conflicting values -> null for that attempt plus a warning) BEFORE summing, and sum order-independently (sort the attempt ids, or sum in integer micro-dollars). Test: same input, reversed row order, identical summary; 0.01 + 0.24 + 0.0000005 gives one stable total.

Keep: pure (no DOM, no network, no `src/` change), deterministic, shared fixture export `buildRunTreeFixture` unchanged in shape, the 12 existing tests passing.

## How to verify
```
node --check public/run-tree-model.js
node --test test/run-tree-model.test.mjs
bash -lc 'npm test'
```
Report in `tasks/reports/run-tree-rt1.md`: per finding what changed and the test that fails on the old head (mutate on a temp copy), and any case you could not derive from the records.
