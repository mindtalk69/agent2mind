# Task: second independent review of RG1 (review gate "No findings." prose + accept after gate hold)

Type: review

## Goal
Review branch `agent/codex/review-gate-no-findings-prose-r1d6b62b7622c4095` (head f25c0b5, base 69413db) against
its brief `tasks/review-gate-no-findings-prose.md` and AGENTS.md "Current direction" (karpathy-guidelines). Verdict
accept or reject. The first reviewer is codebuddy/hy3, whose report is on branch
`agent/codebuddy/review-18e80aa2d5341676-codebuddy`. Do NOT read that report before writing your own. The gate's
second review was held by JEV, and the dsh attempt failed on a missing credential, so this review replaces it. This is
review-gate code: high impact, and it must stay fail-closed.

Files:
- tasks/reviews/review-gate-no-findings-prose-second-review-2026-12-01.md
- tasks/reviews/review-gate-no-findings-prose-second-review-2026-12-01.verdict.json

## Scope
- Inspect `git diff 69413db f25c0b5` and the surrounding code in `src/review-gate.mjs` (`consistent`) and
  `src/assessment.mjs` (`decide`, accept branch). Run the brief's "How to verify" and `npm test`, and report the counts.
- Lead notes:
  1. `consistent()`: after "No findings.", does any line shape other than plain prose still fail? Check a bullet, an
     ordered list, a table row, a quote, a rule line, an ID-shaped line, and a new finding heading. Does the
     `declaredNoFindings` reset at the section and heading boundaries let a later section smuggle findings past the
     verdict?
  2. `decide accept` from `awaiting-orchestrator`: only with `steps.reviewGate`, non-Hermes explicit authority, and a
     `review:<id> accept` whose id is in `reviewGate.jobs`. Can a Hermes caller, a JEV-held job (no reviewGate), or an
     unknown review id get through? Is a `verifying`/`dispatched` accept unchanged?
- Write the verdict file: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"review-gate-no-findings-prose",
  "base":"69413db","head":"f25c0b5","findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>",
  "line":<n|null>,"summary":"..."}],"checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking
  finding; an accept has none. Write the verdict from your own findings: every finding heading in your report appears
  in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/review-gate-no-findings-prose-second-review-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/review-gate-no-findings-prose-second-review-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
