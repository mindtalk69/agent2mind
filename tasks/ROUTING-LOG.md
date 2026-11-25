# Routing log

Dispatch rows (one per finished dispatch):
`date | agent | lane | files | result (merged / fixed / dropped) | note`

Wiki log entries (LLM Wiki pattern; ignored by parseRoutingLog):
`## [YYYY-MM-DD] <ingest|query|lint> | <title>`

2026-11-25 | qwen | core | src/provider-kinds.mjs,src/provider-discovery.mjs,src/provider-vault.mjs,src/provider-registry.mjs,test/providers-five.test.mjs,test/architecture-view.test.mjs,README.md,GUIDE.md,docs/HANDOFF.md | merged | provider-catalog-five PC1: Qwen/Z.ai/Kimi/DeepSeek/Tencent-Hunyuan kinds + tests; focused 49/49; merged c679eff; registry endpoint-rule flagged by worker, accepted by lead; muse review waived by user
2026-11-25 | claude | core fix | src/delegation.mjs | merged | classifier pre-existing failure fixed (0813d69); fix authored earlier in coordinator checkout, committed as separate scope
2026-11-25 | claude | core (roster) | src/headless.mjs,src/discovery.mjs | merged | copilot CLI registered as discoverable agent (f65dd0e); headless smoke READY; dispatcher branch pending sudo; review pending

## [2026-11-04] ingest | LLM Wiki pattern + consistency remediation

Adopted the LLM-wiki key map (`schema` / `index` / `log` / `glossary`), added `docs/LLM-WIKI.md`,
and recorded the current working-tree state in `docs/HANDOFF.md`. No agent dispatch has run against
this repository yet; the ladder stays absent until one does.

