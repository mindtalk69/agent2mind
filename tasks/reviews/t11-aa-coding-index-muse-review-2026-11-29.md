# Independent review: dsh t11-aa-coding-index (research report)

- **Task:** `t11-aa-coding-index` (PRD T11, research; report only)
- **Branch reviewed:** `agent/dsh/t11-aa-coding-index`, head `f4242a0`, base `09b418c`
- **Brief:** `tasks/agent-dsh-t11-aa-coding-index.md` (committed on main)
- **Reviewer:** muse (this review); report author: dsh
- **Date:** 2026-11-29
- **Verdict:** **accept** (no blocking findings; one should-fix, one note below)

## Scope of this review

Read-only. Inspected `git diff 09b418c f4242a0` (one new file, 307 lines, no
`src/` or `data/` change), the brief, `src/model-evidence.mjs` (`AA_FIELDS`
~37-44, `createAaClient` ~198, `aaCatalog` ~237-281, `aaEvidence` ~307-351,
cache ~133-135), `src/capability-registry.mjs` (refresh ~301-330, advise
~454/~523-541, facts ~584-585), `src/paths.mjs:9`, and the evidence cache
`~/.config/agent2mind/evidence-cache.json` (read-only `node -e` census, no
writes). Per the lead notes I made **zero live AA calls** (quota is tight) and
used **no external network**, so live-call and AA-docs claims are recorded as
unverified rather than re-proven. Ran the brief's "How to verify" and
`npm test`. Wrote only the two files this task names.

## Verdict rationale

The report answers the brief's question with the correct cause direction and a
minimal, correctly-addressed fix, and it meets all four acceptance-criteria
elements (cause with evidence, observed field list, recommended change with
file:line, stated gaps in §8). Every code citation I checked resolves to the
behavior described, and the load-bearing cache claim (both index fields null on
all 768 cached entries) reproduces exactly. The one factual error found (B1)
is in ancillary price/speed non-null counts and touches neither the cause
conclusion nor the recommended fix, so it is should-fix, not blocking. No
secret is present and no out-of-scope file was touched.

AGENTS.md "Current direction" rule 10 (karpathy-guidelines): the report
recommends the smallest change (swap two dead projection fields for one live
one, two edits, no new dependency, no paid tier), keeps the failure mode
visible (truncation fails closed), and ships reproduction commands — consistent
with simplicity-first, surgical-change, goal-driven-with-verify behavior.

## Findings

### B1 (should-fix): §2 census table overstates non-null price/speed coverage

- **File:** `tasks/reports/aa-coding-index-2026-11-29.md:68-70`
- **What the report says:** `price_1m_input_tokens`, `price_1m_output_tokens`
  and `median_output_tokens_per_second` are non-null on 768/768 entries.
- **What the cache actually holds** (independent recount on the same row,
  `at: 2026-11-28T19:20:47.522Z`, 768 entries): `price_1m_input_tokens`
  non-null on **469**, `price_1m_output_tokens` non-null on **469**,
  `median_output_tokens_per_second` non-null on **397**. Field presence is
  768/768 (the objects exist); non-null values are not.
- **Concrete scenario:** run the report's own §9 reproduction snippet and
  extend the census with
  `e.pricing.price_1m_input_tokens != null` /
  `e.performance.median_output_tokens_per_second != null` filters — the
  counts come back 469/469/397, not 768/768/768.
- **Impact:** none on the cause conclusion (the coding/agentic 0/768 claim is
  correct) and none on the fix; but a reader sizing "price and speed always
  available" from this table would be misled, and the table is the brief's
  "observed field list" deliverable, so it should be corrected to
  469/469/397.
- **Suggested action:** correct the three Non-null cells; optionally note
  that sparse price/speed is expected (free-tier projection) and orthogonal
  to the retired indexes.

### B2 (note): report header labels the reviewer as muse

- **File:** `tasks/reports/aa-coding-index-2026-11-29.md:5`
- **Detail:** the header line reads `**Reviewer:** muse`, but the report was
  authored on dsh's branch; muse is the assigned reviewer of the task, not
  the report's author. Harmless, but it confuses provenance — the line should
  read `**Author:** dsh` (with the task's reviewer recorded in the task
  thread, not the report).
- **Suggested action:** relabel to author; no re-verification needed.

## Claims checked and corroborated

