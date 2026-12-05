# Task: RR1 — fleet audit shows the reviewer pool and an unmatched reviewer role

Type: core

## Goal
The gate's reviewer preference is the `reviewer` role in `data/roles.json` (primary model + `fallback` list).
`reviewersFor` (`src/review-gate.mjs` ~lines 27-44) walks primary then fallback and takes the first lane
whose `model` matches (and whose `provider`, if set, matches), that is not advisory and not the implementer;
`replaceGateReview` (`src/assessment.mjs` ~line 1326) uses the same function, so the role also decides
replacements. On 2026-12-05 the role named `hy3`, which no agent2mind lane runs, so it silently had no effect
and selection fell back to `fleet.json` lane order. Nothing reported this.

Change:
1. `src/review-gate.mjs`: factor the preferred-lane walk out of `reviewersFor` into an exported
   `preferredReviewerLane(lanes, roles, implementer) -> lane | null` (same rule, same order). `reviewersFor`
   calls it; behavior unchanged.
2. `src/fleet-audit.mjs`: `auditFleet` accepts optional `roles` (the object `loadRoles()` returns). It adds
   `report.review = { pool, advisory, role, matched, findings }`:
   - `pool`: agents of lanes with capability `review`, not `advisory: true`, whose audited verdict is not
     `not-routable`, in fleet order. `advisory`: the same for `advisory: true` lanes.
   - `role`: `{ model, fallback: [models] }` from `roleConfig(roles.roles || roles, 'reviewer')`.
   - `matched`: agent of `preferredReviewerLane(<pool lanes>, roles, null)`, or null.
   - findings: `reviewer-role-unmatched` (warn) when the role has a model and `matched` is null, detail
     `reviewer role <model> (fallback <models|none>) matches no routable review lane; reviewers follow fleet.json lane order`;
     `reviewer-shortfall` (warn) when `pool.length < 2`, detail `<n> routable review lane(s); high-impact tasks need 2`.
   - Without `roles`, `role`/`matched` are null and no `reviewer-role-unmatched` finding is produced.
3. `auditMarkdown`: a `## Reviewers` section after the lane table: pool in order, advisory, role and match,
   then the review findings.
4. `src/audit-schedule.mjs` (~line 61): pass `roles: loadRoles()`; a roles read error leaves `roles` undefined.

Files:
- src/review-gate.mjs
- src/fleet-audit.mjs
- src/audit-schedule.mjs
- test/fleet-audit.test.mjs
- test/review-gate.test.mjs

## Classification and review
- Incorrect-result impact: moderate (reviewer selection refactor must not change who is picked). Base: main.

## Acceptance criteria
- [ ] test/review-gate.test.mjs: `preferredReviewerLane` returns the primary's lane, else the first fallback
      with a lane, skips advisory lanes and the implementer, returns null when nothing matches; existing
      `reviewersFor` tests pass unchanged.
- [ ] test/fleet-audit.test.mjs: role `hy3` with review lanes on other models gives `reviewer-role-unmatched`
      and `matched: null`; role primary matching a routable review lane gives `matched` = that agent and no
      such finding; a `not-routable` review lane (empty credit) is left out of `pool`; one routable review lane
      gives `reviewer-shortfall`; no `roles` gives no role finding.
- [ ] `auditMarkdown` output contains `## Reviewers` and the finding text.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/review-gate.mjs && node --check src/fleet-audit.mjs && node --check src/audit-schedule.mjs
node --test test/review-gate.test.mjs test/fleet-audit.test.mjs
npm test
```

## Out of scope
- Changing `data/roles.json` (operator setting), `pickReviewers`, gate replacement rules, the dashboard.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network, no real roles file.
