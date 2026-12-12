# PRD: autonomous orchestration loop

Status: **draft r9** · Owner: Claude (orchestrator) · Date: 2026-11-27

## Goal

A plan handed off to agent2mind runs to completion without the operator: every task goes to the
right agent, a failed attempt moves to a backup agent automatically, and once the reviewer confirms
a result and the decision check passes, the next task starts within seconds.

## Operator requirements (2026-11-27)

| # | Requirement |
|---|---|
| R1 | When the orchestrator writes a PRD and plan, every task is delegated to the right agent by capability, not by habit. |
| R2 | Every task has a backup plan: when an attempt fails, it switches to another capable agent on its own, inside a bounded budget. |
| R3 | It runs autonomously once handed off. |
| R4 | The reviewer checks each result first. The orchestrator accepts on the reviewer's verdict and only re-validates when the reviewer rejects, raises a blocking finding, or is unavailable. |
| R5 | Decisions are validated by JEV; MS Decision is the fallback when JEV gives no answer. |
| R6 | After reviewer confirmation and decision validation, Hermes moves fast: accept, then dispatch the next ready task, with no idle wait. |
| R7 | Planning starts from wayfinder (to-spec, to-tickets); superpowers planning skills may be used. Only agent2mind dispatches. |
| R8 | Orca is the first runtime (agent2mind-orca); herdr follows once Orca is done; t3 is planned. |

## The loop

```
PRD + plan (wayfinder / superpowers)          orchestrator, with operator
  └► plan authorized ──► tasks become Hermes jobs
       per ready task:
         Hermes: lane by capability (R1)
         JEV ──no answer──► MS Decision (R5)
         dispatch via runtime adapter (Orca first, R8)
         worker_done ──► verify commands ──► reviewer (R4)
           accept ──► orchestrator accepts on verdict ──► next task now (R6)
           reject / blocking / no reviewer ──► orchestrator validates
         failure ──► classify ──► retry same or switch agent (R2)
                       budget spent ──► orchestrator decides
```

## What exists (file references, 2026-11-27)

| Step | State | Where |
|---|---|---|
| Versioned plan, lifecycle, dispatch gate | exists | `src/plan.mjs`, `workplan` CLI |
| Lane by capability, implementer excluded from review | exists | `src/assessment.mjs:297` localEligibility, `:590` |
| JEV check | exists | `src/assessor.mjs`, `src/assessment.mjs:668` |
| MS Decision | shadow only, never decides | `src/assessor.mjs:13-24` |
| Auto-dispatch | exists, via agent-dispatch | `src/assessment.mjs:755` |
| Failure classify → retry same / reassign, pre-authorized budget | exists | `src/assessment.mjs:803` `failure()`, `src/delegation.mjs:377` planRecovery; budget = `fleet.json policy.recovery.maxAttempts` |
| Plan task → Hermes job | missing | only `hermes-cli submit` |
| Worker completion consumed | missing | `orca-monitor.mjs` is read-only; `markRunning`/`markVerifying` have no callers; `failure()` only via CLI |
| Reviewer verdict + acceptance | manual CLI | `plan.mjs:544`, `:1002` |
| Reviewer from roles.json, reviewer policy | stored, not read | `data/roles.json`; plan.mjs defaults to `automatic` |
| Advance to next task | partial | supervisor tick every 30 s (`assessment.mjs:958`); a tick requested while one runs is dropped |
| Runtime adapter | missing | dispatch hard-wired to agent-dispatch; Orca only via the Deploy button |

## Requirements → design

**R1 Right agent.** Every plan task carries `taskType` and `capabilities`; Hermes picks only lanes in
the project's `fleet.json` that declare them (already enforced). New: plan validation rejects a task
whose type is defaulted to `core` when its `Files:` are all UI, tests or docs, so specialist lanes get
the work.

**R2 Backup plan.** Each task's backup is the ranked list of other eligible lanes Hermes already
computes (`local.shortlist`). On failure: infrastructure failures (auth, rate limit, network,
timeout, capacity) retry the same agent once; task failures (tests, types, scope) and a second
failure switch to the next untried lane. Automatic within `policy.recovery.maxAttempts`
(default 2); high-impact tasks and a spent budget return to the orchestrator. This is the existing
`failure()` path; the gap is that nothing calls it.

**R4 Reviewer first.** `roles.json` reviewer, policy `mandatory`: every task gets a review task; the
reviewer is the `roles.json` agent unless it implemented the task or is unavailable, then the next
eligible `review` lane. Reviewer accept with no blocking finding → task accepted, recorded as
"accepted by orchestrator on reviewer verdict". Anything else → `awaiting-orchestrator`.

**R5 Decision fallback.** MS Decision runs only when JEV returns no verdict (error, no key, timeout).
JEV `escalate` stands. The result records which provider decided.

**R6 Fast hand-on.** Events (worker done, review recorded, task accepted, capacity freed) trigger a
supervisor tick immediately instead of waiting up to 30 s; a tick requested during a running tick is
queued, not dropped. Target: reviewer accept → next task dispatched in under 10 s, excluding the
JEV call itself.