2026-11-14 | claude | ui | public/agent-character.js,public/character-art.js,public/app.js,public/style.css,public/index.html,public/exec-model.js,public/live-store.js,src/live-state.mjs,src/runs.mjs | pass | orchestrator exception, operator-authorised
2026-11-14 | claude | ui | public/character-art.js,public/style.css,test/architecture-view.test.mjs,docs/HANDOFF.md | pass | orchestrator exception character-animation-fix: repaired frozen working loops + task-true motion
2026-11-14 | claude | docs | docs/orchestration-policy.md,docs/hermes-supervisor-instructions.txt,docs/HERMES.md,src/orchestrator.mjs,src/policy.mjs,src/scaffold.mjs,tasks/TEMPLATE.md,test/orchestration-policy.test.mjs,test/scaffold.test.mjs,README.md,GUIDE.md,AGENTS.md,CLAUDE.md,docs/HANDOFF.md | pass | orchestrator exception capability-review-policy: capability-first assignment + independent review contract; npm test 602/602; independent review pending
2026-11-14 | claude | ui | public/agent-character.js,public/style.css,test/architecture-view.test.mjs,docs/HANDOFF.md,tasks/character-playful-motion.task.json | pass | orchestrator exception character-playful-motion: playful 2.5D choreography; focused 52/52, readable suite 577/577, browser 10/10; 7 unrelated mode-600 tests unreadable; independent review pending
2026-11-16 | claude | ui | public/arch-motion.js,public/agent-character.js,public/character-art.js,public/command-characters.js,public/compact-panel.css,public/app.js,public/index.html,test/arch-motion.test.mjs,test/agent-character.test.mjs,test/command-characters.test.mjs,test/architecture-view.test.mjs,docs/HANDOFF.md,tasks/ROUTING-LOG.md,tasks/compact-character-command.task.json | pass | orchestrator exception compact-character-command: calm motion, native reaction fallback, leadership cast (tuxedo Orchestrator, professors Hermes/JEV), evidence-bound poses, Orca compact styles; focused 71/71, npm test 612/612; independent review pending
2026-11-17 | agy | ui | public/capability-view.js,public/app.js,public/index.html,public/style.css | fixed | 7/7 acceptance; fetch throttle/await and 'same' issues found by lead + dsh; fixed by dsh at the user's choice; gate accept (offline-only)
2026-11-17 | dsh | review | reports/review-capability-drawer.md | merged | deepseek-flash (V4.1 Flash); 2 medium + 5 low findings, all line-cited
2026-11-17 | dsh | ui fix | public/app.js,public/capability-view.js | merged | 9/9 acceptance, 664/664 suite; stray package-lock.json removed by lead; gate accept (offline-only)
2026-11-18 | claude | ui (exception, 15 lines) | public/app.js,public/style.css,test/restart-hint.test.mjs | merged | restart-needed notice opens the Service dialog; user request; too small to dispatch
2026-11-18 | muse | ui | public/assign-validation.js,public/app.js,public/index.html,public/style.css | merged | 5/5 acceptance, 691 suite, gate accept; lead fixed fail-open verdict fallback in merge
2026-11-18 | dsh | core fix | src/capability-registry.mjs | merged | 10/10 acceptance (lead-written on base branch), 706 suite, gate accept
2026-11-21 | codex | core | src/provider-registry.mjs,test/provider-registry.test.mjs | merged | P1 registry domain (Target, Model, Binding + pure legacy migration); b6e0828; stray package-lock.json dropped by lead
2026-11-21 | muse | review | tasks/p1-registry-domain.review.md | merged | P1 independent review (muse-spark-1.3); accept, 0 blocking, 8 nonblocking (N2-N4 addressed in P2)
2026-11-21 | codex | core | src/provider-adapters.mjs,src/provider-registry.mjs,test/provider-adapters.test.mjs,test/provider-registry.test.mjs | merged | P2 adapter contract (pure render, managed flag, model wireApi, legacy shim); f99ed28; 611/611 suite
2026-11-21 | agy | review | tasks/p2-adapter-contract.review.md | merged | P2 independent review (gemini-3.8-flash-high); accept, 0 blocking, 4 nonblocking; 611/611 suite
2026-11-21 | codex | core | src/provider-apply.mjs,src/strategy.mjs,test/provider-apply.test.mjs | merged | P3 plan/apply/verify module (drift hash, 600 backups, target ownership); ad4020e; 616/616 suite
2026-11-21 | opencode | review | tasks/p3-apply-module.review.md | dropped | P3 review attempt failed: OpenCode Go API key missing in vault
2026-11-21 | agy | review | tasks/p3-apply-module.review.md | merged | P3 independent review (gemini-3.8-flash-high); accept, 0 blocking, 3 nonblocking; 616/616 suite
2026-11-21 | codex | ui | src/server.mjs,public/index.html,public/app.js,public/catalog.js,public/style.css,public/icons/providers/,test/architecture-view.test.mjs | fixed | P4a Providers tab + start overview + routing matrix; f5ca7c5; 618/618 suite; 2 nonblocking review guards applied in 8f673fc
2026-11-21 | agy | review | tasks/p4a-providers-ui.review.md | merged | P4a independent review (gemini-3.8-flash-high); accept, 0 blocking, 2 nonblocking (resolved in 8f673fc); 618/618 suite
2026-11-21 | codex | core | src/tool-catalog.mjs,test/tool-catalog.test.mjs | merged | P4b-core seeded tool catalog (rtk default on, resolveEffective, listState); bd5d0d2
2026-11-21 | codex | ui | src/server.mjs,public/index.html,public/app.js,public/style.css,test/architecture-view.test.mjs | merged | P4b-ui Tooling gallery + tri-state override route; a8a2148
2026-11-21 | codex | core | src/plan.mjs,src/cli.mjs,src/capacity.mjs,test/fleet-freshness.test.mjs | merged | P1b capability freshness (model drift + 14d verifiedAt window, lane CLI); 93694cd
2026-11-21 | codex | core | src/plan.mjs,src/assessment.mjs,src/cli.mjs,test/reviewer-gate.test.mjs | merged | P3b reviewer gate (auto review:<taskId> task, independent acceptance check, workplan task-review); 9a33629
2026-11-21 | codex | core | src/model-evidence.mjs,src/assessment.mjs,test/model-evidence.test.mjs | merged | P3c evidence shortlist (modelgrepRanking 1h TTL, AA key-gated unavailable); 46224c4
2026-11-21 | codex | core | src/assessor.mjs,src/jev.mjs,src/assessment.mjs,src/plan.mjs,test/assessor.test.mjs | merged | P10a assessor interface (pluggable assess, nullable probability, enriched JEV payload); 42f35e0; 651/651 suite
2026-11-21 | agy | review | tasks/p10a-assessor-interface.review.md | merged | P10a independent review (gemini-3.8-flash-high); accept, 0 blocking, 3 nonblocking; 651/651 suite
2026-11-21 | codex | core | src/mai-decision.mjs,src/assessor.mjs,test/mai-decision.test.mjs,docs/assessor-comparison.md | fixed | P10b MAI Decision 1.1 adapter + shadow mode + replay harness (live smoke noul=0.9967); d7a8f9a; 656/656 suite; review n1 applied in 7157fc9
2026-11-21 | agy | review | tasks/p10b-mai-decision-adapter.review.md | merged | P10b independent review (gemini-3.8-flash-high); accept, 0 blocking, 1 nonblocking (endpoint/providerId override resolved in 7157fc9); 656/656 suite
2026-11-21 | agy | review | tasks/p4b-core-tool-catalog.review.md | merged | P4b-core independent retro review (gemini-4-argon); accept, 0 blocking, 3 nonblocking; 9/9 unit + 270/270 suite
2026-11-21 | agy | review | tasks/p4b-ui-tooling-gallery.review.md | merged | P4b-ui independent retro review (gemini-4-argon); accept, 0 blocking, 2 nonblocking; 38/38 suite
2026-11-21 | agy | review | tasks/p1b-capability-freshness.review.md | merged | P1b independent retro review (gemini-4-argon); accept, 0 blocking, 3 nonblocking; 23/23 suite
2026-11-21 | agy | review | tasks/p3b-reviewer-gate.review.md | merged | P3b independent retro review (gemini-4-argon); accept, 0 blocking, 3 nonblocking; 22/22 suite
2026-11-21 | agy | review | tasks/p3c-evidence-shortlist.review.md | merged | P3c independent retro review (gemini-4-argon); accept, 0 blocking, 2 nonblocking; 29/29 suite
2026-11-21 | codex | research | docs/dashboard-map-spike.md | merged | P9a geography map data sources, accuracy, 24h cache TTL, wire privacy and P9b interface spec; 1326e04
2026-11-21 | codex | ui | src/geo.mjs,src/server.mjs,public/index.html,public/app.js,public/style.css,test/geo.test.mjs | merged | P9b start-overview inline SVG equirectangular geography map + background cache + unknown/stale states; 9abf34b; 52/52 geo+arch suite
2026-11-21 | codex | docs | README.md,GUIDE.md,docs/HANDOFF.md,test/migration.test.mjs | merged | P5 docs update (README, GUIDE, HANDOFF) + idempotent migration regression suite (4/4 migration, 789/789 full suite)
2026-11-21 | codex | core | src/plan.mjs,src/lane.mjs,src/cli.mjs,test/lane-capabilities.test.mjs,test/fleet-freshness.test.mjs | merged | P-L1 lane capabilities required or explicit generalist opt-in + lane CLI coverage; 794/794 suite
2026-11-21 | agy | review | tasks/p-l1-lane-capabilities.review.md | merged | P-L1 independent review (gemini-4-argon); accept, 0 blocking, 2 nonblocking; 28/28 focused + 794/794 suite
2026-11-21 | codex | core | src/plan.mjs,src/strategy.mjs,src/cli.mjs,test/coordinator-policy.test.mjs | merged | P-L2 coordinator exclusion moved to policy.coordinators (hermes/jev always excluded, claude configurable); 799/799 suite
2026-11-21 | agy | review | tasks/p-l2-coordinator-policy.review.md | merged | P-L2 independent review (gemini-4-argon); accept, 0 blocking, 1 nonblocking; 21/21 focused + 799/799 suite
2026-11-21 | codex | core | src/plan.mjs,src/strategy.mjs,src/cli.mjs,test/lane-model-reconciliation.test.mjs | merged | P-L3 lane model pin reconciliation with Apply (changed pin clears verifiedAt, blocks high-impact until reverified); 804/804 suite
2026-11-21 | agy | review | tasks/p-l3-model-reconciliation.review.md | merged | P-L3 independent review (gemini-4-argon); accept, 0 blocking, 1 nonblocking; 28/28 focused + 804/804 suite
2026-11-21 | codex | research | docs/skills-plugin.md | merged | P-L5 skills plugin catalog architecture & verification contract memo
2026-11-21 | codex | docs | src/context.mjs,src/orchestrator.mjs,AGENTS.md,CLAUDE.md,README.md,GUIDE.md,docs/HANDOFF.md,test/context.test.mjs | merged | P-L4 regenerated AGENTS.md/CLAUDE.md + operator docs for lane capabilities, coordinator policy, and model reconciliation; 35/35 focused + 807/807 suite
2026-11-21 | codex | core | src/h2o-decision.mjs,src/assessor.mjs,test/h2o-decision.test.mjs,docs/arena-harness.md,docs/assessor-comparison.md | merged | P10d 3-tier assessor roster (default JEV, optional MAI Decision, optional H2O-Lightning-4B with env/model-download preflight); 23/23 focused + 817/817 suite
2026-11-21 | agy | review | tasks/p10d-arena-harness.review.md | done | Independent high-impact review of P10d-arena-harness (082d140); accept (0 blocking, 0 nonblocking)
2026-11-21 | codex | ui | public/index.html,public/app.js,public/style.css,test/geo.test.mjs,test/architecture-view.test.mjs | merged | P9c separate Dashboard (first tab with Fleet/Providers/Projects/Token KPIs + real Natural Earth 110m world map + agent observed tokens) and Fleet tabs; 820/820 suite
2026-11-21 | codex | ui | src/provider-kinds.mjs,src/provider-vault.mjs,src/provider-registry.mjs,src/server.mjs,public/icons/providers/*.svg,public/catalog.js,public/index.html,public/app.js,public/style.css,test/architecture-view.test.mjs,test/provider-registry.test.mjs | merged | P4c Providers tab: real vector brand logos, validation-gated Manage providers form (API key, Command Shell/CLI, Browser portal, Endpoint), and validated-only Cards & List views; 87/87 focused + 828/828 suite
2026-11-21 | agy | review | tasks/p4c-providers-catalog-validation-and-auth-modes.review.md | done | Independent high-impact review of P4c (cce911d..44c3d87); accept (0 blocking, 0 nonblocking)
2026-11-21 | codex | core | src/research.mjs,src/server.mjs,public/app.js,public/style.css,test/architecture-view.test.mjs,test/provider-registry.test.mjs | merged | P4e provider-first radio selection + fleet compatibility discovery (Context7 + JEV) + batch assign & auto-apply (dispatch/Orca/standalone); 85/85 focused + 833/833 suite
2026-11-21 | agy | review | tasks/p4e-provider-first-agent-assignment.review.md | done | Independent high-impact review of P4e; accept (0 blocking, 0 nonblocking)
2026-11-21 | codex | ui | public/index.html,public/app.js,public/style.css,test/architecture-view.test.mjs | merged | P4d separate Assign-to-agents modal (#provider-bind-modal) opened after registration + compact icon buttons (.provider-tool-btn) on Providers tab; 830/830 suite
2026-11-24 | muse | ui | public/geo-map.js,public/exec-model.js,public/live-store.js,public/app.js | merged | Fleet Map phase 1: reply flies as a shooting star, local dependency setup no longer draws a model call; JEV escalate (p=0.59) overridden by claude on the user's explicit choice; gate-push accept; worker flagged a wrong test frame, fixed by lead; 919/920 suite
2026-11-24 | claude | core | src/assessment.mjs,test/assessment.test.mjs | exception | Orchestrator implementing — exception: move the queue check before the JEV gate so a busy/file-conflicted lane queues (qualified, requires [capacity]) instead of escalating to awaiting-orchestrator; regression test "fully-busy project queues on capacity without a JEV round-trip"; no worker lane free (all busy/held), so implemented directly with review pending
