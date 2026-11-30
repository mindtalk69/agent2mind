# Task: review gate false hold on "No findings." + summary, and accept after a gate hold (RG1)

Type: core

## Goal
2026-11-30, task notices-overlap: codebuddy's review was a clean accept (`findings: []`, report section
"## Findings" says "No findings." then one summary sentence). `consistent()` in `src/review-gate.mjs:80` returned
false, so the gate held the job as `awaiting-orchestrator` ("report/verdict findings inconsistent"). Proven: the same
report without the summary sentence passes. Real sample: `tasks/reviews/notices-overlap-codebuddy-review-2026-11-30-9b7dff60f6c9923f.md`
+ `.verdict.json` (on main). Second gap: the Orchestrator then cannot record acceptance, because
`decide({decision:'accept'})` (`src/assessment.mjs` ~1095) allows only `verifying`/`dispatched`.

Files:
- src/review-gate.mjs
- src/assessment.mjs
- test/review-gate.test.mjs
- test/reviewer-gate.test.mjs

## Spec
1. `consistent()`: inside a findings section, after a line that matches the existing `noFindings` pattern, allow
   plain prose lines (no ID, not a bullet, not a heading) until the section ends. Still fail closed on: an ID-shaped
   line or bullet after "No findings." in the same section (a contradiction), prose with no "No findings." and no
   parsed finding (today's rule), and every case that fails today for other reasons. The verdict must still have
   `findings: []` for that report to pass.
2. `decide({decision:'accept'})`: also allow state `awaiting-orchestrator` when the job has `steps.reviewGate`
   (it was held by the review gate after execution) AND the caller is not Hermes (`explicitAuthority`, i.e. `by` set
   and not starting with "hermes"), AND the note carries `review:<id> accept` naming one of `steps.reviewGate.jobs`.
   A job held before dispatch (JEV escalation, no `reviewGate`) can still not be accepted. Hermes' own
   `by: 'hermes (review gate)'` path is unchanged.

## Acceptance criteria
- [ ] Test: the real notices-overlap report text + its verdict -> `consistent` true (fails on base).
- [ ] Tests: "No findings." followed by a line starting `B1`/`- N1 ...` -> false; prose without "No findings." -> false;
      existing review-gate tests unchanged and green.
- [ ] Tests: decide accept on an awaiting-orchestrator job WITH reviewGate + `by:'claude'` + `review:<gate job id> accept`
      -> ok, state accepted; same with `by:'hermes ...'` -> refused; with a review id not in `reviewGate.jobs` -> refused;
      awaiting-orchestrator job WITHOUT reviewGate (JEV hold) -> refused.
- [ ] `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/review-gate.test.mjs test/reviewer-gate.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. This is the review gate: keep it fail-closed for everything not listed.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
