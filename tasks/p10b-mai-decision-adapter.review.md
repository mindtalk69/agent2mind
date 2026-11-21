# Review: P10b — MAI Decision adapter + replay harness

Type: review

## Goal
Independently review branch `agent/codex/p10b-mai-decision-adapter` (already merged at operator request). Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P10a merge
Head: `agent/codex/p10b-mai-decision-adapter`
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-3.8-flash-high (different model family)

Files:
- src/mai-decision.mjs
- src/assessor.mjs
- test/mai-decision.test.mjs
- docs/assessor-comparison.md

## Verified live shape (probed 2026-11-21, must not be re-guessed)
```
POST <resource>/providers/microsoft/v1/systemone
api-key header
{model: "decision-1.1", state, questions}
200 → {model:"microsoft-decision-1.1", answers:{<name>:{type,noul|probabilities|legend|confidence}}, usage}
```
The orchestrator also ran the adapter's live `smoke()`: `{ok:true, model:"microsoft-decision-1.1", noul:0.996…}`.

## How to verify
```bash
cd /home/mlk/agent2mind
git diff main...agent/codex/p10b-mai-decision-adapter
cd /home/mlk/.worktrees/agent2mind/agent-codex-p10b-mai-decision-adapter && npm test
```
The orchestrator ran it: 656 tests, 656 pass, 0 fail. Re-run and quote the real counts.

## Specific questions
1. **Hardcoded resource**: `src/mai-decision.mjs` hardcodes `https://fender-2765-resource.openai.azure.com/...` and the provider id `azure-foundry-1`. Does that violate the registry-first rule (the endpoint should come from the registered provider/target)? Is it blocking for multi-target or portability?
2. Error mapping: 404 wrong deployment, 429, invalid JSON, missing `answers` — do all become `unavailable` without throwing, and is `retry-after` surfaced?
3. Can the key ever appear in a log, error detail or response body?
4. Threshold mirroring: best/plausible, p ≥ 0.6, safe ≥ 0.7 — identical to JEV?
5. `provider: 'both'` — does it record both assessments and return the primary's outcome, never the shadow's?
6. `replay()` — is the agreement denominator correct, and are unavailable rows excluded from agreement but counted in n?
7. Does `docs/assessor-comparison.md` state that modelgrep/AA evidence is advisory and that a policy switch needs a human decision?

## Scope boundary
In scope: the files above. Anything else changed is a scope finding — including package-lock.json (already removed; confirm the final diff is clean).

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated (e.g. live JEV comparison not yet run)
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-3.8-flash-high`, `agent/agy/p10b-mai-decision-adapter-review`)
- **Outcome:** `accept` (0 blocking findings, 1 nonblocking finding `n1` resolved in `7157fc9`)
- **Diff verified:** `git diff --stat 42f35e0...0c6f783` (`src/mai-decision.mjs`, `src/assessor.mjs`, `test/mai-decision.test.mjs`, `docs/assessor-comparison.md`; generated `package-lock.json` dropped in `0c6f783`)
- **Tests verified:** `npm test` 656/656 pass; post-review fix `7157fc9` (`config.endpoint` and `config.providerId` overrides) verified
