# Independent review: tencent-provider (P3)

- Reviewer: `codebuddy/hy3`
- Base: `deb154d` (main), head: `f56d211`
- Scope: P1 (qwen, provider kind `workbuddy` -> `tencent`), P2 (dsh, codebuddy quota error classes), and the
  lead's follow-up rename of remaining WorkBuddy text. Against `tasks/tencent-provider.plan.json` r1 and the
  two briefs. Read-only: no implementation/test file was changed; no provider key was read; no network.
- Verdict: **accept** — no blocking finding. One should-fix (new `\b20097\b` pattern can misclassify normal
  worker output) and one note (pre-existing `billing` false-match, not a P2 regression).

## Checks performed

1. `git diff --stat/name-status deb154d f56d211` and the full implementation/test/doc diff: 23 files, all
   reviewed (provider kinds/discovery/vault/adapters/registry, catalog, icon rename, delegation, notices,
   agents, role-validate, server, tests, README/GUIDE/HANDOFF/ROUTING-LOG, plan and briefs).
2. P1 old-kind loading — `src/provider-registry.mjs:28` (`loadProviders` canonicalizes every stored row),
   `:237`/`:277` (`validateProvider`/`normalizeProvider` canonicalize), `src/provider-adapters.mjs:99`
   (`canBind` canonicalizes before the `supports` check), `src/provider-kinds.mjs:330` (`KIND_ALIASES` maps
   both `workbuddy` and `codebuddy` to `tencent`). id and key file are keyed on `provider.id`
   (`src/provider-vault.mjs:22`), bindings are keyed on provider id
   (`src/provider-registry.mjs:172-205`, `:358-408`), and `auth.envKey` is preserved
   (`src/provider-kinds.mjs:341-343`). Tests `test/providers-six.test.mjs:239-280` load stored
   `codebuddy` and `workbuddy` rows as `tencent` with id/endpoint/env name unchanged and `canBind` true.
3. P1 key-never-sent — traced all four routes:
   - vault `src/provider-vault.mjs:92` `neverProbed` covers `tencent`/`workbuddy`/`codebuddy` raw, and
     `probeUrl` (`:95-96`) refuses before any URL/fetch; `testProviderCredential` (`:139-149`) cannot reach
     `fetchWithAuth` for these kinds.
   - discovery `src/provider-discovery.mjs:47-52` throws for all three names before the fetch at `:142`;
     `deploymentListUrl` (`:67-74`) returns null for them.
   - registration `src/provider-vault.mjs:188-203` normalizes then short-circuits on `neverProbed`.
   - `/api/providers/<id>/key`, `/test`, `/discover`, `/validate` in `src/server.mjs:1442-1473`,
     `:1516-1556` all go through the above guards; `ensureProvider` (`:76-83`) returns a canonicalized
     registry provider. The injected-`fetchImpl` tests (`providers-six.test.mjs:188-204`, `:288-300`,
     `test/workbuddy-key-route.test.mjs`) confirm no fetch and mode-600 storage.
4. P1 user-visible text and icon — `grep -i workbuddy src public` at `f56d211`: 12 hits, all alias
   code, `neverProbed`/discovery cases, comments explaining the old name, and the docs URL
   `src/provider-kinds.mjs:232` that the P1 spec explicitly ordered kept unchanged. No user-facing label,
   notice, adapter note or doc line still calls the provider WorkBuddy (`label: 'Tencent (CodeBuddy)'`,
   `portalUrl` updated, `ACCOUNT_OF = { codebuddy: 'Tencent' }`). Icon is a 100% rename
   `workbuddy.svg -> tencent.svg`, `public/catalog.js:4` lists `tencent` and not `workbuddy`; the test
   asserts the new file exists and the old one is gone.
5. P2 classification — `src/delegation.mjs:653` (credits) is checked before `:655` (rate_limit); rules are
   case-insensitive and all pre-existing alternatives are intact. Direct probes at head:
   `{"error_category":"quota","error_subcategory":"quota_balance_exhausted","http_status_code":429}`
   -> `credits` (signal `quota_balance_exhausted`, so the 429 does not win); `usage exceeds frequency limit`
   -> `rate_limit`; `error 20097: month allocated quota exceeded` and `quota_token_limit` -> `credits` /
   `rate_limit` respectively; Anthropic 429 "Limit resets", OpenRouter 402 and dns error keep their
   classes (`test/delegation.test.mjs:318-339`).
6. `npm test`: **1556 pass, 0 fail, 0 skip** (lead's 1556/1556 confirmed), no servers were started on
   7317/7417.
7. False-match probes (direct `classifyFailure` calls, synthetic strings only): the real quota line and
   `frequency limit` classify correctly, but `Wrote /home/orca/builds/20097/report.json; next task starting`
   and `npm run build: 20097 files transformed` both return `credits` with signal `20097` (finding B1);
   a path containing `billing-service` also returns `credits` (finding B2, pre-existing).

## Findings

### B1 — should-fix — `src/delegation.mjs:653`

The new `\b20097\b` alternative in the credits rule matches a bare `20097` anywhere in the log tail,
including ordinary file paths and counts. `classifyFailure` scans the last 200,000 characters
(`src/delegation.mjs:661`) and checks `FAILURE_RULES` before `TASK_RULE` (`:663`, `:675`). Concrete
scenario: a reviewer worker fails because its patch broke tests, but its `.agent.log` tail contains a
normal line such as `Wrote /home/orca/builds/20097/report.json` (numeric build id). The log is classified
`credits`, so `recoveryForFailure` (`:695`) routes it to another lane with "out of credits or quota"
instead of routing the real `task` failure to the orchestrator, and `src/notices.mjs:86` emits a misleading
top-up notice. Verified directly:
`classifyFailure({log:'Wrote /home/orca/builds/20097/report.json; next task starting'})` ->
`{class:'credits', signal:'20097'}`.

Not blocking: the brief explicitly requested `\b20097\b`, and the documented real error line also contains
`month allocated quota exceeded`, which independently matches credits. Suggested fix: require an error
marker near the code (e.g. `error\s*20097` or `code\W{0,12}20097`) or drop the redundant bare-number
alternative and rely on the phrase.

### B2 — note — `src/delegation.mjs:653`

`billing` in the credits rule is **pre-existing** (present at base `deb154d`); P2 did not add it. A log line
like `Reading /home/orca/projects/billing-service/config.json` still classifies as `credits` (signal
`billing`). Recorded so the "no false match on billing/20097 in a path" check is complete; it is not a
P2 regression and is not a reason to reject.

## Areas not verified

- No live key probe, network call, or provider key read (task constraints); key-safety is verified by
  source tracing and tests that inject a throwing `fetchImpl`, not against a real endpoint.
- No dashboard/UI run and no server on 7317/7417; icon rendering and the Tencent form warning were checked
  from source, file existence and assertions, not in a browser.
- No real `~/.codebuddy/logs` file was read; P2 classification was checked against the literal line quoted
  in the brief plus synthetic strings only.
- `/api/providers/*` routes were not exercised live; behavior is inferred from `src/server.mjs` and the
  existing key-route test.
- Tencent's current Token Plan terms, the `codebuddy.ai/profile/plans-usage` portal and the legacy
  `workbuddy.ai` docs host were not checked externally (no external network).
