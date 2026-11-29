# Task: independent review of claude's t33-workbuddy result

Type: review

## Goal
Review branch `agent/claude/t33-workbuddy` (head 2b37d3c, base 3283554) against its brief `tasks/claude-t33-workbuddy.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t33-workbuddy-opencode-review-2026-11-29.md
- tasks/reviews/t33-workbuddy-opencode-review-2026-11-29.verdict.json

## Classification and review
- Base 3283554, head 2b37d3c. Read-only; write only the two report files.

## Scope
- Inspect `git diff 3283554 2b37d3c` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Orchestrator-written provider-config change. Implementer 1493/1493. Check: alias canonicalKind applied at every boundary (loadProviders, validateProvider, normalizeProvider, kindMeta, canonicalEndpoint) so a kind:codebuddy provider keeps id/key/binding; no code path sends a WorkBuddy key over the network (probeUrl, discovery, any other fetch with the vault key - search for it); env exports for a bound codebuddy agent (key ref only, no empty BASE_URL); the codebuddy adapter does not let other agents bind workbuddy; the logo SVG is inert (no script/handlers/external refs); the warning is set via textContent; parseModelListing cannot invent ids; dispatch flags for codebuddy still include --dangerously-skip-permissions (env.sh compose). Note data/agents.json live entry was updated outside the diff with a backup - say if the repo default and live entry disagree.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"opencode/<model>","task":"t33-workbuddy","base":"3283554","head":"2b37d3c",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t33-workbuddy-opencode-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t33-workbuddy-opencode-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=opencode branch=agent/opencode/review-t33-workbuddy base=2b37d3c -->
