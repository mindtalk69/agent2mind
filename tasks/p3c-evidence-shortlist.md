# Task: P3c — evidence shortlist

Type: core

## Goal
Order candidate lanes per task type with Artificial Analysis and modelgrep evidence before JEV decides, and record that evidence with its source and date. An empty or missing collection is `unavailable`, never a fallback to raw Elo. Local readiness and the JEV verdict still win.

Files:
- src/model-evidence.mjs
- src/assessment.mjs
- test/model-evidence.test.mjs

## Classification and review
- Complexity: moderate; one new client plus shortlist ordering.
- Incorrect-result impact: high — wrong ordering sends work to the wrong model.
- Review depth: high-impact; independent reviewer from a different family than codex.
- Base: `main` after P3b merge

## What exists
- `src/model-evidence.mjs` already has `modelgrepLookup`, the evidence cache (24h TTL, failure backoff), `aaCatalog`, and strict "missing is null, never zero" rules.
- `src/assessment.mjs:gatherEvidence(shortlist, …)` is the call site.
- modelgrep docs: `GET /api/v1/rankings/{collection}` returns `{slug, title, metric, answer, count, data[]}`; collections include `design`, `ui-components`, `coding`, `agents`, `local`, `open-source`.

## Scope
- In scope:
  - `modelgrepRanking(collection, {fetchImpl, cache, now, timeoutMs})` → `{ok, slug, answer, count, data, fetchedAt}`; cache ~1h (the API's own edge TTL); a 404/empty `count` is `{ok:false, error:'empty-collection'}`.
  - task-type mapping: UI → `design` then `ui-components`; core → `coding` then `agents`; research/docs → no ranking.
  - shortlist ordering uses the ranking **only when `count > 0`**; records `{collection, answer, count, fetchedAt}` with the evidence.
  - AA stays advisory and key-gated: no `AA_API_KEY` means `external: unavailable`, never an invented score.
  - the ordering is advisory: local readiness (installed/ready/fresh) and the JEV verdict always take precedence.
- Out of scope - do NOT touch:
  - the dashboard, providers/apply, plan lifecycle, docs

## Acceptance criteria
- [ ] `modelgrepRanking('design')` returns the answer, count and fetchedAt and is cached for about an hour
- [ ] an empty collection yields `empty-collection`, never a raw-Elo ordering
- [ ] the UI shortlist follows the design ranking when it has rows, and previous order when it does not
- [ ] AA failure or a missing key is recorded as unavailable, not zero
- [ ] the recorded evidence names the collection, the answer, the count and the fetch date
- [ ] ordering never overrides readiness or the JEV outcome
- [ ] Existing tests and lint still pass

## How to verify
```bash
npm test
node --check src/model-evidence.mjs src/assessment.mjs
```

## Review evidence
- Actual test results: ...
- Known limitations to state: modelgrep republishes AA and Design Arena data, so it is not independent confirmation of AA.
- Reviewers inspect the diff and surrounding context directly.

## Constraints
- No new dependencies (use the global fetch)
- Do not change the provider or adapter APIs
- Match existing style; no unrelated refactors
- If something is ambiguous, choose the simplest option and note it at the end
