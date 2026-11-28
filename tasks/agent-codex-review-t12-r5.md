# Task: independent review of claude's T12 round-5 fixes

Type: review

## Goal
Review branch `agent/claude/t12-assignment-source` (head 031d74e) against `tasks/T12-assignment-source.task.json` (on the branch) and both
round-4 reports (codex B1, B2; dsh notes). Verdict accept or reject.

Files:
- tasks/reviews/t12-r5-codex-review-2026-11-29.md
- tasks/reviews/t12-r5-codex-review-2026-11-29.verdict.json

## Scope
- Review only commit 031d74e (`git show 031d74e`): writeStrategyAtomic keeps the file mode (r4 B2), falls back to an in-place write when the rename fails (read-only dir, r4 B1), and applyPlan reports a failed prune as an error instead of success (r4 B1); tests for mode kept and read-only dir. npm test 1361/1361.
- Run `npm test` and the brief's verify.
- Reject only for a real defect introduced or left unfixed from your round-4 list; new nice-to-haves are notes.
- Verdict file: `{"verdict":"accept|reject","reviewer":"codex/<model>","task":"t12-r5","base":"1855390","head":"031d74e","findings":[...],"checks":[...],"unverified":[...]}`;
  every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t12-r5-codex-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t12-r5-codex-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
