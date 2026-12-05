# Task: RR2 — fleet audit honors Hermes credit marks; RR1 gate notes N1-N3

Type: core

## Goal
After RR1 the audit's reviewer pool listed kimi and grok, which Hermes excludes through open credit marks
(`hermes dry`). The audit only reads provider balances (`data/provider-credits.json`), not those marks.
Plus three notes from the RR1 gate (opencode, 2026-12-05).

1. **Credit marks.** `src/audit-schedule.mjs` `runFleetAudit`: add a dep `readDryAgents`, default
   `() => createAssessmentStore().dryAgents()` (read-only; it returns `Map(agent -> { at, signal, ... })`).
   A read error leaves it undefined; the audit still runs. Pass it to `auditFleet` as `dryAgents`.
   `src/fleet-audit.mjs` `buildLane`: when `dryAgents` has the lane's agent, add finding
   `{ code: 'credit-mark', severity: 'block', detail: 'Hermes credit mark since <at> (<signal|unknown>); top up, then: node src/hermes-cli.mjs clear-dry <agent>' }`
   and set the verdict to `not-routable`. Do not clear marks from the audit.
2. **N1, index join.** `buildReview` pairs `rows[index]` with `lanes[index]`. Build each lane together with
   its source row (for example map rows to `{ row, built }` once in `auditFleet`) and pass the pairs, so the
   pairing never depends on two arrays staying aligned.
3. **N2, default role.** `roleConfig` back-fills `DEFAULT_ROLES`. Report `role`/`matched` and emit
   `reviewer-role-unmatched` only when the roles file sets the reviewer model explicitly
   (`(roles.roles || roles).reviewer?.model` is a non-empty string). Otherwise `role: null`, `matched: null`,
   and the Markdown says `Role: not set (reviewers follow fleet.json lane order)`.
4. **N3, provider.** `role` keeps `{ provider, model }` for the primary and each fallback. The Markdown Role
   line and the finding detail print each as `<model> (<provider>)` when a provider is set.

Files:
- src/fleet-audit.mjs
- src/audit-schedule.mjs
- test/fleet-audit.test.mjs

## Classification and review
- Incorrect-result impact: low-moderate (audit report only; no routing change). Base: main.

## Acceptance criteria
- [ ] A lane whose agent is in `dryAgents` gets `credit-mark` (block) and verdict `not-routable`, and is left
      out of `review.pool`; without `dryAgents` nothing changes.
- [ ] `runFleetAudit` with an injected `readDryAgents` passes the marks through; a throwing reader still
      returns `ok: true`.
- [ ] Review pairing does not use array indexes (test: a fleet with a lane row lacking `agent`, which
      `auditFleet` filters out, still pairs every remaining lane with its own row).
- [ ] Roles object without an explicit reviewer model: `role` null, no `reviewer-role-unmatched`, Markdown
      shows `not set`. Explicit role: same behavior as RR1.
- [ ] Role line and finding show `opencode-go/glm-5.3-flash (opencode-go)` style text when providers are set.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/fleet-audit.mjs && node --check src/audit-schedule.mjs
node --test test/fleet-audit.test.mjs
npm test
```

## Out of scope
- Clearing marks, Hermes eligibility, `preferredReviewerLane`, `data/roles.json`, the dashboard.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests (temp assessment store file via
  injected reader); no network, no real roles or assessment files.
