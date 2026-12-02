# Task: review of RG3 (drop gate reviews whose implementation attempt moved on)

Type: review

## Goal
Review branch `agent/codex/gate-review-drop` (head 19efed7, base 6bbd1ee) against `tasks/gate-review-drop.md`. Verdict accept or
reject. Write your own findings.

Files:
- tasks/reviews/gate-review-drop-review-2026-12-03.md
- tasks/reviews/gate-review-drop-review-2026-12-03.verdict.json

## Scope
- Inspect `git diff 6bbd1ee 19efed7` and the review-gate code it touches (`runJob` reviewOf check, supervisor tick step 2,
  new `store.dropStaleGateReview`). Run the brief's verify (lead run: 94/94 focused, 1706/1706 `npm test`, gate accept).
- Check: only never-dispatched gate reviews (`reviewOf`, no `steps.dispatch`) in queued/qualified/awaiting-orchestrator
  are dropped, and only when the parent is not `verifying` on the same run; RG2's held-before-dispatch review of a
  still-verifying parent is kept; a dispatched/finished review and standalone reviews are never touched; the drop
  cannot race a claim/dispatch (lock); the event emitted needs no Orchestrator decision; nothing else changed
  (in particular the `continue` in tick step 2 skips nothing it should not).
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"gate-review-drop","base":"6bbd1ee","head":"19efed7",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict with findings (file:line, scenario), checks performed and areas not verified.

## How to verify
```bash
test -s tasks/reviews/gate-review-drop-review-2026-12-03.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/gate-review-drop-review-2026-12-03.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/`. No servers. No network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
