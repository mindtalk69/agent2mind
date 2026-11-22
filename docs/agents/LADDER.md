# Dispatch ladder — agent2mind

_Compiled by agent2mind from 667 routing-log lines across 6 projects, 2026-10-15 → 2026-11-18._

Order is the fallback order: try rung 1, drop to rung 2 when it fails. `score` is the
recency-weighted result quality (45-day half-life), shrunk toward 50 by a
3-dispatch prior — so three clean dispatches are evidence, one is a hint.
Each rung cites its two most recent log lines; edit the logs, not this file.

A dispatch can count toward more than one task type: "UI page + tests" is evidence for
both `ui` and `tests`, because it exercised both.

## Where the evidence points

- core implementation → **codex** (84, 92 dispatches)
- tests & CI → **codex** (88, 27 dispatches)
- docs & writing → **muse** (90, 43 dispatches)
- perf & refactor → **grok** (80, 26 dispatches)
- API & integration → **codex** (75, 11 dispatches)
- long-tail fixes → **dsh** (81, 33 dispatches)
- migration → **muse** (88, 30 dispatches)
- research & spikes → **agy** (84, 15 dispatches)
- review & second opinion → **codebuddy** (91, 15 dispatches)
- concern: UI & frontend: opencode leads with no history while agy has 1

## core implementation — 125 logged

_Policy names qwen for this type, but it is not dispatchable: no switchable model catalog (vendor-locked)._

_Policy names cline for this type, but it is not dispatchable: no switchable model catalog (vendor-locked)._

