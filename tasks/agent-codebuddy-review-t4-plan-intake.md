# Task: independent review of codex's t4-plan-intake result

Type: review

## Goal
Review branch `agent/codex/t4-plan-intake` (head 5d3224b, base c481399) against its brief `tasks/agent-codex-t4-plan-intake.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t4-plan-intake-codebuddy-review-2026-11-29.md
- tasks/reviews/t4-plan-intake-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base c481399, head 5d3224b. Read-only; write only the two report files.

## Scope
- Inspect `git diff c481399 5d3224b` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Check: (1) dedupe: a job for the same planId+planTaskId+planRevision in a non-final state blocks resubmission; FINAL_JOB_STATES = accepted/cancelled/superseded - should failed/blocked/awaiting-orchestrator jobs block resubmission (they must: a failure returns to the orchestrator, intake must not retry it)? verify against assessment job states; (2) dependsOn enforcement comes from dispatchGate - confirm with the code, not only the test; (3) pkg.id stable per plan+task across revisions: does Hermes then supersede an active job of the previous revision correctly, and can a new revision resubmit a task whose previous-revision job is still running? (4) brief file write (link-based publish, mode checks) and safeBriefId path safety; (5) plan-intake imports assessment.mjs and the lead will wire it into assessment.mjs tick next: an ESM import cycle - safe here (no top-level use)? recommend if the import should move; (6) gate-push scope escalation on (new file) entries is a known false positive.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t4-plan-intake","base":"c481399","head":"5d3224b",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t4-plan-intake-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t4-plan-intake-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t4-plan-intake base=5d3224b -->
