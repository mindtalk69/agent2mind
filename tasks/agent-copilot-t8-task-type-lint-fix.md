# Task: T8 task-type lint - review fixes (round 2)

Type: core

## Goal
Round 1 of `agent/copilot/t8-task-type-lint` (head fffeafa): codebuddy REJECT B1, muse accept with S1 - the same
defect. `normalizePlan` (src/plan.mjs:164) sets `taskType: ''` when a task has none, and `declaredTypes()` pushes
`''`, so a capabilities-only normalized task gets a blocking `task-type-unknown` for `""`. Both reviewers also noted
(N2/N1) that a task without a `files` array skips every check, so its unknown type is never reported.

Files:
- src/task-type-lint.mjs
- test/task-type-lint.test.mjs

## Scope
- In scope:
  1. `declaredTypes()`: ignore empty / whitespace-only strings and non-strings in `taskType` and `capabilities`.
  2. A task object without a `files` array is still checked for unknown types; it is treated as `files: []` (so no
     mismatch finding). Non-object entries are still skipped. `lintTaskTypes(undefined)` stays `[]`.
  3. Tests: a task built with `normalizePlan` from `src/plan.mjs` (import it in the test only) with
     `capabilities: ['tests']` and no taskType → no finding; `{ id, taskType: 'deploy' }` without files → one blocking
     unknown; `{ id, taskType: '' , capabilities: [] }` → no unknown finding; existing tests stay green.
- Out of scope - do NOT touch: src/plan.mjs and every other file.

## Acceptance criteria
- [ ] The three new tests pass; the 10 existing tests pass unchanged (or say which and why).
- [ ] `npm test` green; `node --check src/task-type-lint.mjs`.

## How to verify
```bash
node --check src/task-type-lint.mjs
node --test test/task-type-lint.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: codebuddy + muse.
