# Task: independent review of claude's T12 round-4 fixes

Type: review

## Goal
Review branch `agent/claude/t12-assignment-source` (head 1855390) against `tasks/T12-assignment-source.task.json` (on the branch) and both
round-3 reports (codex B1, dsh B4). Verdict accept or reject.

Files:
- tasks/reviews/t12-r4-codex-review-2026-11-29.md
- tasks/reviews/t12-r4-codex-review-2026-11-29.verdict.json

## Scope
- Review only commit 1855390 (`git show 1855390`): Rescan docs (bootstrapPlan docsOnly) no longer passes removed to mergeFleet, so removals are carried out only by Apply, which clears their markers (your r3 B1 / B4); data/strategy.json writes are atomic tmp+rename (dsh r3 N1); regression test 'Rescan docs keeps a lane marked removed'. npm test 1360/1360.
- Run `npm test` and the brief's verify.
- Reject only for a real defect introduced or left unfixed from your round-3 list; new nice-to-haves are notes.
- Verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"t12-r4","base":"f4d5f64","head":"1855390","findings":[...],"checks":[...],"unverified":[...]}`;
  every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-r4-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-r4-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
