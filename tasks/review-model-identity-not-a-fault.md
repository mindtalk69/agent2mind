# Task: review JE4 + JE4b source (model identity is a note, not a fault)

Type: review

## Goal
JE4's own review gate was cancelled because two stale tests failed. JE4b fixed the tests and passed its gate, but
that gate reviewed only the test delta. Review the **whole change** independently:

```bash
git diff 3080f25063cd4c8c033753cb79f967f51f92cfa2...agent/codex/model-identity-not-a-fault-fix
```

Briefs: `tasks/model-identity-not-a-fault.md` (JE4) and `tasks/model-identity-not-a-fault-fix.md` (JE4b). Operator
policy (2026-12-04): which model a worker runs does not matter, as long as it can run and completes tasks.

## Focus
1. `catalogChecks` `configuration`: it passes or fails only on whether the configured model is available. Is any
   real fault lost (an unavailable model, a not-ready worker)?
2. `adviseWorkers`: drift penalty removed. Does anything else read `ADVICE_WEIGHTS.drift`, or rely on the
   removed uncertainty lines?
3. `jevEvidence`: `modelMatch: 'not-required'`, `observedModel: null`, `observedModelNote`. Check the
   unregistered-worker shape too.
4. JEV question text in `src/jev.mjs`: is the "cannot run or not ready is wrong" rule kept?
5. The two rewritten tests (assessment.test.mjs JEV evidence; registry-review-fixes M5): do they still test
   something real?

Files:
- tasks/reviews/model-identity-not-a-fault-review-2026-12-04.md
- tasks/reviews/model-identity-not-a-fault-review-2026-12-04.verdict.json

## Deliverable
The report, plus a verdict JSON with `verdict` (accept or reject), `reviewer`, `task`, `base`, `head`,
`findings[]` (`id`, `severity` blocking|should-fix|note, `file`, `line`, `summary`), `checks[]` and
`unverified[]`. Run `npm test` at the head and report the result.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/model-identity-not-a-fault-review-2026-12-04.verdict.json","utf8"))'
```

## Constraints
- Independent review; never edit implementation files.
