# Task: independent review b of JEV-P1b (unsure-policy follow-up)

Type: review

## Goal
Review branch `agent/codex/jev-unsure-policy-followup` (head d7b6117, base 2164dc9) against its brief
`tasks/jev-unsure-policy-followup.md` (JEV-P1 brief: `tasks/jev-unsure-policy.md`) and AGENTS.md "Current
direction" (karpathy-guidelines). Verdict accept or reject. **Authorization code, high impact:** this change lets Hermes
dispatch without an Orchestrator decision when JEV escalates. Write your own findings; do NOT read any other review
report for this revision first.

Files:
- tasks/reviews/jev-unsure-policy-followup-review-b-2026-12-02.md
- tasks/reviews/jev-unsure-policy-followup-review-b-2026-12-02.verdict.json

## Scope
- Inspect `git diff 2164dc9 d7b6117` and the surrounding code in `src/assessment.mjs` (JEV check, hold, dispatch, policy
  write, summary) and `src/plan.mjs` `validTaskAssessment`. Run the brief's "How to verify" and report the counts
  (lead run: 43/43 focused, 1662/1662 `npm test`, gate-push accept).
- Lead questions:
  1. Can `policy-unsure` ever clear a **high**-impact task (package `impact: high`, a linked plan task with high impact,
     a retry/reassess that re-normalizes the package), or a JEV **objection** (level risky/wrong with confidence >= 0.4 or
     inScope < 0.5)? Can JEV unavailable/error, or an MAI-fallback escalate, reach the policy path?
  2. `impactLevel`: missing or unknown impact must behave as moderate; does any existing package that used to be
     "routine" now become "low" and proceed more easily? Does the `taskRevision` change alter existing revision ids
     (it must not for high/routine)?
  3. The moderate rule follows the operator table literally (proceed only if confidence < 0.4). Confirm the code matches
     the table and the thresholds come from `deps.config.assessor.unsurePolicy` defaults.
  4. No `writePolicy` after a `policy-unsure` dispatch; the `assignment.verified` event and the summary name the policy
     and the JEV numbers; the hold path still adds `jevClass` and `impactLevel`.
  5. Do the new tests fail on 2164dc9 for the right reason, and do they cover every row of the table plus the two
     operator inScope cases?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"jev-unsure-policy-followup","base":"2164dc9","head":"d7b6117",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/jev-unsure-policy-followup-review-b-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/jev-unsure-policy-followup-review-b-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/` or `/etc/jev/`. No servers on
  7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
