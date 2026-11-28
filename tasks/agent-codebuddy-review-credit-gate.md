# Task: independent review of codex's credit-gate result

Type: review

## Goal
Review branch `agent/codex/credit-gate` (head adabb1c, base a48c1f0) against its brief `tasks/agent-codex-credit-gate.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/credit-gate-codebuddy-review-2026-11-28.md
- tasks/reviews/credit-gate-codebuddy-review-2026-11-28.verdict.json

## Classification and review
- Base a48c1f0, head adabb1c. Read-only; write only the two report files.

## Scope
- Inspect `git diff a48c1f0 adabb1c` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Gate part of T10c. Check: exhausted from any source (codex rate 100% used, data/capacity.json override, provider credit empty) now makes a lane ineligible - intended, confirm no existing path relied on exhausted lanes staying eligible; credit step order (after OpenRouter/health, before overrides); readProviderCredits() in buildCapabilities returns null without a cache file and stale caches become unknown (no block from old data); tests cover only-exhausted-lane -> blocked.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"credit-gate","base":"a48c1f0","head":"adabb1c",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/credit-gate-codebuddy-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/credit-gate-codebuddy-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-credit-gate base=adabb1c -->
