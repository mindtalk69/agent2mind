# Task: restore a model quality signal from AA + modelgrep (PRD T11b, follow-up of T11)

Type: core

## Goal
T11 (report `tasks/reports/aa-coding-index-2026-11-29.md`, merged) found that Artificial Analysis retired its
coding and agentic indices upstream: both fields are null for every model on every tier, so routing has had no
quality signal from AA, only price and speed. Operator decision 2026-11-29: combine the AA Intelligence Index with
modelgrep's coding ranking (a composite of CursorBench, FrontierSWE, DeepSWE, LMArena WebDev - the one modelgrep
signal that is not a copy of AA).

Files:
- src/model-evidence.mjs
- src/capability-registry.mjs
- test/model-evidence.test.mjs
- test/capability-registry.test.mjs

## Scope
- In scope:
  1. **AA Intelligence Index** (report section 6, primary fix). `AA_FIELDS` (src/model-evidence.mjs:37-44): replace
     the two retired `data.evaluations.artificial_analysis_coding_index` / `..._agentic_index` entries with
     `data.evaluations.artificial_analysis_intelligence_index`. `aaEvidence` metrics (~:331-337): replace the two
     retired rows with `{ metric: 'artificial_analysis_intelligence_index', value: num(ev.artificial_analysis_intelligence_index), version }`.
     The registry already reads that metric as the general fallback (src/capability-registry.mjs ~:526, :541, :585).
  2. **Stale-but-good ranking instead of nothing.** `modelgrepRanking` (~:371): when the fetch fails or the cache is
     in backoff and the cache row has a `lastGood` value (the cache keeps it, ~:179) no older than 7 days, return
     that value with `stale: true` and `staleAt: <lastGood.at>` (still `ok: true`), instead of `{ ok: false }`.
     Older than 7 days or no lastGood → `{ ok: false }` as today. Export the 7-day constant.
  3. **modelgrep coding composite as a coding signal.** In `refreshRegistry` (src/capability-registry.mjs ~:301-330)
     fetch the `coding` ranking once per refresh (inject it like `aa` / `modelgrep`, default `modelgrepRanking`).
     For a model whose id matches a ranking row with the existing `sameModelId` (src/model-evidence.mjs ~:360;
     exact id or same last path segment only - `glm-5.3` must NOT match `glm-5.3-flash`), add a metric
     `modelgrep_coding_composite` (value = row `metric_value`, 0-100) to that model's evidence, with
     `source: 'modelgrep-ranking'` and `stale` from item 2. In `adviseWorkers` (~:523) for `CODE_TYPES`, prefer in
     this order: `artificial_analysis_coding_index` (kept for when AA brings one back) → `modelgrep_coding_composite`
     (full weight, halved when stale, same `Math.round(value / 5)` scale) → `artificial_analysis_intelligence_index`
     (half weight, as today). The factor text names the source. Non-code task types are unchanged.
  4. Tests: AA projection requests the intelligence index and not the retired fields; `aaEvidence` emits it;
     ranking returns lastGood within 7 days as stale and `{ok:false}` beyond; registry adds the composite only on an
     exact match (`openai/gpt-6.2-sol` vs a row `openai/gpt-6.2-sol` → yes; `z-ai/glm-5.3-flash` vs `z-ai/glm-5.3` → no);
     `adviseWorkers` order: coding index > composite > general (half), stale composite halved.
- Out of scope - do NOT touch: src/assessment.mjs (its `orderEvidenceShortlist` already uses rankings), the
  evidence cache file on disk, AA_FREE_TOOL, any other file. No live network calls in tests (inject fetch/cache).

## Acceptance criteria
- [ ] Tests above pass; existing model-evidence and capability-registry tests pass (update only assertions that
      named the retired fields, and list them in the report).
- [ ] `grep -n "artificial_analysis_coding_index\|artificial_analysis_agentic_index" src/model-evidence.mjs` shows
      no projection or metric row (a comment is fine).
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/model-evidence.mjs && node --check src/capability-registry.mjs
node --test test/model-evidence.test.mjs test/capability-registry.test.mjs
grep -n "artificial_analysis_coding_index\|artificial_analysis_agentic_index" src/model-evidence.mjs
npm test
```

## Constraints
No new dependencies. No live AA or modelgrep calls (AA quota is nearly used up this period). Do not start servers on
7317/7417; tests that spawn `src/server.mjs` pass `A2M_FLEET_AUDIT: 'off'`. Follow
`.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: dsh + codebuddy.
