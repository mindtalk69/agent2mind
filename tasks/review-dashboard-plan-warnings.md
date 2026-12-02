# Task: quick review of DSH1d (dashboard shows plan warnings)

Type: review

## Goal
Review branch `agent/muse/dashboard-plan-warnings` (head b194105, base c0d3c12) against its brief
`tasks/dashboard-plan-warnings.md`. Verdict accept or reject. Moderate impact, UI only. The gate scored the tests 0.6
because they check the source text of `public/app.js`/`public/style.css`, which is what the brief asked for; judge the
code itself.

Files:
- tasks/reviews/dashboard-plan-warnings-review-2026-12-03.md
- tasks/reviews/dashboard-plan-warnings-review-2026-12-03.verdict.json

## Scope
- Inspect `git diff c0d3c12 b194105` (`renderPlan` in `public/app.js` ~9905, `.plan-warn` in `public/style.css`, the new test).
  Run the brief's "How to verify" and report the counts.
- Check: every warning is escaped with `esc()` (no HTML injection from a warning string); warnings render above changes
  and above the empty-state note; the "Nothing to change" text is only shown when there are no warnings; Apply
  enablement is unchanged; the light-theme rule exists and reuses existing tokens; nothing else in the view changed.
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"dashboard-plan-warnings","base":"c0d3c12","head":"b194105",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict with findings (file:line), checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/dashboard-plan-warnings-review-2026-12-03.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/dashboard-plan-warnings-review-2026-12-03.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
