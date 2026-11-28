# Task: independent review of copilot's store-cache result

Type: review

## Goal
Review branch `agent/copilot/store-cache` (head a620968, base b9189ee) against its brief `tasks/agent-copilot-store-cache.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/store-cache-muse-review-2026-11-28.md
- tasks/reviews/store-cache-muse-review-2026-11-28.verdict.json

## Classification and review
- Base b9189ee, head a620968. Read-only; write only the two report files.

## Scope
- Inspect `git diff b9189ee a620968` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: the worker that actually ran was GPT-6.1-Terra via Copilot Auto (not mai-code-2, see T31). Incremental reads: unchanged file served from memory, appended bytes parsed only, torn last line handled, shrink/replace/missing -> full reload; other processes' appends seen on next read; writes under withLock reflected; list()/get() never hand out the cached object; submit dedup unchanged; memory growth with the 148.8 MB real file (~26k jobs); copilot measured 100k lines 324 ms first vs 59 ms repeated.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"muse/<model>","task":"store-cache","base":"b9189ee","head":"a620968",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/store-cache-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/store-cache-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-store-cache base=a620968 -->
