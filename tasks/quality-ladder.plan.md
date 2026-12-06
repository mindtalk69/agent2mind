# Plan: quality ladder (gate on the code, not the routing)

Plan id: `quality-ladder`; revision 2; state: executing (wave 1 approved 2026-12-06).

## Why
From 2026-11-22 to 2026-12-06, the coordination log shows 563 holds:
- **About 345 (61%) were JEV routing escalations.** They are about *who* does the work.
- **12 were JEV outages** (`api_error`).
- **About 64 were review-gate plumbing failures:** report and verdict inconsistent (20), a reviewer
  failing, a reviewer shortfall, or a stale attempt.

`gate-push` ran 434 times, with 370 accepts and 64 escalations (`tests` 46, `access` 29). It is the
only gate that judges the code, and its checks are thin.

## Operator decisions (2026-12-06)
- **Quality gates first** among the "tools for a world-class orchestrator" options.
- **JEV is advisory for routine work.**
  - For routine and moderate impact, a JEV `escalate` (unsure *or* objects) or an unavailable JEV
    never holds. It is recorded on the assessment.
  - High impact keeps today's hold.
  - Code quality is decided by the ladder rungs on the actual diff.
- **Evaluate A2A delivery as an alternative to `agent-dispatch` for dispatch** ("do not forget if
  A2A works instead of dispatch").

## The ladder
The gate runs every rung itself on the exact head. It never trusts the worker's report. Each rung
decides pass or fail; the reviewer's opinion is one input to rung 7.

| Rung | Check | Today |
|---|---|---|
| 1 Scope | `Files:` allowlist; no secrets; no deleted or `.skip` tests | exists (`gate-push`) |
| 2 Verify | the brief's "How to verify", re-run in a clean worktree | reported by the worker |
| 3 Suite | full tests on head and merged onto the target; test count ≥ base | partly |
| 4 Static | per project: `node --check`, tsc, clippy, lint (`fleet.json` `policy.qualityLadder`) | missing |
| 5 Security | secret scan; new-dependency diff; risky-API diff | missing |
| 6 Flake guard | re-run failures once; a known-flaky list is recorded, never silently ignored | missing |
| 7 Review | independent reviewer; a single schema-checked `verdict.json`, with the report rendered from it | breaks often |
| 8 Acceptance | each acceptance criterion mapped to evidence from rungs 2–7 | missing |

## Tasks (delegated through Hermes; packages exclude grok and kimi)
| # | Task | Type | Impact | Depends on |
|---|---|---|---|---|
| Q1 | JEV advisory for routine and moderate work: `escalate` and `unavailable` proceed, recorded (`src/assessment.mjs` unsure-policy block, around line 1540); high impact still holds | core | high (gate policy) | none |
| Q2 | Reviewer writes `verdict.json` only; the gate renders the report from it, so "report/verdict inconsistent" goes away (`src/review-gate.mjs` `consistent`, `reviewTaskFor`) | core | high | none |
| Q3 | Gate rung 2 and 3 runner: clean worktree at head; run the brief's verify and the full suite, on head and merged onto the target; compare test counts with the base | core | high | Q1 (shares `src/assessment.mjs`) |
| Q4 | `policy.qualityLadder` in `fleet.json` (static and security commands per project), run by the gate; defaults for Node and Rust | core | moderate | Q3 |
| Q5 | Identify the 2 intermittent agent2mind tests; add the flake guard (re-run once, record) | tests | moderate | Q3 |
| Q6 | Gate report: acceptance criteria mapped to rung evidence; the dashboard shows the ladder per task | core + ui | moderate | Q2–Q4 |
| Q7 | Research: A2A delivery versus `agent-dispatch`: what `src/a2a-gateway.mjs` already does, the Hermes A2A plugin (disabled), why adk-pilot was retired, and what dispatching a worker over A2A would take (worktree, brief, `worker_done`, cancel, budget) | research | low | none |
| Q9 | A package's top-level `excludeAgents` is honoured, merged into `recovery.excludeAgents` (today it is silently dropped; found 2026-12-06) | core | high | none |
| Q10 | `assessment_decide reassign` can name a target `agent`, so a returned fix goes to its implementer in one step | core | moderate | Q9 |
| Q11 | Close finished review jobs: about 200 review assessments are left in `verifying` after their gate closed (2026-12-02 to 12-06) | core | moderate | none |
| Q8 | Docs: AGENTS.md (JEV advisory for routine), HANDOFF, GUIDE ladder section | docs | moderate | Q1–Q6 |

Independent review for every high-impact task. Each brief carries a `Files:` allowlist, a
`## How to verify` command, and "Skills to load".

## Verification (end to end)
1. A routine task with a JEV escalation dispatches, with the escalation recorded. A high-impact one
   still holds.
2. A seeded bad branch fails rungs 2, 3, 4 and 5 with a precise reason. A good branch passes every
   rung with no orchestrator action.
3. No "report/verdict inconsistent" holds over a week of gates.
4. `npm test` is green; the flaky tests are named and handled.

## Routing notes (2026-12-06)
- codex is out of usage until 2026-12-10 14:38. The operator says pi, omp (Azure grok), qwen and
  goose are ready. Route there; exclude codex under `recovery.excludeAgents`.
