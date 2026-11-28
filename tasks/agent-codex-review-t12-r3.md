# Task: independent review of claude's T12 round-3 fixes

Type: review

## Goal
Review branch `agent/claude/t12-assignment-source` (head f4d5f64) against `tasks/T12-assignment-source.task.json` (on the branch) and both
round-2 reports (codex reject B1 B2 B3 S1; dsh accept S1 S2 + notes). Verdict accept or reject.

Files:
- tasks/reviews/t12-r3-codex-review-2026-11-29.md
- tasks/reviews/t12-r3-codex-review-2026-11-29.verdict.json

## Scope
- Review commits 54d74be (codex r2 B1: pruneRemovedAfterApply in applyPlan; B2 + dsh r2 S1: bootstrapPlan builds the lane tables from
  the fleet it writes; B3: loadStrategy prunes only when fleet.json parsed with a lanes array; S1: usedHere null + dispatches) and
  c50d259 (dsh r2 S2 PRD row, N2 comment, N3 unused var), plus the merge of main (resolution in src/cli.mjs policy command:
  `S.projectLaneBlock(getStrategy(), name, project.dir)`). Use `git show 54d74be c50d259` and `git diff a962b50 f4d5f64 -- src/ test/`.
- Run `npm test` (lead: 1359/1359 on the merged branch) and the brief's verify.
- Reject only for a real defect introduced or left unfixed from your round-2 list; new nice-to-haves are notes.
- Verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"t12-r3","base":"a962b50","head":"f4d5f64","findings":[...],"checks":[...],"unverified":[...]}`;
  every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-r3-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-r3-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
