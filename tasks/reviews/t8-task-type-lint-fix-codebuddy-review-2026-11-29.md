# T8 task-type lint fix — independent review (codebuddy/hy3, 2026-11-29)

**Verdict: ACCEPT.** Base `fffeafa`, head `4ea7e9f`. Reviewed `git diff fffeafa 4ea7e9f`
against `tasks/agent-copilot-t8-task-type-lint-fix.md` (read from `main`, where the brief is
committed) and AGENTS.md "Current direction" rule 10 (karpathy-guidelines). Two note-level
findings, no blocking findings. Read-only review: only this report and its verdict JSON were
written; no implementation file was touched.

## Diff under review

`git diff --name-status fffeafa 4ea7e9f` — exactly the two brief-named files, no others:

| File | Change |
|---|---|
| `src/task-type-lint.mjs` | +7 / -2 |
| `test/task-type-lint.test.mjs` | +24 / -1 |

Total +31 / -3. `src/plan.mjs` and every other file is unchanged, per the brief's
"Out of scope - do NOT touch" clause. The full round-1 module (introduced in
`09b418c..fffeafa`) was re-read at head, not just the fix hunk.

## Round-1 finding disposition

| Round-1 finding | Fix at head | Verified |
|---|---|---|
| codebuddy B1 / muse S1 — normalized absent `taskType` (`''`) flagged unknown | `declaredTypes()` at `src/task-type-lint.mjs:16` now filters to `typeof value === 'string' && value.trim().length > 0`, for both `taskType` and `capabilities` | **Fixed with test**: `normalized capabilities-only task has no unknown task type` (test:84-89) and `empty task type and capabilities produce no unknown finding` (test:98-103). Direct probe: `normalizePlan({tasks:[{id:'tests',capabilities:['tests']}]}).tasks` has `taskType:''`, `files:[]`; `lintTaskTypes(...)` → `[]`. Whitespace-only `'   '` and non-string values (`42`, `7`, `null`) also yield `[]`. |
| codebuddy N2 / muse N1 — files-less tasks skipped, so unknown type unreported | `lintTaskTypes()` at `src/task-type-lint.mjs:30-35` now keeps every non-array object and defaults `files` to `[]`; non-objects and arrays are still skipped | **Fixed with test**: `unknown task type is checked without files` (test:91-96). Direct probe: `lintTaskTypes([{id:'deploy',taskType:'deploy'}])` → one blocking `task-type-unknown` with `taskId:'deploy'`; no mismatch finding, as briefed. `lintTaskTypes([null, 'x', 42, []])` → `[]`; `lintTaskTypes(undefined)` → `[]`. |

Nothing else changed: the only production edits are the two lines described above; the
remaining diff is the three new tests plus the one obsolete assertion discussed in N1.

## Brief acceptance mapping

- Scope item 1 (ignore empty/whitespace-only/non-strings): implemented and probed. The filter
  is applied to both `taskType` and `capabilities`, as specified.
- Scope item 2 (files-less task still checked, `files: []`, non-objects skipped, non-array
  input `[]`): implemented and probed, including no mutation of the caller's task objects
  (verified by comparing serialized input before/after).
- Scope item 3 (three named tests; existing tests stay green): all three tests exist at
  `test/task-type-lint.test.mjs:84`, `:91`, `:98` and pass. Nine of the ten base tests are
  byte-identical; the tenth was necessarily updated (N1).
- `node --check src/task-type-lint.mjs` OK; `node --test test/task-type-lint.test.mjs`
  13/13 pass; `npm test` 1377/1377 pass, 0 fail, 0 skipped (round 1 recorded 1374; +3 is
  exactly the three new tests). No new dependency.

## Karpathy rule 10 review of the full module

