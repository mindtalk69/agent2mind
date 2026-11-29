# Task: independent review of codex's t25b-run-templates-fix result

Type: review

## Goal
Review branch `agent/codex/t25b-run-templates-fix` (head cddc525, base 408318a) against its brief `tasks/agent-codex-t25b-run-templates-fix.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t25b-run-templates-fix-kimi-review-2026-11-29.md
- tasks/reviews/t25b-run-templates-fix-kimi-review-2026-11-29.verdict.json

## Classification and review
- Base 408318a, head cddc525. Read-only; write only the two report files.

## Scope
- Inspect `git diff b14b6f3 cddc525` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Review T25b (agent/codex/t25b-run-templates) plus its fix round (this branch): brief tasks/agent-codex-t25b-run-templates.md and tasks/agent-codex-t25b-run-templates-fix.md. Diff from the T25b base (408318a, the env guard r1) to this head. Implementer: 1446/1446. Check: run template validation in addAgent (argv tokens, run[0]===bin), agents.json backup, A2M_RUN_<ID> naming matches envVar and the T25a dispatcher (tr a-z- A-Z_), env.sh line safety, dispatchable rules (branch / generic+template+test.ok / unreadable dispatcher = unknown keeps registry value), live test uses execFile without a shell, a temp cwd removed after, 120 s timeout, no live model calls in tests, server endpoint records the test only with live:true.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"kimi/<model>","task":"t25b-run-templates-fix","base":"408318a","head":"cddc525",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t25b-run-templates-fix-kimi-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t25b-run-templates-fix-kimi-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=kimi branch=agent/kimi/review-t25b-run-templates-fix base=cddc525 -->
