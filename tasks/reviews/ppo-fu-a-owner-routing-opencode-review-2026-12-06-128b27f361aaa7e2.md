# ppo-fu-a-owner-routing — independent review (opencode)

- Date: 2026-12-06
- Reviewer: opencode (opencode-go/glm-5.3-flash)
- Base: `efea3cd993ca2c69d9c4cda6ff2662b3dc89a052`
- Head: `0c9476de97a09c1a246fadbdb2baa5a3bdb1dbdc`
- Diff: `git diff efea3cd 0c9476d` read in full — `src/assessment.mjs` (3 hunks), `test/assessment.test.mjs`, `test/orchestrator-routing.test.mjs`.
- Scope of the deliverable: (1) a no-eligible-lane hold lists the first reason per ineligible lane; (2) the provider-credit and auto-recovery notices go to the project owner instead of hardcoded `claude`; (3) a decision recorded `by: 'human'` is not flagged as an owner mismatch.

## Verdict

**ACCEPT.** All three behavior changes are implemented at the responsible layer and are behavior-preserving where they should be:

1. **Owner routing.** `markCreditFailure` (src/assessment.mjs:1253-1258) now addresses the provider-credit report to `projectOwner(result.job).agent` and attaches `ownerProfile`, matching what `emitReport` already does for every other report. `notifyAutoRecovery` (src/assessment.mjs:1314-1319) was refactored onto the shared `emitReport` helper; the emitted event keeps the identical `data` shape (`state`, `autoRecovery{decision,from,to,failureClass,authority,attempt,allowed,nextAssessment}`) plus `ownerProfile`, with severity still `info` ('auto-recovered' is not in emitReport's high-severity set) and the routing-log line untouched. `projectOwner` cannot throw or return a null agent: reads are wrapped in try/catch and the final fallback `resolveOwner({}, {})` always resolves to the built-in `default` profile with agent `claude`, so default behavior is unchanged when roles/fleet are unreadable.
2. **Human authority.** The `byMismatch` check (src/assessment.mjs:1948-1952) is a warning-only annotation on the `orchestrator.decision` event; exempting the literal `human` (case-insensitively, via `by.toLowerCase()`) lets a human operator decide without a false "owner is X" warning, while `hermes*` prefixes and the configured owner still behave exactly as before. `acceptedBy` records what was passed, so attribution is preserved.
3. **Per-lane hold reasons.** The blocked branch of `localEligibility` (src/assessment.mjs:958-963) appends `agent: reasons[0]` for the first six ineligible lanes. Project-blocking reasons are pushed before advisory ones in the lane loop, so `reasons[0]` is the decisive reason whenever one exists; `reasons` is display text only (`join('; ')` into block details at src/assessment.mjs:1433,1443, replaced wholesale at :850), so no parser depends on the previous exact strings.

Consumers verified: `src/notices.mjs:104-138` keys on `event.status` and `data.autoRecovery` fields, none of which changed shape; `exhaustedLanes` and the `noFallback` message path read `out.ineligible`, not `reasons`. The new tests exercise the truncation cap (7 ineligible lanes → 6 listed) and assert the exact reason order including the exhausted-lane summary line.

## Findings

### N1 — per-lane hold list truncates at six lanes with no truncation indicator (note)

`src/assessment.mjs:962` slices `out.ineligible` to 6 entries. A project with more than six ineligible lanes silently drops the rest from the hold reasons (the new test itself has a 7th lane, `muse`, that is listed nowhere). The information is still available in `local.ineligible` for anything that reads the full assessment, so this is presentation only — but a `…and N more lanes` suffix (or raising the cap) would make the hold self-explanatory on the dashboard.

### N2 — other coordination emissions still hardcode `to: 'claude'` (note)

`hermes.acknowledged` (src/assessment.mjs:1406), the four `assignment.verified` emissions (:1520, :1559, :1564, :1581) and the pre-existing-timeout `assessment.blocked` (:2253) still address `claude` directly rather than the project owner. This task's title scopes owner routing to the credit and auto-recovery notices, so leaving them is in-scope restraint, not a defect — but they are now inconsistent with the owner-routing principle this change establishes, and a project owned by a non-claude profile will not see them in its owner inbox. Flagging as a candidate for a follow-up PPO item.

## Checks performed

- Read the full diff (`git diff efea3cd 0c9476d`) and the surrounding code: `projectOwner`/`emitReport` (src/assessment.mjs:1220-1245), the lane-ineligibility loop (:895-942), the blocked branch (:958-963), `exhaustedLanes` (:864-866), the `decide` authority path (:1945-1965), and `resolveOwner`/`orchestratorProfiles` (src/orchestrator-owner.mjs:6-27).
- Traced consumers of the changed data: `inboxNotices` (src/notices.mjs:104-138) for report shapes; all readers of `local.reasons`/`out.reasons` (display-only joins); `data.autoRecovery` readers (src/notices.mjs:119, test/review-gate-replacement.test.mjs).
- `node --test test/orchestrator-routing.test.mjs test/assessment.test.mjs` → **73 tests, 73 pass, 0 fail**.
- `npm test` → **2325 tests, 2325 pass, 0 fail, 0 skipped, 0 cancelled**.
- Confirmed `projectOwner` cannot yield a null `agent` even with unreadable roles/fleet (fallback chain ends at `resolveOwner({}, {})` → `claude`), so `owner.agent.toLowerCase()` and `to: owner.agent` are safe.

## Unverified areas

- The dashboard/CLI surfaces that render blocked reasons outside `src/notices.mjs` (`public/` rendering of `assessment.blocked` details) were not inspected; the added per-lane lines only lengthen display text, so no consumer breakage is expected, but visual truncation behavior there is unchecked.
- Live behavior when `readRoles` throws or returns a roles file whose owner profile resolution fails mid-run was reasoned from code (try/catch + fallback), not exercised with a faulting stub.
