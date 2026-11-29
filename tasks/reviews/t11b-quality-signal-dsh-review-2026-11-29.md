# Independent review: T11b quality signal (AA Intelligence + modelgrep coding composite) — base ce46707, head 38d6ad8

Verdict: **accept**. No blocking findings. Three notes (N1–N3); none requires a change before merge.

## Classification and scope

- Base `ce46707`, head `38d6ad8` (single commit `38d6ad8`, `agent(codex): agent/codex/t11b-quality-signal`).
- `git diff --stat ce46707 38d6ad8`: 4 files, +143/−20 — `src/model-evidence.mjs`,
  `src/capability-registry.mjs`, `test/model-evidence.test.mjs`, `test/capability-registry.test.mjs`.
  `--name-status` shows only those four; all are in the brief's `Files:` allowlist.
- No `package.json`/lockfile change, no new dependency, no secret in the diff; `git diff --check` clean.
- Read-only review: only the two report files were written. No implementation file touched, no server
  started on 7317/7417, no external network call. Live caches were read only; the one probe that could
  write used a throwaway copy under `/tmp`.
- AGENTS.md "Current direction" rule 10 / karpathy-guidelines: the change is surgical (one projection
  list, one field selector, one evidence record, one new injected parameter, tests), adds no
  abstraction, and is verified by tests that fail on base. Note N1 is the only place where the
  generic `resolveField` change is broader than this task's single field.

## What the change does (brief conformance)

1. **AA Intelligence Index** — `AA_FIELDS` now requests
   `data.evaluations.artificial_analysis_intelligence_index` and no longer requests the two retired
   coding/agentic fields (`src/model-evidence.mjs:37-43`); `aaEvidence` emits
   `artificial_analysis_intelligence_index` with the catalog `vN` version
   (`src/model-evidence.mjs:331`). The registry's existing general fallback consumes it
   (`src/capability-registry.mjs:542`).
2. **Stale-but-good ranking** — `RANKING_MAX_STALE_MS` exported (`src/model-evidence.mjs:368`);
   `staleRanking` returns `{...lastGood.value, cached:true, stale:true, staleAt}` for
   `0 <= age <= 7d` (`:370-377`); used on the backoff path (`:383`) and the catch path after
   `cache.fail` (`:399-400`). `createEvidenceCache.fail` preserves `lastGood` (`:169-180`).
   Older than 7 days / no `lastGood` → `{ok:false}`.
3. **modelgrep coding composite** — fetched once per refresh via the new injectable `ranking`
   parameter, default `modelgrepRanking` (`src/capability-registry.mjs:302,326`); a row is matched
   with the existing `sameModelId` (`:333`); a finite 0–100 `metric_value` becomes
   `modelgrep_coding_composite` with `source:'modelgrep-ranking'`, the ranking URL, `fetchedAt` and
   `stale` (`:334-341`). `adviseWorkers` order is AA coding index → composite (full; halved when
   stale) → general Intelligence (half) for `CODE_TYPES`; non-code types keep the old agentic path
   (`:535-557`).
4. **Tests** — new tests for the AA projection/emission, the stale ranking window and backoff, the
   registry composite match, and the advice order. No AA-projection assertion needed updating.
   `test/capability-registry.test.mjs` still uses `artificial_analysis_coding_index` as a synthetic
   registry metric (base lines 22-25, 55-57, 253, 403); those tests exercise merge/conflict/advice,
   not the AA projection, still pass, and correctly stay unchanged. `test/model-evidence.test.mjs`
   had no such assertion. The only harness edits are the `ranking: noRanking` injections so no test
   reaches the network.

## Checks performed (all run on head 38d6ad8)

