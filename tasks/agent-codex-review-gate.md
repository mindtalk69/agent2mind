# Task: the review gate starts by itself and accepts on a clean, consistent verdict (PRD T27)

Type: core

## Goal
T6 now moves a finished job to `verifying`. Close the loop (PRD R4, R6): when a job reaches `verifying`, the supervisor dispatches
its reviewer(s) automatically; when the reviews come back, a clean and consistent verdict accepts the job on the reviewers' verdict,
anything else returns it to the orchestrator. Today the orchestrator does all of this by hand.

Files:
- src/review-gate.mjs
- src/assessment.mjs
- test/review-gate.test.mjs

## Building blocks (merged, reuse them)
- `pickReviewers(input)` (src/review-policy.mjs:91): eligible review lanes, never the implementer, 2 for high impact/security.
- `parseVerdict`, `isCleanAccept`, `verdictPathFor` (src/review-verdict.mjs); schema in docs/review-verdict.md.
- `readRunStatus` (src/completion.mjs) and T6's ingestion: a review job also reaches `verifying` when its worker finishes.
- `decide('accept')` guards (T0/T18): needs a review reference; persists `acceptedBy`/`reviewRef` (T19 S-1).
- Reviewer policy lives in `data/roles.json` → `roles.reviewer.reviewerPolicy` (`disabled|advisory|automatic|mandatory`) with
  `provider`/`model` but no agent id (T26 review N-1). Load it through src/role-config.mjs (`loadRoles`/`roleConfig`).

## Scope
- In scope:
  1. `src/review-gate.mjs` (pure where possible): `reviewersFor(job, { lanes, roles })` maps the roles.json reviewer to a lane by
     provider/model when possible, then calls `pickReviewers`; `reviewTaskFor(job, reviewer)` builds the review task package
     (taskType `review`, capabilities `['review']`, base = the implementer's branch, `dependsOn` the job, files = the two report
     paths `tasks/reviews/<task>-<reviewer>-review-<date>.md` and `.verdict.json`, objective/acceptance from the original task,
     an instruction to write the verdict from its own findings and never copy another verdict file, authorization by
     `hermes (review gate)` with dispatch true, channel `local`); `readVerdicts(reviewJobs, { exec })` reads each review branch's
     verdict and report via its worktree; `consistent(reportMd, verdict)`: every finding id/heading in the report appears in the JSON
     with the same severity and vice versa.
  2. Supervisor tick: policy `disabled` → do nothing (job stays `verifying` for the orchestrator). `advisory` → dispatch reviews but
     never block or auto-accept. `automatic` → only for `impact: 'high'` or `security` tasks. `mandatory` → every task.
     For a gated job in `verifying`: dispatch the review task(s) once (idempotent, recorded on the job); when all review jobs reached
     `verifying`: all verdicts valid, consistent and `isCleanAccept` → `decide('accept', { by: 'hermes (review gate)', note:
     'review:<review job id> accept' })`; any reject, invalid or inconsistent verdict, missing file, or a review job that failed →
     job `awaiting-orchestrator` with the reasons (blocking findings listed; should-fix → note the T29 rule).
  3. Accept never merges or pushes anything (D3: merging stays with the operator/orchestrator).
- Out of scope - do NOT touch: src/server.mjs, src/plan.mjs internals, mcp/, src/jev.mjs, data/roles.json, UI.

## Acceptance criteria
- [ ] Tests (fake lanes/roles/exec, real normalizer for events): each policy mode; implementer never reviews; high impact gets 2;
      clean consistent verdicts → accepted with `reviewRef`; reject → awaiting-orchestrator with the blocking finding; JSON that
      contradicts its report (the 2026-11-28 case: report lists S1, JSON says clean accept with a copied note) → awaiting-orchestrator;
      missing verdict → awaiting-orchestrator; review worker failed → awaiting-orchestrator; repeated ticks dispatch reviews once.
- [ ] No synchronous child process on the tick path.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/review-gate.mjs && node --check src/assessment.mjs
node --test test/review-gate.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: two (high impact): muse + dsh (codebuddy rate-limited until ~18:00).

<!-- agent2mind: agent=codex branch=agent/codex/review-gate base=70bd825 -->
