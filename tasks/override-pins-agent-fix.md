# Task: OV3b — update the tests OV3 makes stale; keep project-wide blocks as they are

Type: core

## Goal
OV3 (`agent/codex/override-pins-agent`, 63796e1) follows the brief. The review by opencode
(`tasks/reviews/override-pins-agent-opencode-review-2026-12-04-c5a455061a2dbab4.md` on branch
`agent/opencode/review-c5a455061a2dbab4-opencode`) found:

- **B1 (blocking, brief error):** 3 existing tests check the old re-rank behaviour that OV3 replaces on purpose.
  My brief did not list their files, so `npm test` fails at head (1988 pass / 3 fail):
  - `test/assessment-override-carry.test.mjs` ~120-136: the two cases of "a key change prompts a fresh JEV check
    when the proposed agent|model changes".
  - `test/assessment-supervisor.test.mjs` ~292: "an orchestrator override is not carried when the freed lane is a
    different agent".
- **S1 (should-fix):** `pinAuthorizedLane` (src/assessment.mjs ~813) runs whenever there is a named override. A
  project-wide eligibility block (fleet.json unreadable, capability snapshot missing or stale, empty lane list)
  is rewritten as "authorized agent <id> is no longer eligible: …" and becomes `awaiting-orchestrator`. That
  blames the authorized agent for a cause that is not its own.

Files:
- src/assessment.mjs
- test/assessment-override-agent.test.mjs
- test/assessment-override-carry.test.mjs
- test/assessment-supervisor.test.mjs

## Scope
1. **B1.** Rewrite the 3 stale tests to state the OV3 behaviour. Do not delete them.
   - Agent changed (the authorized agent left the shortlist or became ineligible) → the job is held
     `awaiting-orchestrator` with the reason `authorized agent <id> is no longer eligible: …`. JEV is not called
     again (`callCount` stays 1). Nothing is dispatched.
   - Model changed for the same agent → held with `model changed from <old> to <new>`. JEV is not called again.
     Nothing is dispatched.
   - Supervisor: a freed lane of a different agent does not dispatch the job and does not call JEV. The job stays
     queued for the authorized agent, and dispatches to it when that agent frees, with the override carried.
     (This last case is likely already covered by the test just above it; keep it if so.)
   - Keep the test about a missing fleet hash (~105) as is, unless OV3 changes its behaviour. If it does, say why
     in the commit message.
2. **S1.** In `pinAuthorizedLane`, when local eligibility is blocked for a project-wide reason, return `null` and
   leave `local` unchanged (status, reasons, proposed). The job then ends `blocked` with the original reason, as
   before OV3. A reason is project-wide when the named agent does not appear in `local.shortlist`,
   `local.ineligible` or `local.excluded`, and `local.status` is already `blocked`. Add a test: unreadable
   fleet.json (or an empty lane list) with a named override → state `blocked`, and the reason does not contain
   "authorized agent".
3. N1 (model change leaves `proposed` null) and N2 (`env codex exec` not counted) are accepted as they are. Do not
   change them.

## Acceptance criteria
- [ ] The 3 tests above pass and state the OV3 behaviour; no test is deleted or skipped.
- [ ] New S1 test passes.
- [ ] `node --test test/assessment-override-agent.test.mjs test/assessment-override-carry.test.mjs test/assessment-supervisor.test.mjs test/capacity.test.mjs` green.
- [ ] `npm test` green (0 failures).

## How to verify
```bash
node --check src/assessment.mjs
node --test test/assessment-override-agent.test.mjs test/assessment-override-carry.test.mjs test/assessment-supervisor.test.mjs test/capacity.test.mjs
npm test
```

## Constraints
- Base: `agent/codex/override-pins-agent`. No changes outside Files. No new dependencies.
- Never replace a verdict that exists and parses.
