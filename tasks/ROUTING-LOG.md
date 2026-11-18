# Routing log

Dispatch rows (one per finished dispatch):
`date | agent | lane | files | result (merged / fixed / dropped) | note`

Wiki log entries (LLM Wiki pattern; ignored by parseRoutingLog):
`## [YYYY-MM-DD] <ingest|query|lint> | <title>`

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
