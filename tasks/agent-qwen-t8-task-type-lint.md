# Task: task-type lint for plans (PRD T8, R1 "delegate by capability, not by habit")

Type: core

## Goal
A plan task states `taskType` and/or `capabilities`; routing then picks lanes by capability. Nothing checks that
the stated type is a known one or that it fits the files the task touches, so work defaults to `core` and lands on
codex by habit. Add a pure lint module; the orchestrator wires it into `validatePlan` after review (do not edit
`src/plan.mjs`).

Files:
- src/task-type-lint.mjs (new file)
- test/task-type-lint.test.mjs (new file)

## Scope
- In scope: `src/task-type-lint.mjs` exporting
  `lintTaskTypes(tasks) → [{ code, severity: 'blocking'|'advisory', detail, taskId }]`, pure (no fs, no imports
  besides `src/ladder.mjs`). `tasks` are normalized plan tasks: `{ id, taskType, capabilities: [], files: [] }`.
  - Known types = `TYPES.map(t => t.id)` from `src/ladder.mjs` plus `'security'`.
  - `task-type-unknown` (blocking): `taskType` or any capability not in the known set.
    Detail names the bad value and lists the known set.
  - `task-type-mismatch` (advisory): the types implied by `files` are not covered by `taskType` ∪ `capabilities`.
    Implied types, only when **every** file matches the same rule:
    `public/**`, `*.css`, `*.html` → `ui`; `test/**`, `*.test.*` → `tests`; `docs/**`, `*.md` → `docs`;
    `migrations/**` → `migration`. Mixed files imply nothing (no finding). Detail: `"<id> touches only <type> files
    but is typed <declared>"`.
  - `task-type-concentration` (advisory, once per plan, `taskId: null`): 3 or more tasks and every task's declared
    types are exactly `['core']` → detail suggests classifying by surface.
  Export the file rules as a constant so tests can read them. Keep it under ~80 lines.
- Out of scope - do NOT touch: src/plan.mjs, src/ladder.mjs, any other file.

## Acceptance criteria
- [ ] Tests (pattern: test/ladder.test.mjs style, node:test): unknown taskType and unknown capability → blocking;
      `security` accepted; ui-only files typed core → advisory mismatch; same files typed ui → nothing; mixed files →
      nothing; test-only files typed `tests` → nothing; 3 core-only tasks → one concentration finding; 2 → none;
      empty/malformed input (`undefined`, task without files) → `[]` without throwing.
- [ ] `npm test` green; `node --check src/task-type-lint.mjs`.

## How to verify
```bash
node --check src/task-type-lint.mjs
node --test test/task-type-lint.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: codebuddy + muse.
