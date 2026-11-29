# Task: independent review of dsh's t11-aa-coding-index result

Type: review

## Goal
Review branch `agent/dsh/t11-aa-coding-index` (head f4242a0, base 09b418c) against its brief `tasks/agent-dsh-t11-aa-coding-index.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t11-aa-coding-index-muse-review-2026-11-29.md
- tasks/reviews/t11-aa-coding-index-muse-review-2026-11-29.verdict.json

## Classification and review
- Base 09b418c, head f4242a0. Read-only; write only the two report files.

## Scope
- Inspect `git diff 09b418c f4242a0` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Research report only. Check the cause claim (upstream deprecation; fields null on all 768 cached entries; aliases rejected) against the code citations (src/model-evidence.mjs, src/capability-registry.mjs) and the cache (~/.config/agent2mind/evidence-cache.json: count non-null coding/agentic values yourself, read-only). Do NOT make live AA calls (quota is 99/100). Check the recommended fix names exact fields and file:line and that no secret is in the report.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"t11-aa-coding-index","base":"09b418c","head":"f4242a0",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t11-aa-coding-index-muse-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t11-aa-coding-index-muse-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-t11-aa-coding-index base=f4242a0 -->
