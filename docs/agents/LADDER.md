# Dispatch ladder — agent2mind

_Compiled by agent2mind from 1596 routing-log lines across 9 projects, 2026-10-15 → 2026-12-16._

Order is the fallback order: try rung 1, drop to rung 2 when it fails. `score` is the
recency-weighted result quality (45-day half-life), shrunk toward 50 by a
3-dispatch prior — so three clean dispatches are evidence, one is a hint.
Each rung cites its two most recent log lines; edit the logs, not this file.

A dispatch can count toward more than one task type: "UI page + tests" is evidence for
both `ui` and `tests`, because it exercised both.

## Where the evidence points

- core implementation → **codex** (87, 177 dispatches)
- UI & frontend → **codex** (77, 7 dispatches)
- tests & CI → **omp** (74, 6 dispatches)
- docs & writing → **muse** (84, 11 dispatches)
- perf & refactor → **codex** (55, 5 dispatches)
- API & integration → **opencode** (78, 5 dispatches)
- long-tail fixes → **dsh** (70, 5 dispatches)
- migration → **muse** (86, 30 dispatches)
- research & spikes → **muse** (77, 4 dispatches)
- review & second opinion → **agy** (83, 19 dispatches)

## core implementation — 580 logged

1. **codex** — score 87 · strong · 177 dispatches · last 2026-12-15
   model `gpt-6.1-sol`, fallback `gpt-6.3-astra`, `gpt-6.2-astra`
   > 2026-12-15 · verified · jev-provider-registry: scope ok, 75 targeted pass, 9 new tests fail on main (58 pass), full suite 2784/2784; review brief committed, review 
   > 2026-12-15 · merged · jev-provider-registry (b0bc29e): decision profile options.provider/model, JEV via registry provider (kinds jev,sumopod) with vault key, Sett

