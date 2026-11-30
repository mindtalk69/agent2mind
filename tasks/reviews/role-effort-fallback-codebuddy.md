# RV2 — independent review of role-effort-fallback r8 (R1a–R6)

Reviewer: codebuddy/hy3. Reviewed diff: `git diff 4e51eba 0d7d44e` (23 files, 1945 insertions / 101 deletions). Guidance: plan `tasks/role-effort-fallback.plan.json` rev 8, evidence `tasks/role-effort-fallback.R0.md`, AGENTS.md "Current direction" and `.agents/skills/karpathy-guidelines/SKILL.md`. No other reviewer's report was read.

## Verdict

accept — no blocking findings. The high-impact paths (config writes, effort/fallback validation, decision deployment walk, reviewer fallback order, Settings picker) match the plan and R0 evidence, and the full suite is green. Four nonblocking findings are recorded below.

## Checks

- `git diff --stat 4e51eba 0d7d44e` — 23 files, 1945 insertions, 101 deletions; `git diff --name-only` count 23.
- `npm test` — 1541 tests, 1541 pass, 0 fail, 0 skipped (48.8 s). Matches the lead result at head.
- Focused suites: role-config 9/9, role-capabilities 4/4, role-apply 8/8, mai-decision 9/9, review-gate 57/57, role-validate 4/4, roles-routes 11/11, roles-ui 40/40; all 0 fail.
- `node --check` on the nine changed JS modules (`src/role-config.mjs`, `src/role-capabilities.mjs`, `src/role-validate.mjs`, `src/role-apply.mjs`, `src/mai-decision.mjs`, `src/assessor.mjs`, `src/review-gate.mjs`, `src/server.mjs`, `public/roles.js`) — all OK.
- Traced `fallbackList` dedupe/primary/MAX_FALLBACK=3 and provider-less resolution through `normalizeRole` and `roleConfig`; legacy string entries resolve against the role provider, and `roleConfig` re-normalizes against the effective primary.
- Compared `roleCapabilities` against R0: Claude Code `low/medium/high/xhigh`, Hermes DeepSeek `none/low/medium/high/max` with reasons elsewhere, JEV fixed fallback, other roles model fallback; the route `GET /api/roles/capabilities` is behind the existing token gate (400 unknown role, 401 without token tested).
- Verified `validateRoleAssignment` rejects non-Anthropic orchestrator primaries and fallbacks, rejects effort outside the runtime list, rejects unregistered fallback providers/models, and that `/api/roles/apply` validates request values with saved role values as the fallback source before writing.
- Traced `assessMai`: primary deployment from role config (`Decision-1.1` sent as `decision-1.1`), role timeout, cross-provider fallback entries skipped, retry only on `http_error`/`api_error`, no key means no retry, and one `recordModelUse` line per fallback attempt with no key/body in the log. `assessor.withMsRole` supplies the role unless the caller passes one.
- Traced `reviewersFor`: primary lane first, then fallback entries in order, with the implementer lane excluded before `pickReviewers`.
- Traced the Settings picker: no free-text effort/fallback, reason text when effort is null, fixed JEV fallback read-only, provider/model changes refetch capabilities with a sequence guard, and `cfg()` preserves stored effort and fallback while capabilities have not answered.
- Isolated reproductions used a temp HOME under `/tmp`; nothing was written to the real `~/.claude`, `~/.hermes`, provider vault, or any implementation/test file.

## Findings

### S1 — Hermes fallback rewrite can orphan list lines and append a second top-level key when the existing YAML list has a blank line (should-fix)

`src/role-apply.mjs:113-125` drops only lines that match `^(\s+\S|-)` while `inFallback` is set; a blank line inside an existing `fallback_providers` list clears the flag, so the rest of the old list is kept verbatim while a fresh `fallback_providers:` key is appended at EOF. Reproduced with a temp config containing two entries separated by a blank line: after applying one fallback, the output had an orphaned `  - provider: "openrouter"` sequence outside any mapping key (invalid YAML for Hermes to parse) plus the new key at the end, while `readHermesModel` reported only the new entry. A config.yaml edited by hand or written with blank lines between fallback entries is therefore at risk of failing to load on the next Hermes start. Keeping all lines from the closing top-level key (or parsing and rewriting the YAML block) avoids it.

### N1 — Capabilities sequence guard is reset by `renderPanels`, so a late response from a previous render can pass the guard (note)

`public/roles.js:540`, `public/roles.js:548`, `public/roles.js:579-581`. The guard increments a per-role counter, but `renderPanels()` replaces `capsReqSeq` with `{}` and issues a fresh request for every role, so both the in-flight request from the old render and the first request of the new render carry sequence 1. If the stale request resolves after the fresh one, `seq !== capsReqSeq[id]` is false and the stale effort list/fallback kind overwrites the current one. Scenario: change a provider (slow capabilities request), click Discard or complete a Save that re-renders, and let the earlier request land last — the card can show the wrong effort select or fallback picker until another change triggers a refetch. The server's validation prevents an actually unsupported effort from being applied, so this is a UI correctness issue rather than a config-write failure. Carrying a render generation id in the guard would close it.

### N2 — Malformed 200 responses are classified as `api_error` and retried across fallback deployments (note)

`src/mai-decision.mjs:13`, `src/mai-decision.mjs:32-34`, `src/mai-decision.mjs:60-65`. `request()` folds any fetch throw and any `response.json()` parse failure into `api_error`, which is in `RETRYABLE`; a 200 response with a broken schema therefore walks every fallback deployment, and a fallback that happens to answer can mask the regression. This follows the plan's literal "retry on http_error or api_error" rule (and `no_api_key` is correctly not retried), so it is not blocking; distinguishing parse failures would make the retry signal more precise.

### N3 — DeepSeek effort detection is broader than the R0 evidence (note)

`src/role-capabilities.mjs:13-15` treats any `deepseek-v*` model other than `deepseek-v3*` as effort-capable, whereas R0 records effort for `deepseek-flash` and `deepseek-v4+` only. A model named `deepseek-v2` would be offered an effort select that Hermes ignores. Today's `deepseek` provider catalog lists only `deepseek-flash` and `deepseek-v4-pro`, and Apply-side validation rejects uncatalogued models, so there is no current runtime impact; restricting the version check to v4 and above would align the module with R0.

## Unverified

- No live `applyRole` was run against the machine's real `~/.claude/settings.json` or `~/.hermes/config.yaml`; writes were exercised through the repository's temp-HOME tests and temp fixtures only.
- No browser session: the Settings picker was assessed through `test/roles-ui.test.mjs`'s DOM harness and source reading, not a real browser with network latency or a real `<details>`/native select interaction.
- Real Hermes YAML parser behavior on the S1 malformed output was not executed (the Hermes runtime itself is outside this checkout).
- Azure deployment names other than the documented `Decision-1.1` / `decision-1.1` casing were not tested against the live endpoint.
- The paired reviewer gate (`consistent()` / `readVerdicts()`) was not exercised end-to-end; the report/verdict pair was checked with `parseVerdict` and `consistent()` directly.
