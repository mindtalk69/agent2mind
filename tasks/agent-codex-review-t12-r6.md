# Task: independent review of claude's T12 round-6 (final) fixes

Type: review

## Goal
Review branch `agent/claude/t12-assignment-source` (head 0558bc0) against `tasks/T12-assignment-source.task.json` (on the branch) and both
round-5 reports (codex B1, B3; dsh N1, N9). Verdict accept or reject.

Files:
- tasks/reviews/t12-r6-codex-review-2026-11-29.md
- tasks/reviews/t12-r6-codex-review-2026-11-29.verdict.json

## Scope
- Review only commit 0558bc0 (`git show 0558bc0`): writeStrategyAtomic falls back to an in-place write only for EACCES/EPERM/EROFS, any other error is thrown (r5 B3, dsh N9); pruneRemovedAfterApply throws when the strategy cannot be read, so applyPlan reports it (r5 B1); tests for both. The operator chose this fix (2026-11-29) as the final round. npm test: see your run.
- Run `npm test` and the brief's verify.
- Reject only for a real defect introduced or left unfixed from your round-5 list; new nice-to-haves are notes.
- Verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"t12-r6","base":"031d74e","head":"0558bc0","findings":[...],"checks":[...],"unverified":[...]}`;
  every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-r6-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-r6-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
