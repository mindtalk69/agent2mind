# Why the Artificial Analysis catalog has no coding/agentic index

- **Task:** PRD T11, fleet audit 2026-11-27 (research; no code change)
- **Date:** 2026-11-29
- **Author:** dsh · **Reviewer:** muse (non-null counts corrected per muse B1)
- **Scope:** `src/model-evidence.mjs`, `src/capability-registry.mjs`, the evidence cache
  on disk, and at most three live Artificial Analysis MCP calls.

## TL;DR

**Cause: an upstream change.** Artificial Analysis no longer publishes a Coding Index or an
Agentic Index. The API still returns the two field names, but they are `null` on every model, on
every tier; the official deprecation note says so explicitly. Our projection (`AA_FIELDS`) is
requesting the right names, the cache stores them, and `aaEvidence` reads them — there is simply
no value to read.

This is **not** a tier limitation and **not** a rename. The free tool still returns a real
Intelligence Index (46 of 200 rows on page 1), and the alias field names (`coding_index`,
`agentic_index`, `coding`, `agentic`) are rejected as "not present in the documented success
response".

The smallest useful fix is to stop spending projection slots on two always-null fields and
request the Intelligence Index that the free tier does publish (plus, optionally, the
Engineering Capability Index for code-shaped tasks). It costs nothing, needs no paid AA plan,
and the registry already knows how to consume the Intelligence Index.

---

## 1. What our code does

| Piece | Location | Behaviour |
|---|---|---|
| Free tool | `src/model-evidence.mjs:30` | `AA_FREE_TOOL = 'aa_language_models_free'` |
| Free REST URL | `src/model-evidence.mjs:31` | `AA_FREE_ENDPOINT`; used only as `endpoint`/`sourceUrl` metadata (`:273`, `:310`) — the fetch itself goes through MCP (`:263`) |
| Projection | `src/model-evidence.mjs:37-44` | `AA_FIELDS` requests `data.evaluations.artificial_analysis_coding_index` (`:40`) and `data.evaluations.artificial_analysis_agentic_index` (`:41`), plus slug/name/price/speed/version/pagination |
| Catalog fetch | `src/model-evidence.mjs:237-281` | `aaCatalog`: cache key `aa:catalog:aa_language_models_free` (`:239`), requires the tool in `tools/list` (`:252`), pages 1..`maxPages` with `fields: AA_FIELDS` (`:263`), writes the result to the cache (`:274`) |
| Evidence projection | `src/model-evidence.mjs:307-351` | `aaEvidence` maps `evaluations.*` into metrics at `:331-337`; coding/agentic are `:332-333`; null metrics are dropped at `:348`; the list of missing metrics becomes a limitation at `:338-339` |
| Cache location | `src/model-evidence.mjs:133-135`, `src/paths.mjs:9` | `$AGENT2MIND_EVIDENCE_CACHE` else `STATE_DIR/evidence-cache.json` (`~/.config/agent2mind/evidence-cache.json`) |
| Registry ingest | `src/capability-registry.mjs:301-330` | `refreshRegistry` calls `aaCatalog` (`:314`) and then `aaEvidence` per configured model (`:328`) |
| Registry consumption | `src/capability-registry.mjs:523-527`, `:541`, `:584-585` | picks coding for `CODE_TYPES`, otherwise agentic (`:523`); falls back to `artificial_analysis_intelligence_index` at half weight (`:454`, `:526`, `:541`); JEV evidence reads all three (`:584-585`) |

So the projection does include coding/agentic; the question is whether the source returns a value.

## 2. The cached catalog on disk

Path: `~/.config/agent2mind/evidence-cache.json` (the default from
`defaultEvidenceCache()`, `src/model-evidence.mjs:133-135`). The relevant row is
`aa:catalog:aa_language_models_free`.

Cache row metadata (no model data printed beyond counts/samples):

- `ok: true`, `at: 2026-11-28T19:20:47.522Z`
- `tier: "free"`, `indexVersion: 5`, `pages: 4`, `helpRead: true`
- `entries: 768` — the catalog is complete, not truncated
- last usage line stored with it: `tier=free; remaining=80/100`

Field census across all 768 entries:

| Level | Field | Entries with the field | Non-null |
|---|---|---|---:|---:|
| entry | `slug` | 768 | 768 |
| entry | `name` | 768 | 768 |
| entry | `evaluations` | 768 | — |
| entry | `pricing` | 768 | — |
| entry | `performance` | 768 | — |
| `evaluations` | `artificial_analysis_coding_index` | 768 | **0** |
| `evaluations` | `artificial_analysis_agentic_index` | 768 | **0** |
| `pricing` | `price_1m_input_tokens` | 768 | 469 |
| `pricing` | `price_1m_output_tokens` | 768 | 469 |
| `performance` | `median_output_tokens_per_second` | 768 | 397 |

The two index fields are present with exactly the names we request; every value is `null`. No
entry has any other `evaluations` key in this projection because we did not request any other
key. Sample: `{"artificial_analysis_coding_index":null,"artificial_analysis_agentic_index":null}`.

## 3. Live AA calls (3 made; final usage 99/100)

An AA key is configured for this account (`aaKeyInfo().found === true`, resolved by
`src/keys.mjs` from the account's Hermes env). The key value was never read into this report,
printed, or written.

### Call 1 — `tools/list`

15 tools. The free tool's description is:

> List language models with their headline Artificial Analysis indexes, input and output token
> prices, and median output speed and time to first token. Works on every plan. Paginated: pass
> `query.page` and use `fields` to keep pages small. Read-only.

The model-level full-detail tools are gated:

- `aa_language_models` — "List language models with every evaluation score … **Needs a Pro plan;
  on a lower plan it returns 403 and still uses quota.**"
- `aa_language_model` — one model with "every evaluation score", same Pro gate.
- `aa_language_models_free` — the tool this repo uses, available on every plan.

There is also a separate "Coding Agents" endpoint (`getCodingAgents`) in the REST reference
(not a tool call I made), but it is a leaderboard for coding-agent products, not a per-model
index.

### Call 2 — free tool with alias field names (rejected, no data returned)

I requested the same page with both the canonical names and alias spellings
(`data.evaluations.coding_index`, `data.evaluations.agentic_index`, `data.evaluations.coding`,
`data.evaluations.agentic`). The server rejected the request:

```
Invalid response fields. data.evaluations.coding_index: Field path is not present in the
documented success response.; data.evaluations.agentic_index: Field path is not present in the
documented success response.; data.evaluations.coding: Field path is not present in the
documented success response. …
```

This rules out a **rename**: the canonical names in `AA_FIELDS` are the documented ones; the
short aliases do not exist. (The error came before a page was served, so it consumed no data
quota.)

### Call 3 — free tool, page 1, official index names only

Fields: `data.slug`, `data.name`,
`data.evaluations.artificial_analysis_intelligence_index`,
`data.evaluations.artificial_analysis_coding_index`,
`data.evaluations.artificial_analysis_agentic_index` (plus tier/pagination/version).

Observed:

- `tier: "free"`, `intelligence_index_version: 5`, `pagination.has_more: true`
- `rows: 200` (page size 200)
- `evaluations` key census: all three keys on all 200 rows
- non-null: **intelligence 46/200**, **coding 0/200**, **agentic 0/200**
- usage line: `tier=free; mcp_calls=99/100 remaining; resets=2026-11-30T06:52:25.000Z`
- sample: `glm-4-5v | {"artificial_analysis_intelligence_index":null,
  "artificial_analysis_coding_index":null,"artificial_analysis_agentic_index":null}`

The free tool is therefore alive and returning real quality data — just not those two indexes.

## 4. What Artificial Analysis says now

Primary sources (fetched 2026-11-29):

- <https://artificialanalysis.ai/data-api/docs> — "Deprecations":
  > `artificial_analysis_coding_index` and `artificial_analysis_agentic_index` are **always
  > null**: Artificial Analysis no longer publishes a Coding Index or an Agentic Index.

  The same page says the six Capability Indexes are versioned separately and each is null only
  for models missing a dependency.
- <https://artificialanalysis.ai/data-api/docs/reference> — free endpoint
  `/api/v2/language/models/free`:
  > Returns the Free-shape language model response: the public subset of fields. Includes
  > headline indices (Intelligence, Coding, Agentic), the six Capability Indexes, median
  > performance, Performance v3 headline means, and input/output pricing.

  Its response example already shows `artificial_analysis_coding_index: null` and
  `artificial_analysis_agentic_index: null` next to a populated
  `artificial_analysis_intelligence_index: 31.7` and six populated capability indexes. The
  endpoint prose is stale on the two retired names; the example and the deprecation note agree
  with the live call.
- The Pro endpoint `/api/v2/language/models` adds "per-benchmark scores", but the deprecation is
  stated for the API as a whole — paying for Pro does not bring the retired indexes back.
- The six replacement Capability Index fields (free tier) are:
  `artificial_analysis_finance_and_accounting_index`,
  `artificial_analysis_strategy_and_ops_index`,
  `artificial_analysis_legal_index`,
  `artificial_analysis_healthcare_and_medical_index`,
  `artificial_analysis_engineering_index`,
  `artificial_analysis_economics_index`.

## 5. Cause, and why it is not the other two candidates

| Candidate | Verdict | Evidence |
|---|---|---|
| Our projection dropped the fields | **No** | `AA_FIELDS` explicitly requests both (`src/model-evidence.mjs:40-41`); the cached entries contain both keys (768/768); `aaEvidence` maps them (`:332-333`). The only reason no metric reaches the registry is `value == null` and the `:348` filter. |
| The AA tier we call | **No** | The free tool returns a populated Intelligence Index on the same page (46/200); the deprecation note is tier-independent ("always null"); Pro adds per-benchmark scores but the two indexes remain retired. Switching tools would not help. |
| Upstream rename | **No** | Alias names are rejected as "not present in the documented success response"; the canonical names are the only documented ones. There is no new coding/agentic field under another name. |
| **Upstream removal** | **Yes** | Official deprecation note; free endpoint example; 768/768 cached nulls; 200/200 live coding and agentic nulls; Intelligence Index still populated on 46/200. |

A documentation wrinkle worth recording: the free-endpoint description still says the response
"includes headline indices (Intelligence, Coding, Agentic)". That sentence predates the
deprecation; the response example, the deprecation section, and the live MCP result all show the
two fields as null. A future reader should trust the deprecation note, not the stale sentence.

A second, independent projection gap surfaced while checking this: `AA_FIELDS`
(`src/model-evidence.mjs:37-44`) does **not** request
`data.evaluations.artificial_analysis_intelligence_index`, and `aaEvidence` (`:331-337`) does
not emit an `artificial_analysis_intelligence_index` metric at all. So even the one headline
quality index the free tier does publish is currently discarded. This is not the cause of the
coding/agentic absence, but it is why the catalog has *no* AA quality signal, and it is the
cheapest thing to fix.

## 6. Recommended smallest fix

### Primary: request and emit the Intelligence Index (no paid tier)

1. `src/model-evidence.mjs:40-41` — replace the two always-null projection entries with:
   ```js
   'data.evaluations.artificial_analysis_intelligence_index',
   ```
   Removing the dead fields keeps the page small; adding one populated field costs fewer bytes
   than the two null fields it replaces.
2. `src/model-evidence.mjs:331-337` — replace the two coding/agentic metric rows (`:332-333`)
   with the matching metric:
   ```js
   { metric: 'artificial_analysis_intelligence_index', value: num(ev.artificial_analysis_intelligence_index), version },
   ```
   `version` is already built from `catalog.indexVersion` at `:330`. Keeping the two dead
   metric rows would also work, but every refresh would then add a "not reported by the source:
   artificial_analysis_coding_index, artificial_analysis_agentic_index" limitation
   (`:338-339`) and tell the router nothing.

No registry change is required: `adviseWorkers` already reads
`artificial_analysis_intelligence_index` as the general fallback
(`src/capability-registry.mjs:526`) and applies `generalFallback: 0.5` (`:454`, `:541`), and
`jevEvidence` exposes it at `:585`. The effect is that AA starts contributing a quality signal
(initially at half weight when no coding/agentic score exists) instead of contributing only
price and speed.

### Optional: a code-shaped signal from the replacement Capability Indexes

If the audit needs a code-specific number rather than the general index, add
`data.evaluations.artificial_analysis_engineering_index` to the same projection and emit
`artificial_analysis_engineering_index` in `aaEvidence`; then change
`src/capability-registry.mjs:523` to prefer the engineering index for `CODE_TYPES` and fall back
to the Intelligence Index. That is two more edits and one more field per row, so the page-size
budget must be re-measured (see below). It is still a free-tier field.

### What not to do

Do **not** switch `AA_FREE_TOOL` to `aa_language_models` or pay for Pro to recover the
coding/agentic indexes. The deprecation applies to all tiers; the Pro call would add
per-benchmark scores (and a 403 plus quota use on this plan) without restoring the two retired
fields.

## 7. Cost and risk

- **Money:** none. The free tier returns the Intelligence Index and, per the docs, the six
  Capability Indexes. No paid plan, no new dependency.
- **Quota:** unchanged. The catalog is 768 entries over 4 pages of 200; a refresh costs 4 MCP
  data calls, cached for 24 h (`EVIDENCE_DEFAULTS.ttlMs`, `src/model-evidence.mjs:20`). The free
  tier is 100 requests per 24 h window (200 signed-in MCP calls); the live call ended at
  `99/100 remaining`.
- **Page size:** the 75,000-character `limit_chars` and 200-row page are the real constraint
  (`src/model-evidence.mjs:24-26`, `:263`, `:297`). Replacing two null fields with one populated
  value is roughly neutral or smaller, but this must be confirmed by a real page fetch; if the
  Engineering Index is added as well, trim another field or reduce the page size. A truncated
  page fails closed as `truncated`, so the failure mode is visible.
- **Coverage:** AA's Intelligence Index is null for models it has not evaluated; the sample was
  46/200 populated on page 1. That is still a real signal where present and the registry already
  treats null as unknown, not zero.

## 8. What I could not check

- The Pro tool's actual payload (`aa_language_models` / `aa_language_model`). It is gated on
  this plan, returns 403 on a lower plan, and still consumes quota; the task capped live calls
  at three. The official deprecation note is tier-independent, but I did not observe a Pro
  response.
- Live values of the six Capability Indexes for the 768-entry catalog. The docs and the free
  endpoint example show them populated; my three live calls did not request them and the cached
  projection does not include them.
- Whether the post-change page stays under 75,000 characters with the full 200 rows.
- Freshness and coverage of the coding scores that modelgrep/OpenRouter still republish. In the
  current registry snapshot (`~/.config/agent2mind/capability-snapshots/`), 4 models carry a
  coding index from modelgrep (gpt-5-6-sol 51.9, muse-spark-1-3 41.1, grok-4-7 51.7, grok-4-6
  46.5) covering 18 of 86 workers; there is no agentic index anywhere. Those are not an AA
  substitute and their age was not checked.
- The separate "Coding Agents" leaderboard endpoint in AA's REST reference. It appears to rank
  coding-agent products rather than language models, so it is not a drop-in model-level index;
  I did not investigate whether it could serve as a routing signal.

## 9. Reproduction

Read-only inspection of the cached row (no key, no network):

```bash
node -e '
const fs=require("fs");
const s=JSON.parse(fs.readFileSync(process.env.HOME+"/.config/agent2mind/evidence-cache.json","utf8"));
const v=s.entries["aa:catalog:aa_language_models_free"].value;
console.log(v.tier, v.pages, v.entries.length);
const c={}; for(const e of v.entries) for(const k of Object.keys(e.evaluations||{})) c[k]=(c[k]||0)+(e.evaluations[k]!=null);
console.log(c);
'
```

Live check (uses one data call; never prints the key):

```bash
node --input-type=module -e '
import { createAaClient, AA_FREE_TOOL, parseAaPage } from "./src/model-evidence.mjs";
import { readAaKey } from "./src/keys.mjs";
const aa=createAaClient({ key: readAaKey() });
const t=await aa.call(AA_FREE_TOOL,{query:{page:1},fields:[
 "tier","intelligence_index_version","pagination","data.slug",
 "data.evaluations.artificial_analysis_intelligence_index",
 "data.evaluations.artificial_analysis_coding_index",
 "data.evaluations.artificial_analysis_agentic_index"],limit_chars:75000});
const {body,usage}=parseAaPage(t);
const rows=body.data||[];
const nn=(k)=>rows.filter(r=>r.evaluations&&r.evaluations[k]!=null).length;
console.log({tier:body.tier,rows:rows.length,intelligence:nn("artificial_analysis_intelligence_index"),
 coding:nn("artificial_analysis_coding_index"),agentic:nn("artificial_analysis_agentic_index"),usage});
'
```

## 10. Scope

Only this report was added. No `src/` or `data/` file was modified; no key was printed, logged,
or written.