## Work plan

| ID | Task | Capability | Depends on |
|---|---|---|---|
| T0 | **Done 2026-11-28** (codex, reassigned from qwen; merge 680c397; codebuddy accept): Investigate the supervisor pickup stall (`docs/HANDOFF.md:16`); fix with a regression test | core | — |
| T1 | **Done 2026-11-28** (copilot; merge d07dd26; codebuddy accept): MS Decision as JEV fallback; models from `roles.json` | core | — |
| T2 | **Done 2026-11-29** (codex, 2 rounds; dsh + codebuddy accept): one reviewer-policy rule in the plan gate (`requiresReview`) - mandatory = every implementation task reviewed, a clean verdict accepts (operator decision 2026-11-29, no human approval from the reviewer policy); automatic = high or security; a new attempt always clears the old review; CLI and the assessment plan-dispatch pass the configured policy. Follow-ups (T2+): the assessment loop re-encodes the rule and skips high-impact review under `disabled` (dsh N2, codebuddy N1); a retried task reuses its `review:<id>` task without resetting it (dsh N3). Was: reviewer policy + reviewer agent from `roles.json`; accept on reviewer verdict | core | — |
| T3 | **Done 2026-11-29** (codex, 3 rounds; dsh + codebuddy accept): the assessment supervisor wakes on store appends and dispatched worktrees' `.agent-status` (fs.watch, 250 ms debounce); own writes counted at the store's single `write` so it never self-loops; 30 s interval kept as fallback; live wake-up measured 254 ms. Notes: a same-instance writer outside a tick would count as own; absent store + null filename waits for the interval. Was: event-driven supervisor tick, queued re-tick | core, perf | T0 |
| T4 | **Done 2026-11-29** (codex; `src/plan-intake.mjs` 2 rounds codebuddy + muse accept; wiring 2 rounds dsh + codebuddy accept): every supervisor tick submits ready tasks of authorized plans (dependencies accepted, current authorized revision) as Hermes jobs with a generated brief; no resubmission while any attempt of the task is unfinished (any revision); missing fields are skipped, not guessed; off when a caller injects its own store. The review loop now uses the plan gate's `requiresReview` (decision 2026-11-29: high-impact work is gated under every policy, also advisory/disabled). Follow-ups (T4+): a persistent intake error is only in the tick result, not an inbox notice (dsh N2); the import-failure catch is untested. Was: authorized plan tasks submitted as Hermes jobs | core | — |
| T5 | **Done 2026-12-03** (dispatch: A2/T5 contract, agent-dispatch as adapter #1, merge 672a956, ROUTING-LOG 2026-12-03; completion polling: R1 merge 07faca6 + R1b merge 4948c60, ROUTING-LOG 2026-12-03; plan `a2a-spike` A2, brief `tasks/runtime-adapter-contract.md`) Runtime adapter contract (dispatch, status, done, cancel); agent-dispatch as adapter #1 | core, api | open decision D1 |
| T6 | **Done 2026-11-28** (codex; merge 85bb70d; dsh + muse accept r2): Completion ingestion: worker done → verify → `markVerifying` → review task; failure → `failure()` | core | T5 |
| T7 | **Unblocked 2026-12-13** (D2 decided: Option 1; T7a fixture capture by the orchestrator, then T7b adapter) Orca adapter (`orca orchestration worker-start`, worker_done) | api | T5, D2 |
| T-A2A | **In progress 2026-12-03** (operator chose a bounded spike): A2A as one runtime adapter, outbound client only, not wired to live lanes. A1 spec evidence `tasks/a2a-spec-evidence.md`; A3 client `tasks/a2a-client-adapter.md`. Live wiring and inbound A2A (Hermes as server) need an operator decision after the spike | research, core | T5 |
| T8 | **Done 2026-11-29**: `src/task-type-lint.mjs` (copilot, 2 rounds, codebuddy + muse accept) wired into `validatePlan` by the orchestrator (codebuddy accept): unknown task type blocks; type vs files mismatch and an all-core plan are advisory. Follow-ups (T8+): review tasks whose files are `*.md` get a false docs-mismatch advisory (codebuddy N1); two unknown types on one task give two findings with the same id (N2). Was: task-type lint at plan validation (R1) | core | — |
| T9 | **Done 2026-12-05** (T9-docs + T9-docs-fix merged 3a29914, ROUTING-LOG 2026-12-05; T21-fix merge da5a650 removed the phrase; `grep -c "does not run the dispatch queue" CLAUDE.md` = 0) Tests per task; README/GUIDE/HANDOFF; CLAUDE.md "does not run the dispatch queue" corrected | tests, docs | each |
| T10 | **Done 2026-11-29** (all sub-tasks T10a-T10d merged; last 222bbc0): Weekly fleet audit (R9), split 2026-11-28: | core | — |
| T10a | **Done 2026-11-28** (dsh; merge a5d83c4; codebuddy + muse accept): Read-only audit report per project: pin vs agent default ("live") vs model a dispatch actually used (copilot/codex session logs matched to the worktree cwd), registry AA/modelgrep evidence, capability/readiness findings; `node src/cli.mjs audit <project>`. Pin≠default is only a warning when the lane flags pass `--model <pin>`; pin≠used blocks. Brief `tasks/agent-dsh-fleet-audit.md` | core | — |
| T10a+ | **Done 2026-11-28** (dsh; merge f475a3b; codebuddy + muse accept): T10a follow-ups (review notes, 2026-11-28): show the run time in `pin-used-drift` and ignore runs older than the lane's last pin/flag change (codebuddy N1 + muse N1: codex's 09:40Z run predates T31); drop unused `cutoffMs` input shapes (muse N2); match `laneFreshness` reasons by code, not wording (muse N3); `cli.mjs` module-level `scanAll()` runs for every command and may write `cli-models.json` (codebuddy N2, pre-existing) | core | T10a |
| T10b | **Done 2026-11-28** (claude, exception; merge 53ae564; codebuddy + muse accept): Provider credit/balance in the audit: `src/provider-credit.mjs` (DeepSeek `/user/balance` with the vault key; OpenRouter via the existing reader; other providers unknown), cache `data/provider-credits.json` (600, fingerprint only), findings `no-credit` (block, not-routable) / `low-credit` (warn) / `credit-unknown` (info); `audit --credits` refreshes. First live run 2026-11-28: DeepSeek **0.73 USD (low)**, OpenRouter 50 USD. Orchestrator exception (keys), `tasks/T10b-provider-credit.task.json`. Not yet feeding dispatch readiness (capacity) - T10c/follow-up | core (security) | T10a |
| T10b+ | **Done 2026-11-28** (merge 774cbf1; codebuddy + muse accept, notes only): future-dated cache is stale, OpenRouter 402 is empty, `refreshCredits` aborts its own request. r1 N4 moved to the T10c schedule task. Was: T10b review notes (2026-11-28): future-dated credit cache counts as fresh - treat negative age as stale (codebuddy r2 N2); OpenRouter HTTP 402 maps to unknown, not empty (codebuddy r2 N3); the timed-out OpenRouter fetch is not aborted and may still write its cache (r2 N1, needs a timeout in openrouter.mjs); unmapped agents show no credit field instead of an explicit unknown (r1 N4) | core (security) | T10b |
| T10c | **Done 2026-11-28**: gate (codex, merge of agent/codex/credit-gate) - empty provider account -> capacity exhausted -> lane ineligible; schedule (codex, `src/audit-schedule.mjs`) - dashboard refreshes credits every 6 h and audits every project weekly, reports to the orchestrator inbox and `data/fleet-audit/`, top-up notices in plain words without numbers (operator). Review notes: warm-up scan 2.5 s after start (~5 s, off the request path), unwritable inbox repeats a credit notice each 6 h, gate uses the capabilities snapshot (lag until next scan). Was: Weekly trigger (supervisor or user timer) that runs T10a+T10b and posts the report to the orchestrator inbox; stale marking/re-pin stays an orchestrator decision | ops | T10a, T10b |
| T10d | **Done 2026-11-29**: a `/api/notices` feed (`src/notices.mjs`: inbox + failed runs + done/0-commit provider refusals, plain words for every agent, dismiss store) by codex; c `lane --reverify` from run evidence by codex (copilot verified on mai-code-2, pin kept); b bell + Fleet badges + rings in Cards/Atomic/Neural by muse (4 review rounds). Not built: from->to move line on the map (no agent-to-agent edge helper). Follow-ups (T10d+): dismiss whose 200 body fails to parse shows "dismiss failed" (dsh r4); CSS ring test checks selectors only; scan-async timing test flaky under load. Was: Failure and top-up notices for the operator (decided 2026-11-28): one feed from the coordination inbox (worker failures, auto-recoveries, provider-credit events) shown in plain words for **every** agent - a credits/quota/billing/402 failure on any agent reads "<agent> needs a top-up" or "<agent> hit its plan limit - resets <time>", no balance numbers; Fleet: badge on the lane with dismiss; Architecture: failed node red with a line to the lane the task moved to; top bar: bell with unread count. Also: `lane --reverify` accepts session-log run evidence (T10a `dispatchRuns`) when the scan cannot list the agent's models, so copilot/mai-code-2 can be verified without changing the operator's pin | ui + core | T10c |
| T11 | **Done 2026-11-29** (dsh, muse accept): AA retired the coding and agentic indices upstream (null on all 768 entries, every tier); report `tasks/reports/aa-coding-index-2026-11-29.md`. Was: find why the AA catalog has no coding/agentic index | research | — |
| T11b | **Done 2026-11-29** (codex; dsh + codebuddy accept). Live once the cached AA catalog expires (24 h TTL, ~2026-11-29 19:20 UTC). Coverage today: only grok-4.7 matches the modelgrep coding top 25 exactly; others get the AA Intelligence Index at half weight. Notes: a stale observation listed first marks an agreeing fresh origin stale (dsh N1). Was: quality signal from AA + modelgrep (decided 2026-11-29 after T11): AA Intelligence Index replaces the retired coding/agentic fields; modelgrep coding ranking (CursorBench/FrontierSWE/DeepSWE/LMArena WebDev composite) used for code tasks on an exact model-id match, ahead of the general index; a failed ranking refresh serves the last good copy up to 7 days, marked stale | core | T11 |
| T13 | **Done 2026-11-28** (codex; merge b808d33; codebuddy accept): No blocking child-process calls on the server path (48 sync sites in 20 files); scans run async with timeouts or in a worker thread; serve the last snapshot while refreshing. Measured 2026-11-27: cold `/api/roles` waited 8.5 s behind the state build, warm 2 ms. Likely the same cause as T0 | core, perf | — |
| T13b | **Done 2026-11-28** (dsh; merge 54e01ea; muse + agy accept): Startup still blocks: right after a restart (2026-11-28) a cheap `/api/roles` waited 5.6 s while the first state build, the supervisor warm tick and the capability registry ran; steady state is 3 ms. Find the remaining sync work on startup | core, perf | T13 ✓ |
| T13c | **Done 2026-11-28** (copilot on mai-code-2; merge f1e61c0; muse + dsh accept): The assessment supervisor's warm tick (4 s after start) blocks ~2 s per `store.list()` on a real job history (found by dsh in T13b; outside its files). Make the store read async or index it | core, perf | T13b |
| T6b | **In progress 2026-12-13** (UI part merged 0bccbeb; UI split `t6b-ui-live-store-worker-done`, brief in wave-1 commit cffef2d, worker branch `agent/agy/t6b-ui-live-store-worker-done-run-2`; core part `t6b-core-lease-terminal-atomic` briefed in wave-2 commit 33bd312, follows) T6 review follow-ups: live dashboard client (`public/live-store.js` COORDINATION_TYPES, legacy list, coordinationEffectsFor) does not know `worker.done` (UI, agy); lease-owner check and save are read-then-write (`src/assessment.mjs` ~916-939); terminal state save and coordination emit are not atomic (~1047, ~939) | ui, core | T6 ✓ |
| T13d | **Done 2026-11-29** (codex; merge 0c231b5; muse + dsh accept): Flaky test: after the T13b merge one `npm test` run had 1 failure under load (T27 worker running in parallel); the next 3 full runs and 8 runs of the timing suites passed. Identified 2026-11-28: `server stays responsive during cold/refresh scans and shares one refresh` (test/scan-async.test.mjs, T13) fails ~1 in 4 full runs under load. Widen or remove the timing dependence | tests | T13b ✓ |
| T27b | **In progress 2026-12-13** (brief `t27b-pin-roles-tests` in wave-2 commit 33bd312; queued behind the worker-isolation merge, whose fix2 was authorized 2026-12-12, ROUTING-LOG, and is unmerged; was partly done 2026-11-28: T6 tests pinned in 8133b57; what remains: the other assessor test files still read live roles.json, per that commit message): Tests read live config: assessor tests that do not inject `readRoles` depend on `data/roles.json`; after T28 (policy mandatory) the T6 completion tests failed until the lead pinned the policy. Pin roles in the other 7 assessor test files (or default `readRoles` in a shared test fixture) | tests | T27 ✓ |
| T31 | **Done 2026-11-28** (claude, exception; merge 208ffc8; muse + agy accept): Project lane pins win at dispatch: `agent-dispatch` sources `env.sh` (line 28) and its plain exports replaced the per-project flags from `agent-project`; all 5 copilot tasks of 2026-11-28 ran Auto (GPT-6-Luna x4, GPT-6.1-Terra), codex 6.1 not 6.2, agy Flash not Hydrogen. env.sh now writes defaults (`${X-value}`). Follow-up for T10: compare pin vs model actually used (copilot session log) | core (orchestrator, config) | — |
| T13e | **Done 2026-11-29** (codex; merge 0c231b5; muse + dsh accept): Store cache follow-ups (T13c reviews): the fingerprint covers only the last 4 KiB before the cached offset, so a same-inode rewrite that keeps those bytes is not detected (acceptable for an append-only store; a compaction must use rename); the test does not assert a single probe read of <= 4 KiB; the file still grows forever (148.8 MB) — add a compaction that writes a new file and renames it | core | T13c ✓ |
| T14 | **Done 2026-11-27** (codebuddy/hy3; merge 9847991; JEV accept p=0.88): Security review: token check on every route, path handling in file endpoints, POST input validation, secrets in logs, every exec site | review | — |
| T15 | **Done 2026-11-27** (codebuddy/hy3; merge f90e35f; JEV accept p=0.83): Risk-based review of the loop modules (`assessment`, `plan`, `delegation`, `coordination`, ~4.3k lines) | review | — |
| T16 | **Deferred 2026-12-05** (operator): the restart case is covered by the installed root path unit `agent2mind-restart.path` (`src/service.mjs` `requestRestart`), which the orchestrator may use after merges; revisit when the other D9 actions are needed often. Was: `a2m-priv`: root-owned helper with a fixed allowlist of named root actions; per-action mode auto / approve / manual in a root-owned policy; sudoers allows only this helper; backup + `/var/log/a2m-priv.jsonl` per run. Security work: orchestrator implements, independent review, operator installs once with sudo | core (orchestrator, security) | — |
| T12 | **Fixed 2026-11-29** (orchestrator exception, reserved integration): `fleet.json` is the assignment source - Apply keeps every lane, drops only an explicit Projects-tab removal (`projects[name].removed`, pruned at Apply); lane tables (Apply, Rescan docs, `policy`) and `maxConcurrent` come from the final fleet. Not changed: a lane the strategy lists still takes strategy settings on Apply. Was: One assignment source: the AGENTS.md/CLAUDE.md lane table is built from `data/strategy.json` (agent2mind: `opencode` only) while `docs/agents/fleet.json` has 10 lanes; generate the table from `fleet.json`. Until fixed, Apply would rebuild agent2mind's `fleet.json` with 1 lane instead of 10. Also: the written `policy.maxConcurrent` is stale in most projects (3 where 7-8 lanes are ready); the scheduler ignores it, but other agents read it | core | — |
| T17 | **Done 2026-11-28** (claude, exception; merges b3e80b4 S-B1/S-B2, 9f6b7e9 S-B3; codebuddy + muse accept): Security fixes from T14 blocking findings: S-B1 `/api/apply` posted `strategy.targets` can write outside the agent home (contain every target via `normalizeTarget`, assert containment before write); S-B2 a project `fleet.json` `runtime.dispatcher` picks the executable `agent-project` runs (allowlist operator-configured dispatchers, realpath + owner check); S-B3 MCP `assessment_submit` takes `authorization.by/dispatch` from the caller (bind to an authenticated orchestrator channel, restrict `projectRoot`/`brief` to scanned projects). Security: orchestrator implements, independent review | core (orchestrator, security) | T14 ✓ |
| T17d | **Done 2026-11-28** (claude, exception; merge d69b95d; muse + agy accept r2): **T17c follow-ups (2026-11-28):** reassessment re-checks untrusted paths (single rule for every submit path); a project-chosen dispatcher runs from a private 0700 copy made after the check (closes the swap-after-check race). Not fixed, by decision: an unconditional `P.HOME` assertion at the provider write point, because the same `apply()` also writes strategy changes (env.sh, project docs) and temp-home targets legitimately; a real fix splits the provider writer from the strategy writer (refactor, no route today) | core (orchestrator, security) | T17c ✓ |
| T17c | **Done 2026-11-28** (claude, exception; merge 0a48d85; muse + agy accept): Security hardening from the T17a round-2 review: S1 assert an owned target's change is inside `P.HOME` at the single write point, not only against the caller's `homeBound` tag; S2 canonicalize a target home once (symlinked-home race); S3 exec the checked dispatcher by fd or a private copy (TOCTOU); N1 reject or realpath a relative `AGENT2MIND_DISPATCH`; T17b-r2 review N2: validate untrusted `base` (git ref, no leading `-`) and `timeout` (duration) before they reach `agent-project` argv (reproduced `--attack-ref`); T17b-r3 review S1: `isUntrusted` should be an allowlist (only `local` trusted) so an unknown channel fails closed; merge the tick reassessment `store.submit` into `api.submit` (single choke point). None reachable remotely today | core (orchestrator, security) | T17a ✓ |
| T18 | **Done 2026-11-28** (codex, reassigned from qwen; merge 680c397; codebuddy accept): Loop fixes from T15 blocking findings: L-B1 routine tasks skip review (`plan.mjs:535` short-circuit; folds into T2), L-B4 `decide('accept')` has no state/review guard (`assessment.mjs:870`), L-B5 recovery budget off by one (`assessment.mjs:834` vs `delegation.mjs:388`; verified: attempts 2 → blocked) | core | T15 ✓ |
| T19 | **Done 2026-11-28** (codex; merges 13497e3, S-1 fix 74a35ab; codebuddy + muse accept): Plan-backed recovery dead end (L-B2): worker failure never updates the plan task, replacement job is superseded as a duplicate; `authorizeRecovery`/`recordRevalidation` have no callers. With L-B3 (`markVerifying` never called) this is the core of T6 | core | T15 ✓, T6 |
| T20 | **In progress 2026-12-13** (core split `t20a-role-apply-gate`, brief in wave-1 commit cffef2d, authorized on goose 0663486; T20b server wiring and T20c Settings card follow; was partly done 2026-11-30: R5a effort + fallback validation merged d6dd02b/801c993; in `src/role-validate.mjs`, orchestrator profiles have a minimum-class and runtime-fit gate and `validateRoleAssignment` checks Anthropic runtime fit for the orchestrator role, while the live-test and JEV confirmation gates, global-role minimum-class check, and Settings caveat card remain): Role check before Apply (`src/role-validate.mjs`, `/api/roles/apply`, Settings caveat card): (1) runtime fit (Claude Code runs Anthropic models only), (2) live test, (3) role minimum class, (4) JEV confirms; block or recorded operator override. Incident 2026-11-27: the Settings tab wrote `gpt-6.1-sol` into `~/.claude/settings.json`; restored to `claude-opus-5-5` 2026-11-28 | core, ui | — |
| T21 | **Done 2026-12-05** (codex; merge of T21 + T21-fix; opencode accept): model-neutral contract in `src/orchestrator.mjs` (the `orchestrator` role, high/standard classes), regenerated for agent2mind only; other projects regenerate on the operator's call. Was: Model-neutral orchestrator contract in the generator (`src/orchestrator.mjs`): "the orchestrator (this project's profile; default Claude Opus)", quality classes instead of Opus/Sonnet; regenerate docs | core, docs | T22 |
| T22 | **Done 2026-12-06** (PPO T0–T7 merged: T1 owner helper with read-time coordinator derivation, T2 profile store and validation, T3 API, T4 per-project apply and launch command, T5/T5b owner-stamped escalations and reports, T6 project-aware contract block plus GEMINI.md, T7 Settings UI): named orchestrator profiles in `roles.json` (agent, provider, model, fallback, effort), each checked on save; default profile (implicit from the orchestrator role, or named); a project picks a profile name in `fleet.json`; per-project apply (orchestrator via the project `.claude/settings.json` for claude, launch flag for codex/agy); Settings shows profiles and each project's owner. Still open, never in this plan: Hermes per-profile config | core, ui | T20 |
| T23 | **Done 2026-11-28** (codex; merge 9c532cf; muse + agy accept): **Root cause found 2026-11-28:** `src/jev.mjs` (34f89d1, 2026-11-21) drops every registry candidate fact when lanes/taskType are also in the evidence, and history never matches (routing-log lane types vs fleet lane names); accept rate 74% -> ~0, confidence 0.76 -> 0.1-0.3 from that day. **Fixed and merged 2026-11-28** (codex; live A/B: codex wrong->best conf 0->0.48, codebuddy escalate->accept, qwen inScope 0.21->0.73; thresholds unchanged, confidence expected to rise as matched history accumulates). Earlier analysis: JEV calibration: across 2026-11-27/28 JEV escalated every implementation assignment on every lane (p 0.38-0.58, confidence 0.04-0.40) and flipped on the same reviewer for the same task type (codebuddy review accept p=0.83-0.88, then escalate p=0.68-0.69). Accept needs confidence >= 0.6 and inScope >= 0.7 (`src/jev.mjs:129`). Find whether the evidence sent is too thin (lanes, history, capabilities), the thresholds wrong for this project, or the briefs too long; until fixed, autonomous dispatch would stall on every task | research, core | — |
| T24 | **Done 2026-11-28** (operator fix of the shared dispatcher; routing-log 2026-11-28; workaround ~/bin/agent-dispatch-local in use): Shared dispatcher copilot branch broken: `/usr/local/bin/agent-dispatch:86` runs `copilot -sp --yolo "$prompt"`; Copilot CLI 1.0.116 parses `-sp` as `-p` without a value and exits 1 in 1 s. Operator fix (root-owned file): see the command in this PRD's D13. Workaround in use: `~/bin/agent-dispatch-local` via `--dispatcher` | ops (operator) | — |
| T25 | **Done 2026-11-28** (copilot; merge 109cfe5; agy accept): Structured review verdict: every review also writes `tasks/reviews/<name>.verdict.json` (`{verdict: accept\|reject, reviewer, base, head, findings: [{id, severity: blocking\|should-fix\|note, file, line, summary}]}`); `src/review-verdict.mjs` parses and validates it, so the loop can accept on a clean verdict without reading Markdown (R4, R6) | core | — |
| T26 | **Done 2026-11-28** (dsh; merge f48fe99; codebuddy accept): Reviewer pool: `src/review-policy.mjs` `pickReviewers(task, lanes, {reviewerRole, minReviewers, highImpactReviewers: 2})` picks ready review lanes, never the implementer, prefers different providers for the second reviewer; security and high-impact tasks get two. Today codebuddy did all 9 reviews (one set of blind spots) | core | — |
| T27 | **Done 2026-11-28** (codex; merge 967d825; dsh + muse accept r2): Review gate starts by itself: when a task reaches `verifying` (T6), the reviewer task(s) from T26 are dispatched, and a clean T25 verdict marks the task accepted on the reviewer's verdict. Map the `roles.json` reviewer (provider/model, no agent id) to a lane agent before calling `pickReviewers` (T26 review N-1). Consistency check before trusting a verdict file: every finding id/heading in the Markdown report must appear in the JSON and vice versa; a mismatch goes to the orchestrator (a safeguard; the 2026-11-28 "copied note" suspicion was the lead's own script reading an older verdict file, not a reviewer error) | core | T6, T25, T26 |
| T28 | **Done 2026-11-28** (operator; commit 9cf0f41; reviewer codebuddy, policy mandatory): `roles.json` reviewer matches reality: it names kimi (not ready) while codebuddy did every review; operator picks the reviewer through the Settings role check | ops (operator) | T20 |
| T29 | **Done 2026-11-28** (qwen; merge a6cd3f5; agy accept): Should-fix rule in `docs/orchestration-policy.md` and `tasks/TEMPLATE.md`: blocking → send back to the same worker; should-fix that is small and in the brief's files → send back; otherwise a follow-up task linked to the review; notes → recorded only. Reviewer briefs require the T25 verdict file | docs | T25 |
| T32 | **Code done 2026-11-29** (codex; a: dsh+opencode accept after a dsh reject, b: dsh+kimi accept after a test-regression send-back; on top of the env guard, 5 rounds). Operator installed the generic dispatcher 2026-11-29; kilocode live test passed (dispatchable via template); Fleet/Verify live Test button merged (muse; agy+dsh accept). **Done.** Add an agent without a root edit (operator 2026-11-29; branches named `t25a`/`t25b` before the id was fixed): (a) `tools/patch-dispatcher.mjs --agent generic` writes a dispatcher copy with ONE generic fallback that runs the argv template `A2M_RUN_<ID>` from env.sh (word-split, never eval'd, no globbing); the operator installs it once with sudo; (b) agent2mind writes `A2M_RUN_<ID>` for agents without a built-in branch (headless contract, e.g. kilocode `kilocode run --auto`), `dispatchable` is derived from the real dispatcher (branch, or generic + template + passing live test; unreadable dispatcher = unknown), Verify `{live:true}` runs a headless smoke test; Fleet Test button follows | core (b ui later) | env guard (claude, security) |
| T33 | **Done 2026-11-29** (claude, provider-config exception; operator approved the push while dsh/opencode reviews ran; codebuddy stays native). WorkBuddy provider (operator 2026-11-29): codebuddy is only the CLI/agent; the provider is WorkBuddy and keys come from workbuddy.ai. Rename the provider kind `codebuddy` -> `workbuddy` (id, label "WorkBuddy", portalUrl / endpoint placeholder on workbuddy.ai, docs https://www.workbuddy.ai/docs/cli/env-vars) in `src/provider-kinds.mjs`, `provider-registry.mjs` (endpoint-required list), `provider-vault.mjs`, `provider-discovery.mjs`, adapters; the env variables stay `CODEBUDDY_API_KEY` / `CODEBUDDY_BASE_URL` (the CLI reads those). The operator is adding a provider with `kind: codebuddy` now (2026-11-29, WorkBuddy key + endpoint, before the rename): T33 must read `kind: codebuddy` as `workbuddy` and keep that provider's id, key file in the vault and agent binding unchanged (regression test with such an entry); add the WorkBuddy logo. The `codebuddy` agent binds to a `workbuddy` provider; notices name WorkBuddy for its limits/sign-in. Provider config: orchestrator implements, independent review | core, ui (orchestrator) | — |
| T30 | **In progress 2026-12-13** (brief `t30-brief-committed` in wave-2 commit 33bd312; queued behind the worker-isolation merge, whose fix2 was authorized 2026-12-12, ROUTING-LOG, and is unmerged) Process: every brief is committed before dispatch (two reviewers could not find theirs, 2026-11-28) | process | — |
| R* | Independent review of each task, separate session | review | its task |

Statuses synced from ROUTING-LOG and git log on 2026-12-13 (PRD-SYNC).

### Review results 2026-11-27

- T14 security review (codebuddy/hy3, JEV accept p=0.88): 3 blocking, 4 should-fix, 4 notes:
  `tasks/reviews/security-review-2026-11-27.md`.
- T15 loop review (codebuddy/hy3, JEV accept p=0.83): 5 blocking, 13 should-fix, 4 notes:
  `tasks/reviews/loop-review-2026-11-27.md`. Lead verified S-B1, L-B1, L-B3, L-B5 against the code.
- JEV escalated every implementation assignment (T0, T1, T13) on every lane tried, codex included
  (confidence 0.04-0.37), while accepting both reviews. Held for the operator; re-ask once briefs
  include the review findings.

## R9: every lane verified against current evidence

Models and providers change weekly, so a lane is routable only when its evidence is current:

- the live model the agent runs equals the lane's pin (else the lane is stale until re-verified);
- the model is identified in at least one external source (Artificial Analysis via its MCP,
  modelgrep), with source, `fetchedAt` and index version recorded; `unmatched` is shown as
  "no external evidence", never as a score;
- the lane declares the capabilities it is routed for.

New work (T10): a weekly fleet audit, run by Hermes, that refreshes this evidence, marks drifted
lanes stale, checks each provider's account balance or credit (a lane on an empty account is not
ready: dsh showed `ready` while DeepSeek returned 402), and reports to the orchestrator. Re-pinning a lane stays an orchestrator decision.

### Fleet audit 2026-11-27 (agent2mind project)

| Lane | Pin | Live | External evidence | Finding |
|---|---|---|---|---|
| codex | gpt-6.1-sol | gpt-6.2-sol | AA + modelgrep | drift: pin ≠ live |
| agy | gemini-3.8-flash-high | gemini-4-neon | pin unmatched; live in AA | drift; pin has no evidence |
| dsh | deepseek-flash | deepseek-v4-pro | pin unmatched; live in AA + modelgrep | drift; pin has no evidence |
| qwen | Qwen3.8-Flash | qwen3.8-flash | modelgrep only | pin spelling differs from live |
| copilot | fusion | none | none | no available model; not routable |
| kimi | kimi-code/k3.1-pro | same | none matched | not ready |
| grok | grok-4.7 | same | AA + modelgrep | not ready |
| opencode | glm-5.3-flash | same | AA only | not ready; health 57 |
| muse | muse-spark-1.3 | same | AA + modelgrep | ok |
| codebuddy | hy3 | same | AA + modelgrep | ok |

Gaps: the cached Artificial Analysis catalog carries no coding or agentic index for any entry
(only price and speed), so routing has no quality signal from AA; no lane declares `tests`, `perf`
or `api`; `fleet.json` has no `policy.recovery`, so the automatic recovery budget is 0.

## Decisions

- **D2 (decided 2026-12-13, operator):** Option 1 of `tasks/reports/d2-orca-worker-done-options.md`.
  agent2mind learns that an Orca worker finished by polling state without consuming anything:
  `worker-show` / `worker-list` plus `task-list`, with `inbox` read only for enrichment. It never
  runs `orchestration check`, so the coordinator's inbox is untouched. T7 is split into T7a and T7b.
  - T7a: capture one live non-legacy fixture (orchestrator; starting a worker is a dispatch).
  - T7b: the adapter (start, status, cancel), built from that fixture.

- **D14 (decided 2026-11-28):** the dedicated reviewer stays a separate, read-only session that also
  reviews the orchestrator; it caught two security holes in orchestrator code today. Next: structured
  verdicts (T25), a reviewer pool with two reviewers for high-impact work (T26), automatic review
  gate (T27), a fixed should-fix rule (T29). Work is distributed across all ready lanes.

- **D13 (operator action):** fix the shared dispatcher's copilot line (T24):
  `sudo cp /usr/local/bin/agent-dispatch /usr/local/bin/agent-dispatch.bak-$(date +%F) && sudo sed -i 's|copilot -sp --yolo "\$prompt"|copilot -s -p "$prompt" --yolo|' /usr/local/bin/agent-dispatch`
- **Batch 2 (2026-11-28):** operator instructed to run batch 2 in-session; JEV escalations on T0/T1/T13
  and their reviews recorded as operator overrides, every result still passes tests, gate-push,
  independent codebuddy review and lead review before merge.

- **D11 (decided 2026-11-28):** roles are configurable, Opus preferred for the orchestrator; every
  role change passes the role check (T20); named role profiles chosen per project (T22).
- **D12 (open):** agent2mind beyond Orca: VS Code add-in, herdr, or as a CLI tool's plugin. To be
  planned in a separate session from this PRD (product shape, not loop mechanics).

- **D5 (applied 2026-11-27):** codex `gpt-6.2-sol`, agy `gemini-4-hydrogen-high` (AA ~203 tok/s,
  $7.5/M out vs argon ~95 tok/s, $20/M), qwen `Qwen3.8-Flash` (as advertised; verified), copilot
  `mai-code-2` (operator choice; live-tested; evidence vendor-reported only; stale until the scan can
  verify it, so routine work only), dsh keeps `deepseek-flash` (V4.1 Flash, AA ~184-256 tok/s vs
  v4-pro 76) but is **disabled**: DeepSeek balance -0.02 USD, API 402. The Hermes role
  (`roles.json`: deepseek/deepseek-flash) is down for the same reason until the account is topped up.
- **D6 (applied 2026-11-27):** `policy.recovery = { maxAttempts: 2, unknown: "reassign" }`.

- **D7 (decided 2026-11-27):** stay on Node, zero dependencies; no Rust. The measured slowness is
  blocking waits on child processes, not CPU. Revisit only for a measured CPU-bound hot spot, as a
  small standalone binary.
- **D8 (decided 2026-11-27):** no full-codebase review; risk-based reviews T14 and T15.
- **D9 (decided 2026-11-27):** root actions through `a2m-priv` (T16). Initial modes: restart and
  agent2mind unit reload/enable auto; journal read auto; `loginctl enable-linger`, `tailscale serve`
  and `/usr/local/bin/agent-dispatch` updates approve; everything else manual.
- **D10 (decided 2026-11-27):** karpathy-guidelines skill applies to every implementer and reviewer
  (`.agents/skills/karpathy-guidelines`, pinned).

- **D1 (decided 2026-11-27):** runtime adapters live in core agent2mind, one module per runtime.
  agent2mind-orca stays a panel and keeps "never dispatches".
- **D3 (decided 2026-11-27):** autonomous mode merges to an integration branch; merging and pushing
  `main` stay with the operator.
- **D4 (revised 2026-11-27):** this project has 10 lanes in `docs/agents/fleet.json` (the generated
  table in CLAUDE.md saying "none" is stale), so tasks are delegated, not implemented by the
  orchestrator.

## Open decisions

None. D2 was decided on 2026-12-13 (see Decisions).


## Out of scope

herdr and t3 adapters (after Orca is done); the agent2mind-orca owned panel.