2. **dsh** — score 80 · evidence · 6 dispatches · last 2026-12-05
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > 2026-11-28 · merged · PRD T10a+ (JEV escalate overridden by operator); 4m; codebuddy + muse accept (notes: equal-time boundary untested but block; null run time s
   > 2026-12-05 · merged · RC5 (RC4 gate N1): absence regex accepts ; as a sentence end. Operator chose dsh for speed; JEV unsure 0.75/0.66 best -> authorized. Done in

3. **muse** — score 75 · strong · 11 dispatches · last 2026-12-11
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-12-11 · merged · ql-gate-cargo-size-async: dirSizeBytes async and stops at the cap (review N2 of ql-gate-cargo-cache); pruned warning only after a successful
   > 2026-12-11 · merged · stall fix 6: one-pass Set dedupe, output identical (equivalence test vs embedded old algorithm); 3,000 mirrored rows 6.9 s -> 21-53 ms with 

4. **omp** — score 75 · evidence · 4 dispatches · last 2026-12-12
   model `openrouter/tencent/hy4-flash`
   > 2026-12-11 · merged · ql-perf-live-snapshot (stall fix 2): omp continued muse's commit; gate failed on load-sensitive notices.test (green alone 3/3, full suite 26
   > 2026-12-12 · merged (local main) · probe argv for pi/copilot + flagModel; codex timed out (network), qwen failed (credits), reassigned; omp 2 min; 57+2694 tests; gate accept 0

5. **grok** — score 74 · evidence · 4 dispatches · last 2026-12-02
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > 2026-12-02 · merged · RC1 review report check accepts "No findings." + prose (false hold on TI1 review); 4 rounds: r1 codebuddy accept / kimi reject (B1 later lin
   > 2026-12-02 · merged · RG2 a gate review held before dispatch keeps its parent verifying (ends the cancel-and-resubmit routine); first attempt exited mid-run (WIP 

6. **qwen** — score 69 · strong · 15 dispatches · last 2026-12-10
   model `qwen3.8-flash`, fallback `Qwen4-Max`, `qmodel_latest`
   > 2026-12-10 · reassigned · ql-perf-coord-index: goose stopped at 78 min (60-min rule; cancel did not stop the worker, SIGTERM; dispatcher saved wip bfabdf6) -> qwen fr
   > 2026-12-10 · failed · ql-perf-coord-index-qwen + ql-perf-assess-readonly-fix2: qwen exit 1 in seconds, 0 commits: 'exclusive pack for this model is running low; c

## UI & frontend — 323 logged

1. **codex** — score 77 · evidence · 7 dispatches · last 2026-12-15
   model `gpt-6.1-sol`, fallback `gpt-6.3-astra`, `gpt-6.2-astra`
   > 2026-11-21 · merged · P4d separate Assign-to-agents modal (#provider-bind-modal) opened after registration + compact icon buttons (.provider-tool-btn) on Provider
   > 2026-12-15 · merged · jev-provider-registry (b0bc29e): decision profile options.provider/model, JEV via registry provider (kinds jev,sumopod) with vault key, Sett

2. **muse** — score 72 · strong · 40 dispatches · last 2026-12-14
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-12-10 · merged · R5 8b cleanup; regate passed; opencode accept; out-of-scope 1-line stub in test/architecture-view.test.mjs accepted; note cosmos-horizon fai
   > 2026-12-14 · auto-retried · timeout: timed out with 1 commit(s); continue from the worker's branch (hermes, pre-authorized by operator)

3. **agy** — score 62 · strong · 8 dispatches · last 2026-12-15
   model `gemini-3.8-flash-high`, fallback `gemini-4-neon-high`, `gemini-4-neon-xhigh`
   > 2026-12-15 · dispatched · operator: dispatch T20c to agy now (muse not ready for 1h31m). First submit: Hermes auto-dispatched muse (JEV unsure 0.58 does not hold mode
   > 2026-12-15 · verified, awaiting review · agy finished in 7 min (01:32-01:39), 1 commit. Mine: diff only the 4 allowed files; after rebase on main node --check ok, targeted 57/57, ba

4. **opencode** — score 50 · no history
   model `glm-5.3-flash`, fallback `anthropic/caveman-auto`, `anthropic/claude-fable-5`
   > no ui history — placed by policy

5. **grok** — score 50 · no history
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > no ui history — placed by policy

## tests & CI — 192 logged

1. **omp** — score 74 · evidence · 6 dispatches · last 2026-12-13
   model `openrouter/tencent/hy4-flash`
   > 2026-12-13 · merged · t27b follow-up: 2 lines, all createAssessor calls pinned, npm test 2728/2728; omp 2 min
   > 2026-12-13 · merged · t27c: provider key env vars blanked in the provider setup test; bash -lc node --test 55/55, bash -lc npm test 2734/2734. Unblocks the qualit

2. **codex** — score 68 · strong · 9 dispatches · last 2026-12-15
   model `gpt-6.1-sol`, fallback `gpt-6.3-astra`, `gpt-6.2-astra`
   > 2026-12-15 · submitted · first real CI run 49580710007 (billing cleared after repo went public): 2772/2775 pass, 2 skipped, 1 fail = muse XDG test reads process.env.
   > 2026-12-15 · merged · ci-fix-xdg-test (078e170): 3 assertions/tests made hermetic with xdgConfigHome:''; passes with XDG unset / /home/runner/.config / /nonexiste

3. **goose** — score 60 · thin · 2 dispatches · last 2026-12-14
   model `gpt-5.6-terra`
   > 2026-12-13 · merged · t27b-pin-roles-tests-r2 (rebased on main, npm test 2728/2728, diff tests-only). Verify grep still flagged test/worker-isolation.test.mjs (po
   > 2026-12-14 · rejected by independent review (tests on · pi round 2: source ACCEPTED (B1 closed on every public route, only production true literal is submitGateReview). S1 blocking = missing real-

4. **pi** — score 50 · thin · 1 dispatch · last 2026-12-06
   model `azure/gpt-6.1-sol`, fallback `azure/gpt-6-luna`, `azure/gpt-6-astra`
   > 2026-12-06 · dispatched · operator: use pi/omp; JEV unsure p=0.43 best; 8 test files

5. **dsh** — score 50 · no history
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > no tests history — placed by policy

6. **aider** — score 50 · no history
   model `azure/gpt-5.5`
   > no tests history — placed by policy

## docs & writing — 73 logged

1. **muse** — score 84 · strong · 11 dispatches · last 2026-12-13
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-12-10 · merged · R6 wording fixes; regate passed; opencode accept
   > 2026-12-13 · merged · prd-sync (3789c20) reviewer accept; orchestrator added D2 decision + T7 unblocked + T6b UI merged

2. **agy** — score 61 · thin · 1 dispatch · last 2026-12-06
   model `gemini-3.8-flash-high`, fallback `gemini-4-neon-high`, `gemini-4-neon-xhigh`
   > 2026-12-06 · merged · PPO follow-up G: T8 notes, effort claude-only, run-2 hold corrected; opencode accept

3. **dsh** — score 50 · no history
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > no docs history — placed by policy

4. **kimi** — score 50 · no history
   model `kimi-code/k3.1-pro`
   > no docs history — placed by policy

## perf & refactor — 37 logged

1. **codex** — score 55 · evidence · 5 dispatches · last 2026-11-29
   model `gpt-6.1-sol`, fallback `gpt-6.3-astra`, `gpt-6.2-astra`
   > 2026-11-29 · sent back · T3 r2: dsh+codebuddy accept; should-fix: own-write count misses submit/claim paths and copies the write format -> store-level write counter 
   > 2026-11-29 · merged · T3 event-driven supervisor (3 rounds; dsh+codebuddy accept r3): store + .agent-status watchers, 250 ms debounce, store-level own-write count

2. **goose** — score 53 · evidence · 3 dispatches · last 2026-12-13
   model `gpt-5.6-terra`
   > 2026-12-13 · sent back · first attempt blocked: port 7319 held by its own leftover server (PID 2109470 in a2m-worker scope, not stopped: rule 15), only scratch files
   > 2026-12-13 · merged · R2 measurement r2 (ports 7331/7332): orchestrator recomputed CPU%/wall/ticks/mean/empty from the raw files, all match (p95 before 2105.4 vs 

3. **grok** — score 50 · no history
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > no perf history — placed by policy

4. **dsh** — score 50 · no history
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > no perf history — placed by policy

## API & integration — 59 logged

1. **opencode** — score 78 · evidence · 5 dispatches · last 2026-12-10
   model `glm-5.3-flash`, fallback `anthropic/caveman-auto`, `anthropic/claude-fable-5`
   > 2026-12-06 · merged · PPO follow-up C: profile name default reserved; codebuddy accept
   > 2026-12-10 · merged · R5 step 2 decision/reviewer profile endpoints with default seeding; codebuddy accept, no findings; suite 2510 pass. Follow-up (orchestrator,

2. **goose** — score 62 · thin · 1 dispatch · last 2026-12-10
   model `gpt-5.6-terra`
   > 2026-12-10 · merged · seed default whenever missing; opencode accept (note: stale seed comment)

3. **codex** — score 61 · thin · 1 dispatch · last 2026-12-06
   model `gpt-6.1-sol`, fallback `gpt-6.3-astra`, `gpt-6.2-astra`
   > 2026-12-06 · merged (fixed) · PPO T3 roles API; JEV held opencode, operator reassigned to codex; codebuddy + opencode accept; orchestrator blocking finding (owner clear d

4. **dsh** — score 50 · no history
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > no api history — placed by policy

5. **agy** — score 50 · no history
   model `gemini-3.8-flash-high`, fallback `gemini-4-neon-high`, `gemini-4-neon-xhigh`
   > no api history — placed by policy

## long-tail fixes — 57 logged

1. **dsh** — score 70 · evidence · 5 dispatches · last 2026-12-15
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > 2026-11-30 · merged · P2 into integration; 1555/1555, gate-push accept 0.91; new test fails on base
   > 2026-12-15 · merged · CI workflow: push+PR to main, contents:read, concurrency cancel, 15 min timeout, one ubuntu-latest job, node 22, node --test; YAML validated

2. **opencode** — score 68 · thin · 2 dispatches · last 2026-12-05
   model `glm-5.3-flash`, fallback `anthropic/caveman-auto`, `anthropic/claude-fable-5`
   > 2026-12-05 · merged · AR3 a2a-aware verify/lane checks; muse accept (N1 research step null bin, latent); advisory adk-pilot accept with own notes (empty a2a name;
   > 2026-12-05 · merged · AR6-notes; JEV unsure p=0.68 proceeded (moderate policy); agy accept (muse JEV-held 5th time; reassign landed on agy because pi was last in 

3. **goose** — score 58 · thin · 1 dispatch · last 2026-12-09
   model `gpt-5.6-terra`
   > 2026-12-09 · merged · aider-discovery: aider (0.86.2) is a discoverable headless agent via the A2M_RUN_AIDER template (--yes-always --no-auto-commits --no-pretty 

4. **pi** — score 50 · no history
   model `azure/gpt-6.1-sol`, fallback `azure/gpt-6-luna`, `azure/gpt-6-astra`
   > no tail history — placed by policy

5. **grok** — score 50 · no history
   model `grok-4.7`, fallback `grok-4.7-build-fast`, `grok-4.6`
   > no tail history — placed by policy

6. **kimi** — score 50 · no history
   model `kimi-code/k3.1-pro`
   > no tail history — placed by policy

## migration — 33 logged

1. **muse** — score 86 · evidence · 30 dispatches · last 2026-11-14
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-11-14 · dispatched · Hermes pick; JEV escalate 0.40, owner override; lead reviews 050 line by line
   > 2026-11-14 · merged into slice/sisa-sim-koreksi · 050 reviewed line by line (2 UPDATEs, years untouched); retensi/migrations 34 green; also fixed retensi-penyapu.spec (missed in my Files lin

2. **codex** — score 55 · thin · 2 dispatches · last 2026-10-15
   model `gpt-6.1-sol`, fallback `gpt-6.3-astra`, `gpt-6.2-astra`
   > 2026-10-15 · merged · POC 05, clean; changed Evolution logging/cache settings beyond what was asked
   > 2026-10-15 · fixed · SSO phase 2; lead made OIDC discovery lazy. Now a never-delegate category (auth, migrations)

3. **dsh** — score 50 · no history
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > no migration history — placed by policy

4. **opencode** — score 50 · no history
   model `glm-5.3-flash`, fallback `anthropic/caveman-auto`, `anthropic/claude-fable-5`
   > no migration history — placed by policy

## research & spikes — 47 logged

1. **muse** — score 77 · evidence · 4 dispatches · last 2026-12-07
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-12-06 · merged · PPO T0: agy loads AGENTS.md + GEMINI.md + .agents/rules (precedence unknown); per-run --model; no project config -> T4 launch flag, T6 write
   > 2026-12-07 · merged · Q7 A2A dispatch research; opencode accept, should-fix citations

2. **omp** — score 64 · evidence · 3 dispatches · last 2026-12-12
   model `openrouter/tencent/hy4-flash`
   > 2026-12-11 · merged · ql-perf-live-feed-profile-cont: analyzed opencode's captured artifacts. Top cost readAssignmentRecords O(n^2) dedupe 2.4 s per buildState (~
   > 2026-12-12 · failed · INCIDENT: omp ran pkill -INT -f 'node src/server.mjs' to stop its scratch server; it matched live 7317 (pid 3428655) and killed it plus itse

3. **agy** — score 60 · thin · 2 dispatches · last 2026-12-13
   model `gemini-3.8-flash-high`, fallback `gemini-4-neon-high`, `gemini-4-neon-xhigh`
   > 2026-12-06 · submitted · gpuicn research (shadercn rejected: React/WebGPU, not GPUI); JEV routine hold authorized per advisory decision
   > 2026-12-13 · merged · D2 report; reviewer accept; operator approved Option 1

4. **dsh** — score 56 · evidence · 4 dispatches · last 2026-12-07
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > 2026-12-07 · retried · R0-h timed out (pip install laya stalled, 0 commits); R0-i resubmitted with CPU torch, persistent cache, incremental commits, 120m (orchestr
   > 2026-12-07 · merged · R0: Laya local as per-project fallback over HTTP, not default (CPU 1.7 s/question here); stray ROUTING-LOG edit dropped

5. **pi** — score 50 · thin · 1 dispatch · last 2026-12-06
   model `azure/gpt-6.1-sol`, fallback `azure/gpt-6-luna`, `azure/gpt-6-astra`
   > 2026-12-06 · dispatched · role-profiles R0 Laya local/MCP vs JEV

6. **kimi** — score 50 · no history
   model `kimi-code/k3.1-pro`
   > no research history — placed by policy

## review & second opinion — 193 logged

1. **agy** — score 83 · strong · 19 dispatches · last 2026-12-16
   model `gemini-3.8-flash-high`, fallback `gemini-4-neon-high`, `gemini-4-neon-xhigh`
   > 2026-12-05 · merged · SR1 security review of Orchestrator-written pilot bearer auth (§5); dsh failed first (stale DEEPSEEK_BASE_URL 404 -> DSH1c); agy accept N1-N
   > 2026-12-16 · authorized · dsh out of balance; operator approved agy for the T20c queue-fix review despite the JEV outage; agy/gemini-4-hydrogen-high authorized (agy d

2. **codebuddy** — score 78 · strong · 16 dispatches · last 2026-11-30
   model `kimi-k3.1-pro`, fallback `default-model`, `fast-model`
   > 2026-11-30 · merged · N2 accept; note (Test checks primary only, Apply checks fallbacks) -> F8
   > 2026-11-30 · merged · P3 accept; B1 (bare 20097 false match) fixed by lead d4c434f, regression test fails on old regex; B2 billing (pre-existing) -> F9

3. **dsh** — score 62 · strong · 8 dispatches · last 2026-12-16
   model `deepseek-flash`, fallback `deepseek-v4-pro`
   > 2026-12-15 · authorized · operator chose dsh for the JEV-provider review and approved proceeding despite the JEV outage; dsh/deepseek-flash authorized; CI task on dsh
   > 2026-12-16 · authorized · operator approved dsh for the T20c queue-fix review despite the JEV outage; dsh/deepseek-flash authorized (read-only review)

4. **muse** — score 59 · thin · 1 dispatch · last 2026-11-21
   model `muse-spark-1.3`, fallback `muse-wonder-1.0`, `muse-spark-1.2`
   > 2026-11-21 · merged · P1 independent review (muse-spark-1.3); accept, 0 blocking, 8 nonblocking (N2-N4 addressed in P2)

5. **kilocode** — score 50 · thin · 2 dispatches · last 2026-12-15
   model `azfoundry/gpt-6-astra`
   > 2026-12-08 · added · operator: kilocode review lane on azure/gpt-6-astra; re-verified
   > 2026-12-15 · rejected · blocking B1 (stale override form after provider/model change mid-request) and B2 (no in-flight guard on override submit); S1 model input eve

6. **codex** — score 49 · thin · 2 dispatches · last 2026-12-15
   model `gpt-6.1-sol`, fallback `gpt-6.3-astra`, `gpt-6.2-astra`
   > 2026-12-15 · rejected x2 · T20c fix: B3 older Apply can overwrite newer (real gate repro), S2 stuck spinner; RT1: six blocking (Date.now, branch<->worktree id, Orca ba
   > 2026-12-15 · rejected · T20c fix2 2nd reject: B3 transport timeout frees the client guard while the server can still write A over B (reproduced on real route+writer

## Not on the ladder

- **freebuff** — no switchable model catalog (vendor-locked)
- **cursor** — no switchable model catalog (vendor-locked)

## Outside the policy vocabulary

These task types have history but no `routing-policy.json` rule, so no ladder can order them:

- `ops` × 36 — -, claude, lead, muse/pi/agy, operator, orchestrator
- `-` × 14 — -, claude, codex,muse
- `lead` × 11 — claude
- `—` × 9 — lead, ops
- `gate` × 8 — -, claude
- `push` × 8 — claude, lead
- `deploy` × 5 — lead
- `config` × 3 — claude, lead
- `Google tools` × 3 — agy
- `orchestrator` × 3 — claude, —
- `coordination` × 2 — lead
- `decision` × 2 — operator
- `env` × 2 — lead, ops
- `foundation` × 2 — lead
- `orchestrator exception (secrets; owner asked)` × 2 — lead
- `plan` × 2 — -, —
- `process` × 2 — claude, lead
- `access (never delegated)` × 1 — lead
- `access/identity (never delegated)` × 1 — lead
- `agent.py citations -> grounding` × 1 — dsh
- `assets` × 1 — lead
- `auth/access` × 1 — lead
- `broker` × 1 — hermes
- `capability probe` × 1 — muse
- `crypto` × 1 — lead
- `data seed` × 1 — codex
- `deploy/infra` × 1 — claude
- `email alerting` × 1 — codex
- `evidence_render` × 1 — opencode
- `follow-up` × 1 — lead
- `guard rules + number post-check (pure TS)` × 1 — codex
- `identity (never delegated)` × 1 — lead
- `katalog rows + docx regen` × 1 — dsh
- `key destruction covers voice stories` × 1 — dsh
- `liteparse_parser + LibreOffice conversion` × 1 — dsh
- `load driver` × 1 — codex
- `nightly age-encrypted backup job` × 1 — muse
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
- 157 dispatches use task types the policy has no rule for
- rung order is a recommendation; the dispatcher still owns the dispatch, and coordinators are never rungs

_Regenerate: `node src/cli.mjs ladder agent2mind --write`. Do not hand-edit — this page is derived._
