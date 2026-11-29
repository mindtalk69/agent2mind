# Review: T8 task-type lint fix (round 2) — `agent/copilot/t8-task-type-lint-fix`

- task: t8-task-type-lint-fix
- plan-rev: n/a (brief `tasks/agent-copilot-t8-task-type-lint-fix.md`, committed on main)
- base: fffeafa, head: 4ea7e9f
- verdict: **accept**
- reviewer: muse/muse-spark-1.3
- date: 2026-11-29

## Scope checked

Round 2 of T8. Round 1 (`09b418c..fffeafa`, new files `src/task-type-lint.mjs` + `test/task-type-lint.test.mjs`)
was reviewed with two known defects: (B1/S1) `normalizePlan` (`src/plan.mjs:164`) sets `taskType: ''`
when a task has none, so `declaredTypes()` pushed `''` and a capabilities-only normalized task got a
blocking `task-type-unknown` for `""`; (N2/N1) a task without a `files` array skipped every check, so its
unknown type was never reported. This round's diff (`fffeafa..4ea7e9f`) touches only the two in-scope
files — no change to `src/plan.mjs` or anything else.

## What changed

- `src/task-type-lint.mjs:16` — `declaredTypes()` now filters values to
  `typeof value === 'string' && value.trim().length > 0`, dropping `''`, whitespace-only strings,
  and non-strings (e.g. numeric `taskType`) from both `taskType` and `capabilities`.
- `src/task-type-lint.mjs:30-35` — `lintTaskTypes()` no longer requires `Array.isArray(task.files)`;
  it accepts any non-array object task and normalizes a missing/non-array `files` to `[]`
  (so no `task-type-mismatch` can fire for it — `impliedType([])` returns `null`). Non-object entries
  (`null`, strings, numbers) and array entries are still skipped; `lintTaskTypes(undefined)` stays `[]`.
- `test/task-type-lint.test.mjs` — three new tests exactly as the brief specified (normalizePlan
  capabilities-only task, files-less unknown type, empty type producing no finding), plus the old
  `missing-files` assertion replaced with a non-object-entries assertion.

## Verification (observed)

- `node --check src/task-type-lint.mjs` → OK.
- `node --test test/task-type-lint.test.mjs` → 13/13 pass (10 existing + 3 new).
- `npm test` → 1377/1377 pass, 0 fail.
- Direct probes against head code: whitespace-only `taskType`/`capabilities` → no findings;
  non-string `taskType: 42` / capabilities `[null, 42]` → no findings; capabilities-only
  files-less task → no findings; `{ id: 'deploy', taskType: 'deploy' }` without files → exactly one
  blocking `task-type-unknown`; `lintTaskTypes(undefined)` → `[]`; array/non-object entries → `[]`.

## Findings

### N1 — whitespace-padded valid type is still flagged unknown (note, not blocking)

- file: `src/task-type-lint.mjs:16,41`
- severity: note
- scenario: `lintTaskTypes([{ id: 'p', taskType: ' core' }])` returns one blocking
  `task-type-unknown`, because the filter keeps the value (`' core'.trim().length > 0`) but the
  known-type check compares the untrimmed string. The brief asked only to *ignore* empty /
  whitespace-only strings, not to trim-normalize, so the implementation matches the brief literally;
  a padded type is a malformed input and flagging it is defensible. No change requested — recorded
  so a future round can decide whether to trim before comparing.

### N2 — existing-test assertion changed, intentionally (note, not blocking)

- file: `test/task-type-lint.test.mjs:81`
- severity: note
- scenario: the old assertion
  `lintTaskTypes([{ id: 'missing-files', taskType: 'nonsense' }])` → `[]` encoded the round-1 bug
  (files-less tasks skipped). Under the brief's scope item 2 that input must now yield one blocking
  unknown, so keeping it would fail; replacing it with
  `lintTaskTypes([null, 'missing-files', 42])` → `[]` preserves coverage of the still-required
  behavior (non-object entries skipped). This is the correct contract update, not scope creep.

## Karpathy-guidelines (rule 10) check

Surgical and minimal: every changed line traces to the three brief scope items; no adjacent
refactoring, no new abstraction, no `src/plan.mjs` touch (test imports `normalizePlan` read-only,
as the brief permits). No speculative handling beyond what was asked.

## Checks performed

- `git diff fffeafa 4ea7e9f` (+ `--stat`): only the two in-scope files.
- `git diff 09b418c..fffeafa` skim: round-1 full module, confirming the reviewed base.
- `node --check`, file test suite, full `npm test` (counts above).
- Direct edge-case probes (whitespace-only, non-string, files-less, non-object, undefined).

## Unverified

- Downstream consumers of `lintTaskTypes` (if any callers outside the test exist) were not traced;
  no caller search was run. The behavior change (files-less tasks now reported) could surface new
  findings for existing callers, but that is the brief's intent.
- JEV/assessment history for this task was not re-checked; verdict rests on code evidence only.
