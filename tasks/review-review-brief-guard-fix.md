# Review: brief-committed guard exemption for Hermes-generated gate-review briefs

Independent review only. Do not edit implementation files.

## Objective
T30 made Hermes refuse to dispatch a task whose brief is not committed (`deps.briefCommitted`, `src/assessment.mjs` ~line 1658).
`submitGateReview` writes the generated review brief to `<store dir>/review-briefs/<id>.md` (outside the project root, mode 600), so
every automatic gate review was held ("brief is outside projectRoot"). The fix (goose, one commit) adds a `generatedBrief` marker that
`submitGateReview` sets and the dispatch guard honours, and strips it from untrusted submits. This is a **security guard**: judge whether
the marker can be obtained by anything other than Hermes' own in-process gate-review path.
This brief is committed on the branch because the automatic gate reviews are the thing that is broken.

## Exact range
- base: `06ff98e` (merge base with main)
- head: `01cd559` (branch `agent/goose/review-brief-guard-fix`; later commits only add task briefs)
Review `git diff base...head` for `src/assessment.mjs`, `test/brief-committed.test.mjs`, `tasks/reports/brief-guard-fix.md`. Ignore `tasks/*.md` brief commits.

## Check
1. **Who can set the marker.** Trace every route into `api.submit` / `store.submit` and `normalizeTaskPackage`: MCP `assessment_submit`
   (channel `mcp`), coordination events (`fromCoordination`), a package that names `channel: 'local'` itself, the legacy/unknown channel,
   plan-intake and `src/plan.mjs` submits, `decide` reassess/retry/reassign and auto-recovery resubmits ({ ...job.task }), reviews created from
   a completed implementation, and the dashboard/CLI. For each: can an attacker-controlled package end up with `generatedBrief === true`
   and `channel === 'local'` at the dispatch check? The delete happens after `normalizeTaskPackage` and `task.channel` assignment: confirm
   nothing between them or afterwards re-adds the field (including the stored job on reassess).
2. **What the exemption skips.** Only the committed-at-base check is skipped. Confirm path-boundary checks (`checkTaskPaths`), brief text
   validation and everything else still run for a generated brief, and that a generated brief that is *inside* a repo is not newly trusted
   beyond what `submitGateReview` already wrote.
3. **Persistence.** The marker is kept in the normalized task and so in the stored job. Is that safe on reassess/retry of a review (brief file still
   outside the root) and on a non-review task that is later resubmitted? Can the marker leak into a package returned to a caller and be echoed back through MCP?
4. Tests: a generated brief outside projectRoot dispatches (fails on main); an MCP package with `generatedBrief: true` and an uncommitted brief
   is still blocked with zero dispatch calls and the marker is stripped; the existing uncommitted-brief tests still hold. Do they pin the right behaviour,
   and is there a missing case (coordination channel, package-declared `channel: 'local'`)?
5. No scope creep, no weakened or deleted tests, no `.skip`/`.only`.

## Verify (run, report exact output)
`node --check src/assessment.mjs && node --check src/brief-precheck.mjs && node --test test/brief-committed.test.mjs && bash -lc 'npm test'`
Run `npm test` in the background and poll; do not hold one shell call past 50 s. Expected total: 2756 passing.

## Deliverable
`tasks/reviews/review-brief-guard-fix-<reviewer>-review-<date>.verdict.json` with verdict accept|reject, findings (id, severity
blocking|should-fix|nit, file, line, summary, details), checks performed, unverified areas. Any path by which a non-Hermes submit can set
the marker is blocking.

Files: tasks/reviews/