1. **codex** — score 84 · evidence · 92 dispatches · last 2026-11-14
   model `gpt-6.1-sol`, fallback `gpt-6.2-sol`, `gpt-6.2-astra`
   > 2026-11-14 · ready, held · restore helper, both pinned hashes unchanged & green; whole-S1 gate escalates access 0.21 / tests 0.83 -> owner decision
   > 2026-11-14 · merged into slice/sisa-sim-koreksi (owne · detail returns {nama} masked as before, extra stored keys dropped; draws proven unchanged (both hashes)

2. **muse** — score 76 · evidence · 7 dispatches · last 2026-11-02
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-10-21 · merged · first try, 6 min, 58 tests
   > 2026-11-02 · merged · 3 min; 137-line token override light+dark, icons 16/32/180, 4 tests incl contrast; gate accept 0.75

3. **dsh** — score 62 · evidence · 3 dispatches · last 2026-10-18
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > 2026-10-16 · merged · POC 10, clean, 77 cases
   > 2026-10-18 · merged · POC 16, 8 min, clean, 111 tests

4. **goose** — score 60 · evidence · 7 dispatches · last 2026-11-14
   model `glm-5.3-flash`
   > 2026-11-11 · merged (report) · counts at acc2feb; a second goose run (verify-tes-final) failed in 3 s: agent2mind had put the hyphen provider spelling back (see memory goo
   > 2026-11-14 · merged · main's katalog.test.ts read build-docx.js deleted by T12 (sapu-dev-ops); Hermes first picked pi (JEV 0.34/conf 0.06), lead reassigned exclud

5. **opencode** — score 50 · no history
   model `opencode-go/glm-5.3-flash`
   > no core history — placed by policy

6. **grok** — score 50 · no history
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > no core history — placed by policy

## UI & frontend — 202 logged

1. **opencode** — score 50 · no history
   model `opencode-go/glm-5.3-flash`
   > no ui history — placed by policy

2. **codex** — score 50 · no history
   model `gpt-6.1-sol`, fallback `gpt-6.2-sol`, `gpt-6.2-astra`
   > no ui history — placed by policy

3. **grok** — score 50 · no history
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > no ui history — placed by policy

4. **agy** — score 49 · thin · 1 dispatch · last 2026-11-17
   model `gemini-3.8-flash-high`, fallback `gemini-4-argon-medium`, `gemini-4-argon-high`
   > 2026-11-17 · fixed · 7/7 acceptance; fetch throttle/await and 'same' issues found by lead + dsh; fixed by dsh at the user's choice; gate accept (offline-only)

## tests & CI — 138 logged

1. **codex** — score 88 · evidence · 27 dispatches · last 2026-11-07
   model `gpt-6.1-sol`, fallback `gpt-6.2-sol`, `gpt-6.2-astra`
   > 2026-10-21 · merged · 5 min; read in full and syntax-checked, NOT executed (needs docker, an archive, the offline key); user runs it on a fresh VM
   > 2026-11-07 · merged · task 2.6a tests; flagged 3 kpi-akses failures as source bugs, but they were my wrong spec (analytics gating); fixed by lead, tests now asser

2. **dsh** — score 81 · evidence · 21 dispatches · last 2026-10-21
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > 2026-10-21 · fixed · lead set n_batch/n_ubatch=n_ctx and BOS/EOS margin
   > 2026-10-21 · merged · clean first try

3. **pi** — score 79 · evidence · 33 dispatches · last 2026-11-11
   model `nvidia/nemotron-3-ultra-550b-a55b:free`
   > 2026-11-10 · merged · all four generators refuse without --paksa, target migration byte-identical; --paksa itself deliberately not run
   > 2026-11-11 · dropped · timed out after 45 min with no report (free model too slow for the full suites); lead ran the final checks directly: typecheck 0 errors, lin

4. **goose** — score 62 · thin · 1 dispatch · last 2026-11-14
   model `glm-5.3-flash`
   > 2026-11-14 · merged · main's katalog.test.ts read build-docx.js deleted by T12 (sapu-dev-ops); Hermes first picked pi (JEV 0.34/conf 0.06), lead reassigned exclud

5. **opencode** — score 56 · evidence · 8 dispatches · last 2026-10-18
   model `opencode-go/glm-5.3-flash`
   > 2026-10-18 · merged · POC 16, 1 min
   > 2026-10-18 · merged · POC 16, 2.5 min

## docs & writing — 54 logged

1. **muse** — score 90 · evidence · 43 dispatches · last 2026-11-14
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-11-14 · dispatched · Hermes pick; JEV escalate 0.40, owner override; lead reviews 050 line by line
   > 2026-11-14 · merged into slice/sisa-sim-koreksi · 050 reviewed line by line (2 UPDATEs, years untouched); retensi/migrations 34 green; also fixed retensi-penyapu.spec (missed in my Files lin

2. **dsh** — score 69 · evidence · 3 dispatches · last 2026-10-21
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > 2026-10-19 · merged · first try, 36 s
   > 2026-10-21 · merged · first complex doc task on dsh; 430 lines; 4 'missing' paths are runtime/gitignored; flagged 6 open questions

3. **kimi** — score 61 · thin · 1 dispatch · last 2026-11-10
   model `kimi-code/k3.1-pro`
   > 2026-11-10 · merged (report) · R7 numeric conformance against docs/kpi/definisi-kpi-bnn.md: 29/29 hand-computed differential cases pass, "Conforms" (report:58); flags thre

4. **agy** — score 54 · thin · 1 dispatch · last 2026-10-18
   model `gemini-3.8-flash-high`, fallback `gemini-4-argon-medium`, `gemini-4-argon-high`
   > 2026-10-18 · done (no edits) · POC 15, 300 labels checked, 7 real problems, precise file:line fixes

## perf & refactor — 26 logged

1. **grok** — score 80 · evidence · 26 dispatches · last 2026-11-14
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > 2026-11-14 · dispatched · Hermes pick; JEV escalate 0.41, owner override
   > 2026-11-14 · merged into main · TABEL_TETAP + before/after test; demo-hapus + retensi-fakta 9 green; gate accept tests 0.89; not deployed

2. **dsh** — score 50 · no history
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > no perf history — placed by policy

3. **goose** — score 50 · no history
   model `glm-5.3-flash`
   > no perf history — placed by policy

4. **codex** — score 50 · no history
   model `gpt-6.1-sol`, fallback `gpt-6.2-sol`, `gpt-6.2-astra`
   > no perf history — placed by policy

## API & integration — 44 logged

1. **codex** — score 75 · evidence · 11 dispatches · last 2026-10-29
   model `gpt-6.1-sol`, fallback `gpt-6.2-sol`, `gpt-6.2-astra`
   > 2026-10-29 · merged · #71 Nomor Laporan search (exact/prefix, scoped, 300 ms debounce); 30 API + 12 dashboard tests; gate access 0.79/tests 0.90; ~6 min on gpt-6.
   > 2026-10-29 · merged · LibreChat v0.8.7 test stack, RAG lite v0.9.0 on EmbeddingGemma 2, fail-closed uploads; lead moved it off ruang-koreksi_app (could reach api/

2. **dsh** — score 74 · evidence · 11 dispatches · last 2026-11-14
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > 2026-11-14 · dispatched · owner: "ask Hermes to pick and dispatch"; Hermes proposed dsh, JEV 0.38 escalate overridden (asm-hapus-keberatan-api-5e3d024da19ee848)
   > 2026-11-14 · merged (owner override of gate escalatio · 24 min; api 1856 tests, 4 Kepuasan tests kept (keberatan.spec -> kepuasan.spec), new closed-is-final + table-gone tests, demo draw hashes un

3. **goose** — score 50 · no history
   model `glm-5.3-flash`
   > no api history — placed by policy

4. **agy** — score 50 · no history
   model `gemini-3.8-flash-high`, fallback `gemini-4-argon-medium`, `gemini-4-argon-high`
   > no api history — placed by policy

5. **opencode** — score 46 · evidence · 8 dispatches · last 2026-11-08
   model `opencode-go/glm-5.3-flash`
   > 2026-11-08 · probe passed · model opencode/glm-5.3-flash-free wrote a file with the right HEAD hash in 13 s; fleet.json row updated (the old openrouter nemotron string 
   > 2026-11-08 · merged · first real task on opencode/mimo-v2.6-flash-free: Polda A/B -> BNNP A/B correct; branch also carried DONE and .vitest output.json, dropped b

## long-tail fixes — 45 logged

1. **dsh** — score 81 · evidence · 33 dispatches · last 2026-11-17
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > 2026-11-14 · sent back (fix to codex) · rank list replaced correctly, 2 new tests; but dropped 'anggota' from all 4 patterns (weakens refusal); committed just before the 30m timeou
   > 2026-11-17 · merged · 9/9 acceptance, 664/664 suite; stray package-lock.json removed by lead; gate accept (offline-only)

2. **kimi** — score 62 · thin · 1 dispatch · last 2026-11-14
   model `kimi-code/k3.1-pro`
   > 2026-11-14 · merged · Hermes pick; JEV escalate 0.43/conf 0.22, owner override ("continue with agents help"); 1-line diff, pesan + darurat-eskalasi green, gate ac

3. **pi** — score 59 · thin · 1 dispatch · last 2026-10-19
   model `nvidia/nemotron-3-ultra-550b-a55b:free`
   > 2026-10-19 · merged · first try after key top-up, 3 min

4. **opencode** — score 53 · thin · 2 dispatches · last 2026-10-18
   model `opencode-go/glm-5.3-flash`
   > 2026-10-16 · sent up · POC 07, timed out again at 45 min: fixed compile and page, no tests. Second failure → codex. opencode: 3 timeouts in POC 06-07; avoid for an
   > 2026-10-18 · merged, fixed once · POC 16, swallowed reload error found by agy, fixed in 40 s

5. **goose** — score 50 · no history
   model `glm-5.3-flash`
   > no tail history — placed by policy

6. **grok** — score 50 · no history
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > no tail history — placed by policy

## migration — 33 logged

1. **muse** — score 88 · evidence · 30 dispatches · last 2026-11-14
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-11-14 · dispatched · Hermes pick; JEV escalate 0.40, owner override; lead reviews 050 line by line
   > 2026-11-14 · merged into slice/sisa-sim-koreksi · 050 reviewed line by line (2 UPDATEs, years untouched); retensi/migrations 34 green; also fixed retensi-penyapu.spec (missed in my Files lin

2. **codex** — score 56 · thin · 2 dispatches · last 2026-10-15
   model `gpt-6.1-sol`, fallback `gpt-6.2-sol`, `gpt-6.2-astra`
   > 2026-10-15 · merged · POC 05, clean; changed Evolution logging/cache settings beyond what was asked
   > 2026-10-15 · fixed · SSO phase 2; lead made OIDC discovery lazy. Now a never-delegate category (auth, migrations)

3. **dsh** — score 50 · no history
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > no migration history — placed by policy

4. **opencode** — score 50 · no history
   model `opencode-go/glm-5.3-flash`
   > no migration history — placed by policy

## research & spikes — 22 logged

1. **agy** — score 84 · evidence · 15 dispatches · last 2026-11-01
   model `gemini-3.8-flash-high`, fallback `gemini-4-argon-medium`, `gemini-4-argon-high`
   > 2026-10-30 · merged · tuning: arena+mempattern off (-940 MB) and direct ort session (-217 MB) kept; multi-stage prune -> image 410 MB / 101 MB compressed vs CPU 1
   > 2026-11-01 · merged · 13 min; licence text quoted verbatim for both, stack/auth/RAG/footprint/language tables; lead added review notes (3 weak claims marked [I]);

2. **muse** — score 50 · no history
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > no research history — placed by policy

3. **pi** — score 50 · no history
   model `nvidia/nemotron-3-ultra-550b-a55b:free`
   > no research history — placed by policy

4. **kimi** — score 50 · no history
   model `kimi-code/k3.1-pro`
   > no research history — placed by policy

5. **opencode** — score 43 · evidence · 3 dispatches · last 2026-10-21
   model `opencode-go/glm-5.3-flash`
   > 2026-10-21 · done (spike, unmerged) · resend with free minimax model worked; 142 glue lines, 88 new lock entries
   > 2026-10-21 · done (spike, unmerged) · 9 min; lead reran: 7 tests pass, tsc clean; 215 glue lines, 0 deps

## review & second opinion — 40 logged

1. **codebuddy** — score 91 · evidence · 15 dispatches · last 2026-11-12
   model `hy3`
   > 2026-11-11 · merged (report) · which screens and accounts show R1-R7: R1, R5, R7 real, R2-R4 fall back to 12 months at the BNNK
   > 2026-11-12 · merged (report) · both simulator majors closed, 4 mutations fail as they should; one minor: webhook answers 200 for the simulator range before the secret chec

2. **kimi** — score 82 · evidence · 9 dispatches · last 2026-11-14
   model `kimi-code/k3.1-pro`
   > 2026-11-14 · merged (report copied to main; branch si · 5 min: verdict NO access issue at 574fd728; fix complete across all 3 stored-rule callers; unmatched Laporan fall to Penyaluran Manual; test
   > 2026-11-14 · merged · Hermes pick; JEV escalate 0.43/conf 0.22, owner override ("continue with agents help"); 1-line diff, pesan + darurat-eskalasi green, gate ac

3. **dsh** — score 67 · thin · 2 dispatches · last 2026-11-17
   model `deepseek-v4-pro`, fallback `deepseek-flash`
   > 2026-10-18 · merged · POC 15, 45 s, exact
   > 2026-11-17 · merged · deepseek-flash (V4.1 Flash); 2 medium + 5 low findings, all line-cited

4. **grok** — score 50 · no history
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > no review history — placed by policy

5. **muse** — score 50 · no history
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > no review history — placed by policy

## Not on the ladder

- **cline** — no switchable model catalog (vendor-locked)
- **qwen** — no switchable model catalog (vendor-locked) (2 logged dispatches)

## Outside the policy vocabulary

These task types have history but no `routing-policy.json` rule, so no ladder can order them:

- `push` × 7 — lead
- `deploy` × 5 — lead
- `—` × 4 — lead
- `Google tools` × 3 — agy
- `coordination` × 2 — lead
- `foundation` × 2 — lead
- `orchestrator exception (secrets; owner asked)` × 2 — lead
- `access (never delegated)` × 1 — lead
- `access/identity (never delegated)` × 1 — lead
- `agent.py citations -> grounding` × 1 — dsh
- `assets` × 1 — lead
- `auth/access` × 1 — lead
- `broker` × 1 — hermes
- `capability probe` × 1 — muse
- `config` × 1 — lead
- `crypto` × 1 — lead
- `data seed` × 1 — codex
- `deploy/infra` × 1 — claude
- `email alerting` × 1 — codex
- `env` × 1 — lead
- `evidence_render` × 1 — opencode
- `follow-up` × 1 — lead
- `guard rules + number post-check (pure TS)` × 1 — codex
- `identity (never delegated)` × 1 — lead
- `katalog rows + docx regen` × 1 — dsh
- `key destruction covers voice stories` × 1 — dsh
- `liteparse_parser + LibreOffice conversion` × 1 — dsh
- `load driver` × 1 — codex
- `nightly age-encrypted backup job` × 1 — muse
- `ops` × 1 — lead
- `ops (LibreChat start)` × 1 — dsh
- `orchestrator exception (deploy config; owner asked)` × 1 — lead
- `orchestrator exception (deploy config; owner chose "switch t` × 1 — lead
- `orchestrator exception (live demo data; owner asked)` × 1 — lead
- `orchestrator exception (live demo data; owner: "reseed now")` × 1 — lead
- `orchestrator exception (orchestration policy)` × 1 — lead
- `orchestrator exception (recovery of own error)` × 1 — lead
- `orchestrator exception (secrets)` × 1 — lead
- `orchestrator exception (secrets/infra; owner asked)` × 1 — lead
- `orchestrator exception (web access)` × 1 — lead
- `phase0 V1 retry (patched llama.cpp build)` × 1 — codex
- `phase0 V1/V2` × 1 — codex
- `phase0 V2 tuned` × 1 — codex
- `phase0 V3/V4 scratch checks` × 1 — claude
- `process` × 1 — lead
- `public-data compilation + generator` × 1 — claude
- `re-verify branch` × 1 — pi
- `security config` × 1 — codex
- `small responsive fixes` × 1 — pi
- `translation` × 1 — agy
- `translation (Library terms)` × 1 — dsh
- `translation (sidebar heading)` × 1 — dsh
- `translation (v0.8.8)` × 1 — agy
- `upload_processing rewire (Docling->LiteParse)` × 1 — dsh

## Notes

- some rungs use fleet-wide history because this project has fewer than 2 dispatches for that task type
- 72 dispatches use task types the policy has no rule for
- rung order is a recommendation; the dispatcher still owns the dispatch, and coordinators are never rungs

_Regenerate: `node src/cli.mjs ladder agent2mind --write`. Do not hand-edit — this page is derived._
