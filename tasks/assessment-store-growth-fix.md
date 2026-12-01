# Task: ST1 fix round: a vanished store file after a successful load keeps the cache; verdict save only on change (ST1-fix)

Type: core

## Goal
Branch `agent/codex/st1-store-growth` (head bb2b73f). Reviews:
`tasks/reviews/st1-store-growth-review-a-2026-12-01.md` (grok, accept with notes) and
`tasks/reviews/st1-store-growth-review-b-2026-12-01.md` (kimi, **reject**).

- **kimi B1 (blocking):** `readAll` (`src/assessment.mjs` ~273-282) keeps the cache only for non-`ENOENT` errors. After
  a successful load, an `ENOENT` (e.g. the operator renames the file aside to compact it, before the compacted copy is
  renamed into place) still replaces `jobs` with an empty `Map` and clears `snapshot`/`tail`/`tailUndo`. A supervisor
  tick or `assessment_decide` in that window sees zero jobs, and a submit can create a duplicate. Brief spec 3 says the
  `ENOENT` → empty rule is for a **first** load only.
- **grok N2 (note, fix here):** the verdict save (`job = save(job, { steps: { reviewGate: { ...gate, verdicts, notes }
  } })`, ~1395) still runs on every tick when every review is `verifying` and the implementation stays `verifying`
  (advisory policy or a non-accept outcome). Measured: three ticks appended three identical implementation records.

Files:
- src/assessment.mjs
- test/assessment-store.test.mjs

## Spec
1. In the `readAll` error path: if a store was already loaded (`snapshot` set), keep the previous `jobs`, `snapshot`,
   `tail` and `tailUndo` for **any** error, `ENOENT` included, and return the cached `jobs`. Only a store that has never
   loaded treats `ENOENT` as empty (as now). When the file reappears with a different inode, the existing
   `sameFile`/reload logic reloads it from offset 0.
2. In the review-gate loop, save `steps.reviewGate` with `verdicts`/`notes` only when they differ from the stored ones
   (deep-compare via `JSON.stringify` of `{ verdicts, notes }` is enough). The accept/block decisions after it stay
   unchanged.
3. No other change.

## Acceptance criteria
- [ ] Test (fails on bb2b73f): load a store with one job, unlink the file, `list()` still returns that job; write a
      new file (new inode) with a different job, `list()` returns the new content.
- [ ] Test (fails on bb2b73f): an advisory-policy (or non-gated) implementation with one `verifying` review whose
      verdict is already recorded appends no new implementation record across 3 further ticks.
- [ ] A store that has never loaded and whose file does not exist still returns `[]`; existing ST1 tests pass.
- [ ] `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/assessment-store.test.mjs test/reviewer-gate.test.mjs test/review-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read, edit or copy `~/.config/agent2mind/assessments.jsonl`; tests
  use temp dirs.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
