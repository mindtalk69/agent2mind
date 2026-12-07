# Task: document JEV advisory for routine work and verdict-only review (quality-ladder Q8, part a)

Type: docs

## Goal
Plan `quality-ladder` (`tasks/quality-ladder.plan.md`), task Q8, limited to what is merged and live:
- **Q1** (merge 0b9faf8): for routine and moderate impact, a JEV `escalate` (unsure or objects) or
  an unavailable JEV no longer holds. The assessment proceeds and records
  `via: 'policy-advisory-routine'` with policy ref `jev-advisory-routine/2026-12-06`. High impact
  still holds. The switch is `config.assessor.advisoryRoutine`, default true.
- **Q2** (merge 4a7d39b): a reviewer writes only `<report>.verdict.json`, and the gate renders the
  Markdown report from it (`renderReviewReport`). Old two-file reviews are still checked with
  `consistent()`.

The docs still describe the old behaviour:
1. **`AGENTS.md` rule 3** (around line 30) says "A JEV `escalate` stands." Rewrite it:
   - JEV first;
   - MS Decision only when JEV gives no verdict;
   - for routine and moderate impact a JEV `escalate` or unavailable is advisory: recorded, not a
     hold (operator, 2026-12-06);
   - high impact still holds, and rule 14 applies.
   Keep "Record which provider decided."
2. **The generated orchestrator contract, §2 "Give JEV its job"** (`src/orchestrator.mjs` around
   line 208, and the copies between `<!-- agent2mind:orchestrator:start -->` and `:end` in
   `AGENTS.md` and `CLAUDE.md`).
   - Change the bullet "If JEV returns `escalate`, `no_api_key`, an error, or no answer, treat the
     assignment as unverified: hold it..." so it states: high impact holds as described; routine and
     moderate impact proceed with the escalation recorded as evidence.
   - Keep "Silence is never approval" for high impact.
   - **Edit the generator**, then make the two generated blocks match it exactly. Copy the
     generator's output text; do not hand-edit only the copies.
3. **Rule 4 "Reviewer first"** in `AGENTS.md`: add one sentence. The reviewer writes only the
   `.verdict.json` named in the review task, following `docs/review-verdict.md`, and the gate
   renders the report.
4. **`docs/HANDOFF.md` "Decisions and why"** (around line 1502): add two dated bullets (2026-12-06)
   for Q1 and Q2, each with the merge commit and the one-line reason:
   - Q1: 61% of 563 holds were JEV routing escalations;
   - Q2: "report/verdict inconsistent" holds.

Files:
- AGENTS.md
- CLAUDE.md
- src/orchestrator.mjs
- docs/HANDOFF.md
- test/orchestrator.test.mjs

## Context
- Skills to load: none.
- `test/orchestrator.test.mjs` may assert the generated text. Update an assertion only where it
  quotes the bullet you changed, and list each such change in your report.
- Do not change any other rule's meaning, or any section outside the ones named.

## Classification and review
- Required capabilities, tools, permissions and environment: docs; Node ≥20.
- Complexity and ambiguity: low.
- Incorrect-result impact: moderate. These files instruct every agent CLI.
- Review depth: an independent reviewer through Hermes, plus an orchestrator line review.
- Base: main.

## Acceptance criteria
- [ ] `grep -n "A JEV \`escalate\` stands" AGENTS.md` prints nothing.
- [ ] The generated block in AGENTS.md and in CLAUDE.md equals the generator's output, as checked by
      the existing orchestrator tests.
- [ ] `npm test` gives 0 fail. Report the counts.

## How to verify
```bash
node --check src/orchestrator.mjs
node --test test/orchestrator.test.mjs
! grep -n 'A JEV `escalate` stands' AGENTS.md
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Docs and the generator text only. No behaviour change, no new dependencies.
