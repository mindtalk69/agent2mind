# <project> sweep

<!-- Copy to <project>/docs/agents/SWEEP.md and replace every <...>.
     A sweep brief is executed by an agent on a schedule; keep it bounded,
     idempotent and explicit about what it may not do. -->

## Objective

Perform one bounded situation sweep of `<project>` and report what changed since the previous sweep.
Do not broaden the objective.

## Inputs

- `docs/agents/fleet.json` — assigned lanes, models and dispatch support.
- `tasks/ROUTING-LOG.md` — recent dispatch outcomes and failure classes.
- `git status`, the current branch and the last few commits.
- `coordination_state` for this project — observed handoffs and open decisions.

## Do

1. Read the inputs and identify: active/blocked work, new failures, stale assignments, model/lane drift,
   and anything that needs an Orchestrator or human decision.
2. Verify claims against the actual files and commands; do not infer from a heartbeat.
3. Record one `objective.submitted` with `coordination_record` at the start, using a new correlation id.
4. Record the real result with `result.reported` before finishing. Record failures as failures.
5. Keep the report short: what changed, what is blocked, what decision is needed, evidence.

## Do not

- Dispatch, retry, cancel, merge, push, change models, permissions or acceptance criteria.
- Edit worker files or configuration.
- Claim a handoff, JEV check or result that has no coordination record.
- Repeat the same follow-up when there is no new evidence.

## Stop

Stop after one sweep or at `<N>` minutes, whichever comes first. If a decision is required, record it
as awaiting the Orchestrator and stop; silence is not approval.
