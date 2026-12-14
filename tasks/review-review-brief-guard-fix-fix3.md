# Review (round 2): brief-committed guard exemption, goose fix3

Independent review only. Do not edit implementation files. Previous verdict (you rejected): `tasks/reviews/review-brief-guard-fix-pi-review-2026-12-14.verdict.json` (B1 local/CLI caller-supplied marker, S1 hand-marked test).

## Exact range
- base: `d1cf12a` (merge base with main), head: `b776af0` (branch `agent/goose/review-brief-guard-fix-fix3`; later commits only add task briefs/reports).
- Whole source change vs main is in `src/assessment.mjs` (about +14/-5), tests in `test/brief-committed.test.mjs`, report `tasks/reports/brief-guard-fix.md`.

## Check
1. **B1 closed.** `normalizeTaskPackage` no longer carries `generatedBrief`. The marker is set only by the private `generatedBrief` option of `api.submit`, passed only by `submitGateReview` and by `decide` (reassess, retry/reassign) from the **stored** `job.task.generatedBrief`. Trace every caller of `api.submit` (CLI `src/hermes-cli.mjs`, MCP `mcp/capabilities.mjs`, coordination, plan-intake, `src/plan.mjs`, dashboard/server, the tick loop) and try to get `generatedBrief === true` onto a job that did not come from `submitGateReview`. Anything found is blocking.
2. **Stored provenance.** A forged package (any channel) that carries the marker must lose it at submit, and `decide` reassess/retry/reassign of that forged job must stay blocked. A genuine generated review must dispatch again after the real `decide` paths. Re-run your CLI/local reproduction against the new head.
3. **Tick loop unchanged.** The fleet-change reassessment in `tick` must be byte-for-byte main's `store.submit(job.task, { now, reassess: reason, ...(carry ? { carry } : {}) })`; `api.submit` must have no new `carry` option. Confirm with `git diff main -- src/assessment.mjs`.
4. **Tests.** The positive test must exercise the real producer where feasible (state what it does and does not cover); negative tests per public route assert marker absent and zero dispatches; decide-path and tick-path tests exist. Any hand-passed private option that hides a gap is a finding.
5. No scope creep, no weakened or deleted tests, no `.skip`/`.only`.

## Verify (run, report exact output)
`node --check src/assessment.mjs && node --check src/brief-precheck.mjs && node --test test/brief-committed.test.mjs && bash -lc 'npm test'` (run `npm test` in the background and poll; never hold one shell call past 50 s). Expected: 14 targeted tests, 2763 total, 0 fail.

## Deliverable
`tasks/reviews/review-brief-guard-fix-fix3-<reviewer>-review-<date>.verdict.json`: verdict accept|reject, findings (id, severity blocking|should-fix|nit, file, line, summary, details), checks performed, unverified areas.

Files: tasks/reviews/
