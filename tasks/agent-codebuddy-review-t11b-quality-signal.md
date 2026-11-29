# Task: independent review of codex's t11b-quality-signal result

Type: review

## Goal
Review branch `agent/codex/t11b-quality-signal` (head 38d6ad8, base ce46707) against its brief `tasks/agent-codex-t11b-quality-signal.md` (committed on main) and
AGENTS.md "Current direction" (karpathy-guidelines, rule 10). Verdict accept or reject.

Files:
- tasks/reviews/t11b-quality-signal-codebuddy-review-2026-11-29.md
- tasks/reviews/t11b-quality-signal-codebuddy-review-2026-11-29.verdict.json

## Classification and review
- Base ce46707, head 38d6ad8. Read-only; write only the two report files.

## Scope
- Inspect `git diff ce46707 38d6ad8` and surrounding code; run the brief's "How to verify" and `npm test`; report counts.
- Lead notes: Check: (1) exact-id matching only - sameModelId (src/model-evidence.mjs ~360) must not let glm-5.3 match glm-5.3-flash or kimi-k3 match kimi-k3.1-pro; test with the real fleet model ids (docs/agents/fleet.json) against a ranking with near-miss ids; (2) stale ranking: lastGood within 7 days returns ok:true stale:true; beyond 7 days ok:false; the cache.fail-then-get path in the catch block really returns the prior lastGood (check createEvidenceCache.fail ~:170-180 keeps lastGood); (3) adviseWorkers order coding index > composite (full, halved when stale) > general (half); non-code types unchanged; (4) model-evidence.mjs ~497/574 still map modelgrep's republished AA fields - fine, not the AA projection; (5) no live network in tests; (6) a stale field forced via pick?.stale in resolveField does not mark other sources' fresh values stale.
- Also write the verdict file: `{"verdict":"accept|reject","reviewer":"codebuddy/<model>","task":"t11b-quality-signal","base":"ce46707","head":"38d6ad8",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}` (a reject needs at least one blocking finding; an accept none). Write the verdict from YOUR OWN findings: every finding heading in your report appears in the JSON with the same id and severity; never copy another verdict file.
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings with file:line and a concrete scenario; checks performed; areas not verified.

## How to verify
```bash
test -s tasks/reviews/t11b-quality-signal-codebuddy-review-2026-11-29.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/t11b-quality-signal-codebuddy-review-2026-11-29.verdict.json"))'
```

## Constraints
- Read-only; no servers on 7317/7417; no external network. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=codebuddy branch=agent/codebuddy/review-t11b-quality-signal base=38d6ad8 -->
