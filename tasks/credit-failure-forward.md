# Task: an agent that runs out of credit is skipped, and its task goes to another agent automatically (CR1)

Type: core

## Goal
Operator decision 2026-12-02: "if every agent has no credit it shall be forward to other agents, by Hermes". Today a
credits failure (`402`, "usage balance exhausted") is classified correctly (`src/delegation.mjs` ~695: `route: 'other'`)
but Hermes still holds it for the Orchestrator, and keeps proposing the dry agent:
1. **Budget counted wrong.** `prior` (`src/assessment.mjs` ~1246) counts every job of the task whose package has a
   `recovery` block. The Orchestrator's packages always carry one, so the **original** attempt counts as a recovery and
   `maxAttempts: 1` is exhausted before any recovery ("recovery budget used (1/1)", "(2/1)"; jobs
   `asm-jev-unsure-policy-1fedb3a19ced0b90`, `asm-review-coordination-intake-once-r3-287a0476be09fb30`).
2. **High impact never auto-recovers** (~1275 `job.task.impact !== 'high'`), so a high-impact task on a dry agent waits
   for a person even though moving it to another qualified lane changes nothing about scope.
3. **No memory of a dry agent.** After grok failed with `402 Grok Build usage balance exhausted`, Hermes kept
   proposing grok; `capacity.mjs` (~273) only marks recent billing failures as `low`, not `exhausted`.

Files:
- src/assessment.mjs
- src/capacity.mjs
- test/assessment-recovery-budget.test.mjs
- test/capacity.test.mjs

## Spec
1. **Count only recoveries.** `prior` counts the replacement attempts made for this task by `retry`/`reassign`
   (Hermes's automatic recovery or an Orchestrator decision), not the task's first attempt and not reassessments.
   Use whatever marker `decide` already writes for a replacement (or add one, e.g. `job.recoveryOf`).
2. **Credit and rate-limit forwarding ignores impact.** When the failure class is `credits`, or `rate_limit` with
   `route: 'other'`, and the budget allows, Hermes reassigns automatically for any impact level (the replacement still
   passes eligibility, JEV/unsure policy and the review gate as usual). Every other class keeps today's rule (high impact
   is never auto-recovered).
3. **Dry agent is skipped.** A worker failure classified `credits` marks that agent's capacity `tokenHeadroom:
   'exhausted'` (source `credits failure <at>`) for a cooldown, default 6 hours (`creditCooldownHours` in the assessor
   config), so the existing `capacity exhausted` eligibility check (`localEligibility`) excludes it. A later successful
   completion on that agent, or the cooldown ending, clears it. Persist it so a service restart keeps it.
4. If **no** other eligible lane remains, keep today's hold with a reason that names the dry agent(s).
5. No other change to failure classes or routes.

## Acceptance criteria
- [ ] Test (fails on main): a task with `maxAttempts: 1` whose first attempt fails with `credits` is reassigned
      automatically to another eligible agent (not held "budget used 1/1").
- [ ] Test (fails on main): same for a `high`-impact task with `credits`; a high-impact `task` or `unknown` failure is
      still returned to the Orchestrator.
- [ ] Test (fails on main): after a `credits` failure on agent A, a new task that would have proposed A proposes another
      lane; after the cooldown (injected clock) or a successful run on A, A is eligible again; the mark survives a new
      store/assessor instance.
- [ ] Test: when every eligible lane is dry, the task is held with a reason naming them.
- [ ] Existing recovery and capacity tests pass; `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/assessment-recovery-budget.test.mjs test/capacity.test.mjs test/assessment-plan-recovery.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or edit `~/.config/agent2mind/`.
- Dispatch/recovery code: two reviewers.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
