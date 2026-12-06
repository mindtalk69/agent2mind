# Task: project-aware orchestrator contract block (AGENTS.md, CLAUDE.md, GEMINI.md)

Type: core

## Goal
This is task T6 of the per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`), on
top of T1 (`src/orchestrator-owner.mjs`) and T0 (`docs/research/agy-instructions.md`: agy loads
`AGENTS.md` **and** `GEMINI.md`, with no known precedence).

The generated contract block must name the project's owner profile and the derived coordinator list,
instead of the hard-coded `['claude', 'hermes', 'jev']` text. A project owned by agy must also carry
the same block in `GEMINI.md`, so the two files never conflict. With no owner passed, the block is
byte-for-byte today's text.

Files:
- src/orchestrator.mjs
- src/context.mjs
- src/scaffold.mjs
- src/strategy.mjs
- test/orchestrator.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: moderate. A wrong block misinforms every agent in a project, but it is
  regenerated on the next Apply.
- Review depth: moderate.
- Independent reviewer: a separate session chosen by Hermes.
- Base: main after T1 merged.

## Scope
- In scope:
  1. **`src/orchestrator.mjs`.**
     - `orchestratorBlock(owner = null)`: when `owner` is null or not ok, return exactly today's
       text.
     - When `owner.ok`:
       - insert, right after the block's first heading, the line
         `**Owner of this project:** profile \`<profile>\` — \`<agent>\` / \`<model>\`. Escalations
         for this project go to this owner only.`;
       - replace the sentence ``(default `['claude', 'hermes', 'jev']`)`` with
         ``(this project: `[<derived list>]`)``, where the derived list is
         `defaultCoordinators(policy)` from T1 for that project, passed in as
         `owner.coordinators`.
     - `upsertOrchestrator(raw, owner = null)` passes `owner` through.
  2. **Owner helper.** Callers build the owner with a small exported helper in `src/orchestrator.mjs`:
     `projectOwnerInfo(policy)` returns `{ ...resolveOwner(policy), coordinators: defaultCoordinators(policy) }`.
  3. **`src/context.mjs`.** `renderClaude(facts, { lanes, date, owner })` and
     `renderAgents(facts, { ..., owner })` pass `owner` to `orchestratorBlock` (lines 253 and 289).
     A new `renderGemini(facts, { owner, date })` returns a short file: a title, one line saying
     "agy reads AGENTS.md and GEMINI.md; this file mirrors the orchestrator contract so they never
     conflict. Everything else lives in AGENTS.md.", then `orchestratorBlock(owner)`.
  4. **`src/scaffold.mjs` (around line 205).** Compute `owner = projectOwnerInfo(<the project's
     fleet policy being written>)` and pass it to `renderAgents` and `renderClaude`. When
     `owner.agent === 'agy'`, also `put('GEMINI.md', renderGemini(facts, { owner }))`.
  5. **`src/strategy.mjs` refresh loop (around lines 776-781).**
     - Compute the owner from the project's merged fleet policy.
     - For `CLAUDE.md` and `AGENTS.md`, pass it to the existing upsert.
     - For `GEMINI.md`: when it exists, upsert the block into it (existing backup rule applies);
       when it is missing and `owner.agent === 'agy'`, create it with `renderGemini`.
     - Never delete `GEMINI.md`.
  6. **`test/orchestrator.test.mjs`.** Add cases:
     - null owner gives today's exact block (snapshot against the current string);
     - a gpt-lead owner shows the owner line and `[codex, hermes, jev]`;
     - `upsertOrchestrator` replaces an old block with the owner block;
     - `renderGemini` contains the same block as `renderAgents` for the same owner.

     Existing assertions stay.
- Out of scope - do NOT touch: `src/policy.mjs` (its pointer upsert keeps calling
  `upsertOrchestrator(text)` with no owner); `src/orchestrator-owner.mjs`; `role-*`; `server.mjs`;
  `public/`.

## Acceptance criteria
- [ ] The null-owner output is identical to today's; the cases above pass; `npm test` is green.
- [ ] No existing CLAUDE.md/AGENTS.md content changes for projects without a profile.
- [ ] `node --check` passes on the changed files.

## How to verify
```bash
for f in src/orchestrator.mjs src/context.mjs src/scaffold.mjs src/strategy.mjs; do node --check $f || exit 1; done
node --test test/orchestrator.test.mjs test/context.test.mjs test/scaffold.test.mjs test/strategy.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff.
- Reviewers inspect the diff; report blocking and nonblocking findings, checks performed, and
  unverified areas. Write `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. Match existing style; no unrelated refactors.
