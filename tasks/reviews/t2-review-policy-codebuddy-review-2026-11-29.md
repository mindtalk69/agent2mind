# Independent review: t2-review-policy (codex e1d1332)

Reviewer: codebuddy/hy3
Base: 09b418c — Head: e1d1332
Verdict: **accept**

## Scope

Diff `09b418c..e1d1332` touches three files, all in the brief's scope: `src/plan.mjs`, `src/cli.mjs`,
`test/reviewer-gate.test.mjs` (+88/-26). No implementation file was modified by this review. Reviewed against
`tasks/agent-codex-t2-review-policy.md`, AGENTS.md "Current direction" rule 10, and
`.agents/skills/karpathy-guidelines/SKILL.md`.

## Change summary under review

- `reviewError` (src/plan.mjs:532-542) now exempts reviewer tasks up front; `automatic` requires review only for
  high impact or `security` capability; `mandatory` requires review for every remaining task; the
  `human-approval-required` return is gone. `effectiveReviewPolicy` (src/plan.mjs:526-530) still upgrades high
  impact under `disabled`/`advisory` to `automatic`.
- Both CLI entry points pass the configured policy: `workplan validate` (src/cli.mjs:589-593) and
  `workplan accept-task` (src/cli.mjs:676-680) use
  `roleConfig(loadRoles().roles || {}, 'reviewer').reviewerPolicy`.
- Tests replace the obsolete human-approval assertion and add a policy/type table over both `validatePlan` and
  `markTaskAccepted`, plus a CLI-level check of configured `mandatory` and missing-roles `automatic` fallback.

## Lead checks

1. **Rule parity with the Hermes loop — pass.** src/plan.mjs:532-542 implements the same rule as
   src/assessment.mjs:1174-1177: `mandatory` = all implementation tasks; `automatic` = high impact or `security`
   capability; review jobs (`taskType === 'review'` / `origin === 'reviewer-gate'`) exempt. High impact under
   `disabled`/`advisory` still becomes `automatic` via `effectiveReviewPolicy` (src/plan.mjs:528), matching the
   brief and the "high-impact implementation / advisory / disabled" rows of the new table test.
2. **CLI fallback on missing/unreadable/corrupt roles.json — pass (code), see N1 (coverage).**
   `loadRoles()` reads via a helper that swallows I/O errors (src/role-config.mjs:15, 65-71) and catches
   `JSON.parse` failures at src/role-config.mjs:69, returning `normalizeRoles({})`; that yields `reviewerPolicy: null`
   (src/role-config.mjs:54), which `roleConfig` resolves to `DEFAULT_ROLES.reviewer.reviewerPolicy === 'automatic'`
   (src/role-config.mjs:31, 99). It does **not** throw, so `workplan validate`/`accept-task` cannot crash on a
   malformed roles file, and the fallback is `automatic`, never `disabled`. Non-object JSON values
   (`null`, numbers, strings, arrays) also pass through `normalizeRoles` without throwing.
3. **Plan-level human approval at authorize — pass.** test/plan.test.mjs:185 still asserts
   `authorizePlan(...).error === 'human-approval-required'` for `scope.newScope`, and the implementation remains at
   src/plan.mjs:751-777 (`planNeedsHumanApproval` / `authorizePlan`). `grep -n "human-approval-required" src/plan.mjs`
   now returns only line 776, the authorize path; the normalized field remains at src/plan.mjs:294.
4. **No other caller keeps the old default — pass.** `src/cli.mjs:589` and `src/cli.mjs:676` are the only callers of
   plan.mjs `validatePlan`/`markTaskAccepted` in implementation code and both pass `reviewerPolicy`. `server.mjs`
   imports `validatePlan` from `./routing.mjs` (src/server.mjs:36) — a different function — and only
   `createPlanStore`/`planSummary` from plan.mjs (src/server.mjs:58). `assessment.mjs` imports
   `dispatchGate/markDispatched/markVerifying/recordFailure/authorizeRecovery/recordTaskAssessment/recordRevalidation`
   from plan.mjs (src/assessment.mjs:15-18), not the two gating functions. `task.capabilities` is always normalized
   to an array (src/plan.mjs:165-167), so the new `.includes('security')` call cannot throw in either caller.

## Checks performed

- `git diff --check 09b418c e1d1332`: clean; diff limited to the three in-scope files.
- `node --check src/plan.mjs && node --check src/cli.mjs`: OK.
- `node --test test/plan.test.mjs test/reviewer-gate.test.mjs`: 34 tests, 34 pass, 0 fail.
- `npm test`: 1375 tests, 1375 pass, 0 fail (48 s).
- `grep -n "human-approval-required" src/plan.mjs`: only src/plan.mjs:776 (authorize path).
- `node src/cli.mjs workplan --help`: exit 0 (lists plans — pre-existing CLI behavior, unchanged by this diff).
- Source comparison of the plan gate against `assessment.mjs:1174-1177` and the CLI policy read against
  `assessment.mjs:1171-1172`.

## Findings

### N1 — note — Corrupt/unreadable roles.json fallback is correct but untested

File: `test/reviewer-gate.test.mjs:132`. The CLI test deletes `roles.json` to exercise the fallback; it never
writes malformed JSON or an unreadable path. Scenario: a future refactor of `loadRoles()` that lets a parse error
throw would crash `workplan validate`/`accept-task` before any review gate runs, and no current test would catch it.
The present code is safe (src/role-config.mjs:69, 99), so this is a coverage gap, not a defect.

### N2 — note — New CLI integration test dominates suite runtime

File: `test/reviewer-gate.test.mjs:104-138`. The test spawns six `node src/cli.mjs` processes (~22 s measured, about
half of the ~48 s full suite) to cover two CLI states. Behavior is correct and the end-to-end coverage is valuable;
flagging only so the cost is a conscious choice.

## Areas not verified

- No Hermes loop was run and no server was started on 7317/7417 (per constraints); assessment parity was checked by
  source comparison of src/assessment.mjs:1174-1177, not by executing the loop.
- The corrupt/unreadable roles.json path was verified by reading src/role-config.mjs:15,65-71,99 and by the missing-file
  CLI test, not by running the CLI against a malformed roles file.
- Only `src/` callers were searched for `validatePlan`/`markTaskAccepted`; dashboard/browser paths that reach the CLI
  indirectly were not exercised beyond `workplan --help`.
- No other reviewer's verdict file was consulted; the findings above are independent.
