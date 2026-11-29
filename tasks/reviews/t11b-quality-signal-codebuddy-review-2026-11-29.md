# Review: t11b-quality-signal (codex) — codebuddy, 2026-11-29

- **Branch reviewed:** `agent/codex/t11b-quality-signal`
- **Base / head:** `ce46707` / `38d6ad8`
- **Brief:** `tasks/agent-codex-t11b-quality-signal.md`
- **Guidelines:** AGENTS.md "Current direction" rule 10 → `.agents/skills/karpathy-guidelines/SKILL.md` (rules 1–4)
- **Verdict:** **accept** (no blocking findings)

## Diff scope

4 files, +143/−20, all inside the brief's file list:

| File | Change |
|---|---|
| `src/model-evidence.mjs` | `AA_FIELDS` + `aaEvidence` swap retired coding/agentic rows for the AA Intelligence Index; `RANKING_MAX_STALE_MS` export, `staleRanking()` helper, backoff/catch paths return prior `lastGood` as `ok:true, stale:true` |
| `src/capability-registry.mjs` | import `modelgrepRanking`/`MODELGREP_RANKINGS_URL`/`sameModelId`; observation `stale` propagation; `resolveField` picks stale from the chosen origin; `refreshRegistry` fetches `coding` ranking once and adds `modelgrep_coding_composite` on exact id match; `adviseWorkers` preference order coding index → composite → general |
| `test/model-evidence.test.mjs` | new AA Intelligence projection test, new 7-day stale-ranking test |
| `test/capability-registry.test.mjs` | `noRanking` stub on all `refreshRegistry` call sites, new exact-match ranking test, new `adviseWorkers` order test |

No implementation file was touched by this review; working tree stayed clean.

## Findings

### N1 — note — `src/model-evidence.mjs:497` (and `:574`)

The acceptance grep still prints two lines because the modelgrep (`:497`) and OpenRouter (`:574`) adapters map *republished* AA fields, including the retired `artificial_analysis_coding_index` / `artificial_analysis_agentic_index`, to their original names. Concrete scenario: running the brief's `grep -n "artificial_analysis_coding_index\|artificial_analysis_agentic_index" src/model-evidence.mjs` returns exactly these two lines and nothing from `AA_FIELDS` or `aaEvidence`. This is expected — lead note (4) explicitly scopes these out ("not the AA projection") — so the grep criterion is satisfied. No action needed.

## Checks performed

1. `node --check src/model-evidence.mjs && node --check src/capability-registry.mjs` → both OK.
2. `node --test test/model-evidence.test.mjs test/capability-registry.test.mjs` → **40 tests, 40 pass, 0 fail** (including the 3 new tests).
3. `grep -n "artificial_analysis_coding_index\|artificial_analysis_agentic_index" src/model-evidence.mjs` → 2 matches, both republished mappings (see N1); no projection/metric row of `aaEvidence` remains.
4. `npm test` → **1368 tests, 1368 pass, 0 fail**, 0 skipped/todo.
5. **Exact-id matching (lead note 1).** Exercised `sameModelId` with all 10 real fleet ids from `docs/agents/fleet.json` against ranking rows containing deliberate near-misses. `glm-5.3` does **not** match `opencode-go/glm-5.3-flash`; `kimi-k3` does **not** match `kimi-code/k3.1-pro`; `gpt-6.2` does **not** match `gpt-6.2-sol`. Only exact ids (and the intended provider-prefix-only form) matched. Existing integration test (`test/capability-registry.test.mjs:192`) also confirms `z-ai/glm-5.3` gives no composite for `z-ai/glm-5.3-flash`.
6. **Stale ranking (lead note 2).** Direct checks with an in-memory cache: fetch failure at +1 day → `{ok:true, stale:true, staleAt:<lastGood.at>, cached:true, data:[...]}`; backoff path at +1 day → same without a fetch attempt; at +8 days → `{ok:false}`. `RANKING_MAX_STALE_MS === 604800000` (7 days), boundary at exactly 7 days still stale. Confirmed `createEvidenceCache.fail` (`src/model-evidence.mjs:175-179`) retains `lastGood: {at, value}` and the post-`fail` `get` exposes it, so the catch block's `cache?.get(...).lastGood` really returns the prior good value.
7. **adviseWorkers order (lead note 3).** Verified via `test/capability-registry.test.mjs:310`: for `core`, coding index (50→10 pts) outranks composite (68→14 pts, stale→7 pts), which outranks general (60→6 pts). A `docs` task with composite+general still scores the general fallback (6 pts), so non-code types are unchanged. Factor strings include the metric name (`modelgrep_coding_composite` / `artificial_analysis_coding_index`), naming the source.
8. **AA projection (brief item 1).** New test asserts `aaCatalog` requests only `data.evaluations.artificial_analysis_intelligence_index` and `aaEvidence` emits only that versioned metric; the retired fields present in the fixture are not projected.
9. **resolveField isolation (lead note 6).** `buildModelProfile` with `[stale src-A, fresh src-B]` reporting the same metric/value → field-level `stale:true` (picked origin is stale) while observation `src-B.stale` stays `false`. A stale pick does not mark other sources' fresh observations stale.
10. **No live network in tests (lead note 5).** Every `refreshRegistry` call site in `test/capability-registry.test.mjs` injects `ranking: noRanking` (directly, via `...quiet`, or via `opts`); scheduler tests inject a `refresh` mock; server-spawning tests set `A2M_CAPABILITY_REGISTRY=off` (and/or `A2M_FLEET_AUDIT=off`). The new tests drive `fetchImpl`/`cache` only.
11. **Karpathy rules (AGENTS.md rule 10).** Changes are surgical (only the four brief-listed files), simple (one small `staleRanking` helper, no new deps, no speculative config), and goal-driven with explicit verify assertions. No unrelated refactoring found; the `AA_FIELDS` field count stays routing-relevant (comment at `src/model-evidence.mjs:34-36` remains accurate).

## Areas not verified

- No live AA/modelgrep/OpenRouter responses were fetched (per brief constraint: no external network); all behavior was validated with injected `fetchImpl`, `cache`, and `ranking`.
- The real modelgrep `coding` ranking response shape (`id` and `metric_value` fields, 0–100 scale) was not checked against a live payload; only the brief's stated contract and test fixtures were used.
- Persistence of a stale ranking across process restarts (on-disk cache file) was not exercised — tests used `createEvidenceCache({ file: null })` or stub caches.
- Live quota/backoff timing against the real cache file and the `A2M_CAPABILITY_REGISTRY` server path was not exercised end-to-end.

## Conclusion

The diff implements all three brief items with surgical, verified changes. `node --check`, the two targeted test files, and the full `npm test` suite are green; each lead-note probe (exact-id matching, stale ranking + `lastGood` retention, advice ordering, resolveField isolation, no live network) passed. One non-blocking note (N1) documents the expected residual grep lines. **Accept.**