The fix is minimal and surgical: one filter clause and one `filter`/`map` replacement, no new
abstraction, config knob, or adjacent refactor. The `files: []` default is applied on a
shallow copy, so callers are not mutated. The concentration and mismatch rules still read
only declared types and `files`, and the pure module still has a single import (`TYPES` from
`src/ladder.mjs`), no fs access, and `FILE_RULES` exported. The 10 base cases (unknown type,
unknown capability, `security`, ui mismatch/no-mismatch, mixed files, test-only files,
concentration 3-vs-2, malformed input) are covered by the unchanged tests; the one changed
assertion updated a contract that the brief explicitly reverses. No test was weakened to
manufacture a green suite.

## Findings

### N1 (note) — one legacy test assertion was replaced because it encoded the pre-fix N2 contract

`test/task-type-lint.test.mjs:81` (inside `empty and malformed input returns no findings`)
now asserts `lintTaskTypes([null, 'missing-files', 42])` → `[]`; base asserted
`lintTaskTypes([{ id: 'missing-files', taskType: 'nonsense' }])` → `[]`. Concrete scenario:
running the unmodified base test file (`git show fffeafa:test/task-type-lint.test.mjs`, import
paths rewritten to this worktree) against the head module gives **9 pass / 1 fail**, the
single failure being that obsolete assertion, which now returns one blocking
`task-type-unknown` for `nonsense`. This is required by scope item 2 and permitted by the
brief's acceptance criterion ("the 10 existing tests pass unchanged (or say which and why)");
malformed/non-object coverage is retained, and the new opposite-behavior test at line 91
covers the corrected contract. Not blocking.

### N2 (note) — files-less tasks now also participate in the advisory concentration rule

`src/task-type-lint.mjs:61` counts every retained task, so
`lintTaskTypes([{id:'a',taskType:'core'},{id:'b',taskType:'core'},{id:'c',taskType:'core'}])`
(now with no `files` arrays) yields one advisory `task-type-concentration`, whereas base
returned `[]` because all three were filtered out. This follows from the briefed change
"a task without a `files` array is still checked"; the finding is advisory (`taskId: null`),
not blocking, and no existing test covers the old skip behavior. Recorded for lead awareness
when the module is wired into `validatePlan`, not as a defect.

## Checks performed

- `git diff fffeafa 4ea7e9f` / `--name-status` / `--stat`: 2 files, +31/-3, no out-of-scope file.
- `node --check src/task-type-lint.mjs`: OK.
- `node --test test/task-type-lint.test.mjs`: 13 tests, 13 pass, 0 fail, 0 cancelled, 0 skipped.
- `npm test`: 1377 tests, 1377 pass, 0 fail, 0 cancelled, 0 skipped (0 todo).
- Base test file against head module: 10 tests, 9 pass, 1 fail (N1, expected).
- Direct read-only node probes: normalized capability-only task → `[]`; files-less `deploy`
  → blocking unknown; `''` / `'   '` / non-string taskType and capabilities → `[]`;
  3 files-less `core` tasks → one advisory concentration; non-object + array entries →
  `[]`; `undefined` → `[]`; caller input object unchanged after linting.
- Input contract re-read: `src/plan.mjs` `normalizeTask` (`taskType:''`, `files:[]` for an
  absent type) and `src/ladder.mjs:21-32` (`KNOWN_TYPES` = TYPES ids + `security`).
- Constraints honored: no servers on 7317/7417, no external network, no branch/push/merge
  operations, only the two report files written.

## Areas not verified

- Live wiring into `validatePlan`: still absent and still out of scope (the brief forbids
  editing `src/plan.mjs`), so conversion of lint findings into plan findings and the actual
  dispatch gate were not exercised end to end.
- No end-to-end run over real `data/` plans; blast radius is inferred from `normalizePlan`'s
  contract and the probes above.
- Muse's round-2 verdict was not consulted; this verdict is derived independently from the
  diff, the brief, and the checks above.

## Verdict rationale

Both round-1 defects are fixed at the exact lines they were reported, each with a named
regression test, and the whole suite is green with an increased count matching the three new
tests. The only legacy assertion that changed did so because the brief mandates the opposite
behavior. The remaining notes are advisory and in-scope consequences, not regressions. Accept.
