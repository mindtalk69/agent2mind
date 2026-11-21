# Task: P10b — MAI Decision 1.1 adapter + replay harness

Type: core

## Goal
Add Microsoft-Decision-1.1 as a second assessor through the existing Azure Foundry resource, and a replay harness that scores any assessor over stored decisions. Shadow mode records both assessments and never lets the shadow override the primary. Nothing switches the policy without a human reading the comparison.

Files:
- src/mai-decision.mjs
- src/assessor.mjs
- test/mai-decision.test.mjs
- docs/assessor-comparison.md

## Classification and review
- Complexity: moderate; one adapter plus a comparison harness.
- Incorrect-result impact: high — this is the safety gate.
- Review depth: high-impact; independent reviewer from a different family than codex.
- Base: `main` after P10a merge

## Verified live shape (probed 2026-11-21, do not re-guess)
```
POST https://fender-2765-resource.openai.azure.com/providers/microsoft/v1/systemone
headers: api-key: <AZURE key from the provider vault>, content-type: application/json
body: { "model": "decision-1.1", "state": <text|json>, "questions": { <name>: {type, instructions, criteria} } }

200 → { "model": "microsoft-decision-1.1",
        "answers": { <name>: { "type": "noul", "noul": 0.9781548224842087 } },
        "usage": { "input_tokens": 34, "output_tokens": 1 } }
```
- `model` is the **deployment name** (`decision-1.1`); the response reports the underlying model.
- Question types: `noul` (probability), `choice` (one label + probabilities), `score` (ordered levels).
- Wrong deployment names return 404 `DeploymentNotFound`; 400 is a malformed question; 429 is the rate limit.
- `chat_completion` and `completion` capabilities are false — this is not a chat model. Use the decision endpoint.

## Adapter contract
`assess()` from P10a, implemented for `provider: 'mai-decision'`:
- `best` → `score` question with the JEV criteria `['wrong','risky','plausible','best']`
- `safe` → `noul` question with the same intent as JEV's safe check
- map to `{outcome, probability, confidence, provider:'mai-decision', model:'microsoft-decision-1.1', detail, fetchedAt, usage}`
- mirror JEV's thresholds: accept when the top level is `best`/`plausible`, its probability ≥ 0.6 and the safe probability ≥ 0.7; otherwise `escalate`
- any HTTP error, missing `answers`, or missing `noul` → `outcome: 'unavailable'`
- **never invent a probability**: if the response shape lacks it, record `null`

## Shadow + replay harness
- `assess({...}, { provider: 'both' })` runs the primary (JEV) and the shadow (MAI), records both, and returns the primary outcome plus `shadow: {...}`.
- `replay(decisions, assessors, {cache, now})` scores stored decisions with each assessor and reports per assessor: n, accept/escalate/unavailable counts, agreement with the primary, and disagreements.
- `docs/assessor-comparison.md` documents the command, the sample size, and the result table. It must state that modelgrep/AA evidence is advisory and that a policy switch needs a human decision.

## Scope
- In scope: the adapter, the assessor dispatch entry, the replay harness, the comparison doc.
- Out of scope - do NOT touch: the dashboard, providers/apply, plan lifecycle, the JEV thresholds.

## Acceptance criteria
- [ ] a live smoke call to `decision-1.1` returns a valid `noul` answer (documented command, run once)
- [ ] the adapter maps `score`/`noul` answers to outcome, probability and confidence without inventing values
- [ ] wrong deployment → `unavailable`, not an exception; 429 → `unavailable` with retry guidance
- [ ] `provider: 'both'` records both assessments and the returned outcome is the primary's
- [ ] `replay` produces per-assessor counts and a disagreement list from stored assessments
- [ ] no test requires the network (mock `fetch`); the live smoke is a documented manual step
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/mai-decision.mjs src/assessor.mjs
# live smoke (manual, documented):
AZURE_FOUNDRY_KEY=$(cat ~/.config/agent2mind/providers/azure-foundry-1.key) \
  node -e "import('./src/mai-decision.mjs').then(m => m.smoke())"
```

## Review evidence
- Actual test results: ...
- Known limitations to state: decision output has no rationale; wording/option-order sensitivity is documented by Microsoft; shadow mode costs one extra call per decision.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies
- Never log or return the API key
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
