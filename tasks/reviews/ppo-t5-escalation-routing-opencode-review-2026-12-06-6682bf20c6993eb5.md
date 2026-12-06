# Independent review — ppo-t5-escalation-routing

- Reviewer: opencode/opencode-go/glm-5.3-flash
- Date: 2026-12-06
- Base: 0669b007adaecce2b359258c5966472776256c1d
- Head: d96a37f3440a7fa5195b499f45dcf8c63b3d638d
- Diff: `git diff 0669b007adaecce2b359258c5966472776256c1d d96a37f3440a7fa5195b499f45dcf8c63b3d638d` (5 files, +206/−18)

## Scope

Original deliverable: owner-stamped holds, owner default `by`, by-mismatch warning, inbox owner
filter + tests. Files: `src/assessment.mjs`, `src/a2a-approval.mjs`, `src/coordination.mjs`,
`mcp/capabilities.mjs`, `test/orchestrator-routing.test.mjs`. Acceptance: all brief cases pass, no
behaviour change without profiles, `npm test` green.

## What the diff does

- `src/assessment.mjs`: `readProjectFleet` passes `policy.orchestrator` through (only when present).
  A new `projectOwner(job)` helper resolves the project's orchestrator owner from the fleet policy
  plus roles, with layered fallbacks (unreadable/unknown profile → default profile → legacy
  `claude`). `emitReport` stamps `to` with the owner and adds `ownerProfile` to the event data when
  `requires` includes `orchestrator-decision`; it now also owns the `assessment.blocked` emit
  (previously done separately in `report`), so both events carry the same recipient and data.
  `decide()` defaults a missing `by` to the owner instead of `claude`, and records a
  `byMismatch` object plus a truncated `(by-mismatch: owner is X)` suffix on the detail when an
  explicit non-Hermes decider differs from the owner (case-insensitive comparison).
- `src/a2a-approval.mjs`: `proposalOwner()` resolves the tenant owner (fleet policy → roles →
  legacy `claude`). `approveProposal`/`rejectProposal` no longer hard-default `by` to `claude`;
  an omitted `by` resolves to the tenant owner and is stamped into `authorization.by` and the
  `objective.proposal.decided` record. `rejectProposal` now accepts `projectRoots` so it can find
  the tenant. The guard in `withPendingProposal` only rejects a provided `by` (undefined means
  "use the owner").
- `src/coordination.mjs`: `readCoordinationInbox` gains an `owner` filter applied before the limit:
  events with no recipient or addressed to `hermes` stay shared, other agents' entries are hidden.
- `mcp/capabilities.mjs`: `coordination_inbox` passes `owner` from `A2M_ORCHESTRATOR_AGENT` and
  documents it.
- `test/orchestrator-routing.test.mjs` (new): covers owner stamping on holds and blocked events for
  a selected profile / no profile / unreadable fleet, default decision attribution, explicit-decider
  preservation and the by-mismatch warning (including detail truncation and the hermes-gate /
  case-insensitive cases), inbox owner filtering with limit-after-filter plus an end-to-end MCP
  stdio spawn, and A2A approve/reject defaulting to the tenant owner with explicit and
  unreadable-fleet cases.

## Review notes (traced invariants)

- **No behaviour change without profiles**: without `policy.orchestrator` and without
  `roles.defaultOrchestratorProfile`, `resolveOwner` returns the default profile whose agent is
  hard-coded `claude`, so holds, decisions and A2A attribution land where they did before. An
  unknown or non-string profile value resolves `ok: false` and falls back rather than throwing.
- `projectOwner` never throws into the reporting path: unreadable fleet, missing `job.task`, or a
  failing roles read all collapse to a resolved legacy owner; a hold is still reported.
- The moved `assessment.blocked` emit is order-neutral for consumers: both events now carry the
  same `to` and `data` (the old code passed `data` without `ownerProfile` to the blocked event).
- `byMismatch` only fires for explicit non-Hermes `by` values; `hermes (review gate)` cancellations
  and case-insensitive matches (`CODEX` vs owner `codex`) do not warn. The truncation
  `detail.slice(0, 1200 - warning.length) + warning` keeps the total at ≤ 1200 chars with the
  warning intact.
- `readProjectFleet`'s new `orchestrator` key is spread conditionally and is inert for all existing
  policy consumers (`exclude`, `freshnessDays`, `recovery`, ceilings) — the full suite confirms.
- No circular import: `a2a-approval.mjs` already depended on assessment-adjacent modules and
  `assessment.mjs` does not import `a2a-approval.mjs`.
- Existing call sites verified: `hermes-cli.mjs` (approve/reject without `by` now default to the
  owner — the deliverable), `src/server.mjs` and `src/cli.mjs` inbox reads (no `owner` passed →
  dashboard/CLI behaviour unchanged), `src/a2a-gateway-e2e.test.mjs` and other a2a tests pass
  unchanged.

## Findings

### N1 — needs-clarification reports still route to the legacy `claude` recipient (note)

`src/assessment.mjs:2164` emits `needs-clarification` with `['orchestrator-clarification']`, which
does not include `orchestrator-decision`, so it is not owner-stamped. The deliverable scoped owner
routing to holds, so this is consistent — but a worker question in a profiled project still lands
on the legacy owner. Candidate follow-up if escalation routing is extended.

### N2 — inbox owner filter is case-sensitive while the by-mismatch check is case-insensitive (note)

`readCoordinationInbox` matches `event.to === owner` exactly, while `decide()` compares owners
case-insensitively. An `A2M_ORCHESTRATOR_AGENT` value that differs only in case from the recorded
agent id yields an empty inbox rather than an error. Harmless when the env var is set to the real
agent id; worth a note in the tool description someday.

### N3 — owner resolution is duplicated between `a2a-approval.mjs` and `assessment.mjs` (note)

`proposalOwner` (a2a) and `projectOwner` (assessment) implement the same resolve-with-fallback idea
with slightly different shapes (roles injection vs `loadRoles()`, profile stamp vs bare agent). Both
are small and each fits its call site; consolidating them later would remove a second place to keep
in sync.

## Checks performed

- `node --test test/orchestrator-routing.test.mjs test/coordination.test.mjs test/orchestration-policy.test.mjs` → 32/32 passed.
- `npm test` → 2270/2270 passed.
- Read the full diff and the surrounding code (`emitReport`/`report`/`block` writers, `decide()`,
  `orchestrator-owner.mjs`, `readProjectFleet`, `readCoordinationInbox`, `withPendingProposal`,
  `recordDecision`) against the base.
- Grepped all `emitReport`/`block` call sites and confirmed recipient behaviour for
  `orchestrator-decision` vs other `requires` values.
- Verified all `readCoordinationInbox` callers and all `approveProposal`/`rejectProposal` callers
  remain correct with the new signatures/defaults.

## Unverified areas

- Dashboard rendering of the new `ownerProfile` data field and the `by-mismatch` detail suffix
  (public/ JS not exercised).
- Live long-running MCP/HTTP behaviour beyond the single stdio spawn in the new test.
- Multi-project / multi-tenant deployments where `AGENT2MIND_ROLES` differs per process — covered
  only via the env-var test path.
