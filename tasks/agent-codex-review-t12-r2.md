# Task: independent review of claude's T12 round-2 fixes

Type: review

## Goal
Review branch `agent/claude/t12-assignment-source` (head a962b50, base caf5585) against its brief
`tasks/T12-assignment-source.task.json` (on the branch), your round-1 report, and AGENTS.md "Current direction". Verdict accept or reject.

Files:
- tasks/reviews/t12-r2-codex-review-2026-11-29.md
- tasks/reviews/t12-r2-codex-review-2026-11-29.verdict.json

## Scope
- Inspect `git diff caf5585 a962b50` and surrounding code; run the brief's verify and `npm test`; report counts.
- Lead notes: T12 round 2 (review only this fix diff, base caf5585 = round-1 head). Fixes: codex B1 (removal prune persisted to data/strategy.json, only the removed fields) and dsh B1 (exception now recorded through the backend gate: node src/cli.mjs assign agent2mind --task tasks/T12-assignment-source.task.json -> orchestrator-exception, reserved-integration; reservedForOrchestrator true, limits 30 min); codex B2 / dsh S1 (projectLaneBlock: CLI policy writer and bootstrapPlan/Rescan docs build the table from fleet.json); codex S1 (legacy dispatches=true -> usedHere); dsh S2 (AGENTS.md no longer warns against Apply). Not changed, by design (notes): listed agents still take strategy settings on Apply (dsh N1, codex N1); kept lanes refresh only ready/dispatchable (dsh N2); agents+removed same id hand edit (dsh N3). npm test: 1346/1347 - the one failure is the known scan-async flake fixed separately (startup-responsive branch).
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"t12-r2","base":"caf5585","head":"a962b50",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (reject needs a blocking finding). Every finding heading in your report appears in the JSON with the same id and severity.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-r2-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-r2-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