- `node --check src/model-evidence.mjs && node --check src/capability-registry.mjs` → OK.
- Brief grep: `grep -n "artificial_analysis_coding_index\|artificial_analysis_agentic_index" src/model-evidence.mjs`
  → only `:497` (modelgrep's republished `benchmarks.artificial_analysis` mapping) and `:574`
  (OpenRouter's republished mapping). These are the republished-AA mappings the lead note excludes,
  not the AA projection or `aaEvidence` row.
- `node --test test/model-evidence.test.mjs test/capability-registry.test.mjs` → **40 tests, 40 pass,
  0 fail**.
- Same two test files against a `git archive ce46707` tree → **36 pass / 4 fail**, and the four
  failures are exactly the four new tests: "refresh fetches the coding ranking once…", "advice
  prefers AA coding…", "ranking keeps its last good result…", "AA free catalog projects and emits
  the versioned Intelligence Index". The tests are real acceptance evidence, not tautologies.
- `npm test` → **1..1368, tests 1368, pass 1368, fail 0, cancelled 0, skipped 0, todo 0**, exit 0,
  ~19.6 s.
- **Exact-id matching, real fleet ids** (`docs/agents/fleet.json` values, `catalogModel` where set)
  against a near-miss ranking set: `gpt-6.2-sol` → `openai/gpt-6.2-sol` yes / `...-mini` no;
  `kimi-code/k3.1-pro` → exact yes / `kimi-code/k3` and `kimi-k3` no; `opencode-go/glm-5.3-flash`
  → exact yes / `z-ai/glm-5.3` no; `deepseek/deepseek-v4.1-flash-1017` → exact yes /
  `deepseek/deepseek-v4.1-flash` no. Provider-prefixed rows are matched for bare fleet ids
  (`grok-4.7` → `x-ai/grok-4.7`), and a bare row does not match a provider-prefixed fleet id.
- **End-to-end `refreshRegistry` with the real fleet lane list** and a ranking containing both exact
  and near-miss rows: one `ranking('coding')` call; composites were `codex 68` (not the `-mini` 90),
  `dsh 42` (not the non-dated 88), `kimi 61` (not `kimi-code/k3` 99), `opencode 55` (not
  `z-ai/glm-5.3` 73), `muse 33`; the other fleet lanes had no exact row and got no field.
- **Stale ranking**: with the real `createEvidenceCache`, a success at t0 and a 503 at t0+6d returns
  `ok:true, stale:true, staleAt:t0`; the catch path's `fail()`-then-`get()` really returns the prior
  `lastGood` (cache row after failure still has `lastGood`); the committed test asserts exactly
  7 days is still stale and 7 days + 1 ms is `ok:false`; while in backoff there is no refetch.
  A copy of the live `modelgrep:ranking:coding` cache row (ok:false, `lastGood` at
  2026-11-26T20:46:34.825Z, 25 rows) with an injected 503 returns
  `{ok:true, stale:true, staleAt:"2026-11-26T20:46:34.825Z", cached:true, count:25}` — the real
  prior payload survives, not just a synthetic one.
- **Advice order end-to-end** (registry refresh → `adviseWorkers`): `core` with a fresh 68 composite
  → `modelgrep_coding_composite 68` = 14 points; with `stale:true` → same value `(stale, halved)` =
  7; `docs` ignores the composite and uses `general intelligence index 60 … half weight` = 6.
- **Stale-field propagation**: a stale composite record does **not** mark the fresh AA Intelligence
  field stale (that field stayed `fresh`, value 60), and it does not mark other sources' observations
  stale. The multi-origin same-metric ordering caveat is N1.
- **No live network in tests**: every new test injects `fetchImpl`, `aa`/`modelgrep`/`openrouter`,
  `ranking`, or a fake AA client; the full suite completed in ~19.6 s with no network stall. Live
  caches were only read to confirm row shape (`metric_value` is numeric; the 2026-11-26 coding
  lastGood is 45.4–97, inside the 0–100 guard).

## Lead-note checklist

1. **Exact-id only** — pass. `sameModelId` rejects all near misses (glm-5.3 vs glm-5.3-flash,
   kimi-k3 vs kimi-k3.1-pro) and matches only exact ids or a bare fleet id to a provider-prefixed row;
   the fleet-id matrix and the end-to-end refresh are in Checks. Live-ranking coverage is N3.
2. **Stale ranking** — pass. `lastGood` within 7 days returns `ok:true stale:true staleAt:<lastGood.at>`;
   beyond 7 days `ok:false`; the catch path's `fail()` keeps and returns `lastGood` (checked in the
   code and with the real cache row copied to `/tmp`).
3. **`adviseWorkers` order** — pass. coding index > composite (full; halved when stale) > general
   (half) for `CODE_TYPES`; non-code types unchanged.
4. **modelgrep/OpenRouter republished AA mappings** — fine. `src/model-evidence.mjs:497` and `:574`
   are those mappings, not the AA projection; the brief's grep target has no AA projection/`aaEvidence`
   row left.
5. **No live network in tests** — pass. Every new test injects its fetch/cache/source; full suite runs
   in ~19.6 s with no network.
6. **`pick?.stale` scope** — other fields and other observations stay fresh (verified); the only caveat
   is same-field multi-origin order dependence, N1, which is unreachable with today's single
   `modelgrep-ranking` producer.

## Findings

### N1 (note) — `resolveField` staleness is order-dependent across multiple origins of one metric
- File: `src/capability-registry.mjs:116`.
- The new line marks the whole field stale from `pick?.stale`, where `pick` is `distinct[0]` (the
  first independent origin in record order), not the freshest observation. Repro with
  `buildModelProfile`: records `[modelgrep-ranking stale 68, other-source fresh 68]` → field
  `freshness:"stale"`, `stale:true`; reversing the two records → `freshness:"fresh"`, `stale:false`.
  A second origin reporting the same metric fresh is therefore ignored if the stale one is first.
- Not reachable with today's producers: `modelgrep-ranking` is the only emitter of
  `modelgrep_coding_composite`, and its record has only that metric, so the current composite is
  single-origin and correctly stale/fresh. The record-level `stale` flag is likewise applied to every
  metric in a stale record (`src/capability-registry.mjs:72`), but that record carries only the
  composite, so no other metric is affected. Recorded as a note for the next source that adds an
  independent observation of the same metric (e.g. a second coding ranking); the simple fix would be
  to let a fresh independent origin keep the field fresh, not to change the current single-source
  behavior.

### N2 (note) — a fresh pre-change AA catalog cache delays the Intelligence Index by up to the 24 h TTL
- File: `src/model-evidence.mjs:242` (cache key is `:238`).
- The catalog cache key did not change, and the old projection never requested the Intelligence
  Index. The live cache read for this review has `aa:catalog:aa_language_models_free` at
  2026-11-28T19:20:47.522Z with **768 rows, 0** carrying
  `artificial_analysis_intelligence_index` and 768 carrying the retired coding key. A fresh cache
  hit therefore keeps returning rows with no Intelligence Index until the 24 h TTL expires
  (~2026-11-29T19:20Z at review time 07:14Z) or the cache is cleared; the `missing()` recheck does
  not trigger because the model is still "matched".
- Mitigation: modelgrep's republished AA data already supplies Intelligence for several fleet models
  in the live cache (gpt-6.2-sol 57.3, muse 36.6, deepseek 32.4, grok 35.4, qwen 28.5), so the
  general fallback is not blank for those. The modelgrep composite is also new/warm-cacheable. The
  primary AA fix is simply delayed on a warm cache.
- Deliberate tradeoff, not a defect: the brief puts the evidence cache file out of scope and the AA
  quota was 99/100 used (reset 2026-11-30T06:52Z), so forcing a refetch would likely hit
  `quota_low`. Note only; no cache-key change requested.

### N3 (note) — the live coding ranking covers only 1 of 10 fleet lanes by exact id
- File: `src/capability-registry.mjs:333`.
- Using the live `modelgrep:ranking:coding` lastGood (2026-11-26, 25 rows, values 45.4–97), the only
  exact fleet match is `grok-4.7` → `x-ai/grok-4.7` (51.7). The other nine lanes are near misses or
  absent: `kimi-code/k3.1-pro` vs ranking `moonshotai/kimi-k3`; `opencode-go/glm-5.3-flash` vs
  `z-ai/glm-5.3` (correctly not matched — different model); `gemini-4-hydrogen-high` vs
  `google/gemini-4-hydrogen` (variant); `Qwen3.8-Flash` vs `qwen/qwen3.8-max-0902` (variant);
  `gpt-6.2-sol`, `muse-spark-1.3`, `deepseek/deepseek-v4.1-flash-1017`, `hy3`, `mai-code-2` not in
  the coding top 25. This is the specified exact-id rule working (no false match), not a matching
  defect; coverage will improve only when ranking rows or the fleet aliases/catalogModel align.
  Note only.

## Areas not verified

- No live Artificial Analysis or modelgrep fetch: the AA projection/emission is verified with the
  fake client in the committed test plus the T11 report and the read-only cache census, not a fresh
  AA response. The modelgrep ranking row shape is verified from the cached 2026-11-26 payload, not a
  fresh fetch.
- No production `refreshRegistry`/tick run, no dispatch, no dashboard, no server on 7317/7417.
- The AA cache/TTL transition and the quota behaviour after the 2026-11-30 reset were reasoned from
  the code and cache timestamps, not executed.
- AA's direct Intelligence Index and modelgrep/OpenRouter's republished Intelligence were not compared
  live. If their values or versions differ, the existing `resolveField` conflict rule (it compares
  raw values across origins) nulls the general fallback; this is pre-existing behaviour and the new
  tests do not exercise a skew (the live AA catalog cache has no Intelligence field yet, so it cannot
  conflict today).
- The implementer's own completion report (which the brief asks to list changed assertions) is not
  in the diff; the diff contains no changed retired-field assertions to list.
