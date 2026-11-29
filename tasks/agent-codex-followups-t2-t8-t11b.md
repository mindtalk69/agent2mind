# Task: small follow-ups from the T2, T8 and T11b reviews

Type: core

## Goal
Three accepted merges left small notes (PRD rows T2, T8, T11b). Fix them in one task; each item is independent.

Files:
- src/plan.mjs
- src/task-type-lint.mjs
- src/capability-registry.mjs
- test/reviewer-gate.test.mjs
- test/task-type-lint.test.mjs
- test/capability-registry.test.mjs

## Scope
- In scope:
  1. **T2 dsh N3** - `markDispatched` (src/plan.mjs ~966-985) clears `task.reviewer` on a new attempt but reuses an
     existing `review:<id>` task as it is: a review task already `accepted` for attempt 1 stays accepted. When a
     new attempt starts, reset an existing reviewer-gate task for that id back to `queued` (clear its dispatch,
     result and reviewer) instead of leaving it. Test: mandatory, attempt 1 reviewed and its review task accepted,
     re-dispatch → `review:<id>` is `queued` again.
  2. **T8 codebuddy N1** - `lintTaskTypes` (src/task-type-lint.mjs): a task whose declared types include `review` gets
     no `task-type-mismatch` (review tasks write `*.md` reports; that is not docs work). Test it.
  3. **T8 codebuddy N2** - two unknown types on one task produce two findings with the same id: emit one
     `task-type-unknown` per task listing every unknown value. Test it.
  4. **T11b dsh N1** - `resolveField` (src/capability-registry.mjs ~116) marks the field stale when the first picked
     origin is stale even if another independent origin reports the same value fresh. A field is stale only when no
     fresh independent origin supports the chosen value. Test: [stale 68 (modelgrep-ranking), fresh 68 (other)] → not
     stale, either order; [stale 68] alone → stale.
- Out of scope - do NOT touch: src/assessment.mjs (its copy of the review rule is a separate later task), every other
  file.

## Acceptance criteria
- [ ] The four tests above pass; existing tests pass.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/plan.mjs && node --check src/task-type-lint.mjs && node --check src/capability-registry.mjs
node --test test/reviewer-gate.test.mjs test/task-type-lint.test.mjs test/capability-registry.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy.