| # | Report claim | Evidence (independent) | Result |
|---|---|---|---|
| C1 | Only the report file was added; no `src/`/`data/` change | `git diff 09b418c f4242a0 --stat`: 1 file, 307 insertions; `git diff ... -- src data` empty | confirmed |
| C2 | `AA_FIELDS` requests both index names (`:40-41`); free tool `:30`, endpoint `:31` | read `src/model-evidence.mjs:30-44` | confirmed |
| C3 | Fetch pages with `fields: AA_FIELDS` (`:263`), requires tool in `tools/list` (`:252`), writes cache (`:274`), cache key `aa:catalog:aa_language_models_free` (`:239`) | read `:237-281` | confirmed |
| C4 | `aaEvidence` maps coding/agentic at `:332-333`, drops nulls at `:348`, records missing as limitation at `:338-339`; endpoint metadata at `:273`/`:310` | read `:307-351` | confirmed |
| C5 | Cache path via `:133-135` + `src/paths.mjs:9`; row metadata `at 2026-11-28T19:20:47.522Z`, `indexVersion 5`, `pages 4`, `helpRead true`, 768 entries, usage `remaining 80/100` | read code; cache census: same `at`, `indexVersion 5`, 768 entries, `usage.remaining 80/limit 100` | confirmed |
| C6 | Coding/agentic fields present on 768/768 entries, **0 non-null**; no other `evaluations` keys in projection; sample `{coding:null, agentic:null}` | census: eval-key set is exactly the two names; `coding non-null: 0`, `agentic non-null: 0`; entry0 sample matches | confirmed |
| C7 | `AA_FIELDS` does not request the Intelligence Index and `aaEvidence` does not emit it | `:37-44` has no intelligence entry; `:331-337` has no intelligence metric | confirmed |
| C8 | Registry already consumes the Intelligence Index (`:526` fallback, `:454` half weight, `:541`, `:584-585` JEV/facts); `CODE_TYPES` prefers coding at `:523` | `grep`/read of `src/capability-registry.mjs` matches all six sites | confirmed |
| C9 | Recommended fix names exact field `data.evaluations.artificial_analysis_intelligence_index` / metric `artificial_analysis_intelligence_index` at `src/model-evidence.mjs:40-41` and `:331-337` | field/metric names are the documented canonical spellings used across `src/model-evidence.mjs:490,567`; addressed lines are the exact rows to replace | confirmed |
| C10 | No secret in the report | `grep -in 'sk-\|api.key.\{10\}\|bearer'` on the report: no hits; only field names, counts, one slug sample | confirmed |
| C11 | TTL 24h (`:20`), 75k `limit_chars`/200-row pages (`:24-26`, `:263`, `:297`), truncation fails closed (`:267`, `:297`) | read code | confirmed |

## Checks performed

1. `git diff --stat 09b418c f4242a0` → `tasks/reports/aa-coding-index-2026-11-29.md | 307 +++`, 1 file.
2. `git diff 09b418c f4242a0 -- src data` → empty (brief's scope check passes).
3. `test -s tasks/reports/aa-coding-index-2026-11-29.md` → passes (307 lines).
4. Read-only cache census (`node -e`, no writes): 768 entries; coding 0 non-null, agentic 0 non-null; price_in 469, price_out 469, speed 397; eval-key set exactly the two canonical names.
5. Read `src/model-evidence.mjs` lines 1-80, 190-351 and `src/capability-registry.mjs` refresh/advise/facts regions; all cited `file:line` targets resolve.
6. Secret scan of the report (key-pattern grep) → clean.
7. `npm test` → **1364 pass, 0 fail, 0 skipped** (`# pass 1364`, `# fail 0`), ~57s.

## Areas not verified (and why)

- **Live AA behavior** (§3: alias rejection text, Intelligence 46/200 on page 1, `tools/list` descriptions, usage `99/100`): the lead forbade live AA calls (quota 99/100) and I made none, so these rest on the author's log alone. The §9 live-check command is recorded and runnable by someone with quota.
- **AA documentation claims** (§4: deprecation note, free/pro endpoint prose, six Capability Index names): no external network per this task's constraints, so the quoted docs were not re-fetched. The cause conclusion does not depend solely on them — the 768/768 cached nulls plus the correct projection independently establish "source returns null on this tier".
- **Pro-tier payload**: gated (403 + quota use); author correctly did not call it; neither did I.
- **Post-fix page size** (whether the Intelligence Index keeps a 200-row page under 75k chars) and **Capability Index live values**: flagged as open in the report's own §8; accepted as follow-up work, not review-blockers.
- **modelgrep coding coverage** (4 models, 18/86 workers) and the "Coding Agents" leaderboard note: consistency-checked against `src/model-evidence.mjs:567` (modelgrep republishes AA) only; snapshot counts not recounted.

## Conclusion

Accept. The report delivers what the brief asked — cause (upstream removal,
not our projection/tier/rename), observed fields, an exact minimal fix with
file:line, and honest gaps — with its load-bearing claims independently
reproduced. B1 should be fixed for accuracy but does not change the outcome;
B2 is cosmetic.
