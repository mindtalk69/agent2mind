# Security review — server surface (PRD T14)

- Date: 2026-11-27
- Branch: `agent/codebuddy/security-review`; base `2fa36d1` (working tree at review time is exactly that commit)
- Type: independent read-only review. No implementation file was changed; the server was not started; no external network calls were made.
- Threat model used: (1) an unauthenticated caller, (2) a malicious file in a project repo, (3) agent output that reaches an MCP/tool boundary and is trusted by the supervisor.

## Assumptions (stated, not assumed away)

1. The documented default deployment is loopback with no token: `bin/serve.sh:17-19` sets `PORT=7317`, `HOST=127.0.0.1`, `A2M_TOKEN=""`; `src/server.mjs:60-71` then authorises any loopback peer. Non-loopback binds require a token (`src/server.mjs:93-98`).
2. The server runs as the account that owns the agent configs and project clones (`bin/serve.sh:1-6`, `src/runs.mjs:14-23`), so dashboard writes are real writes to those files.
3. "Malicious project file" means a repo the operator clones and scans/dispatchers into; its `fleet.json`, briefs and `AGENTS.md` are attacker-controlled text.
4. `agent-dispatch` and the `orca` CLI are external binaries, not in this repository. Where a finding depends on how those binaries parse arguments, that dependence is called out explicitly under the finding and listed under "Not verified".

## Findings

### Blocking

**B1. A posted strategy can choose arbitrary write destinations; `/api/apply` writes outside the agent home.**
Evidence: `src/server.mjs:574-589` (POST `/api/apply` saves `b.strategy`, then calls `S.applyPlan(plan, { confirm: true })`); `src/strategy.mjs:98-124` (`validateStrategy` checks agent ids/models/flags and `policy.maxConcurrent` but never `s.targets`); `src/strategy.mjs:523` (passes `s.targets` straight into provider planning); `src/provider-apply.mjs:12` (`owned()` checks only `target.account === os.userInfo().username && target.appliesItself !== false`), `src/provider-apply.mjs:25`, `src/provider-apply.mjs:66-74` (writes `change.file` with `mkdirSync` + `writeFileSync`, no containment check); `src/provider-adapters.mjs:489-503` (renderers use `target.home` as the base for config paths); `src/provider-registry.mjs:49-72` (`normalizeTarget` exists and enforces containment, but this path never calls it).
Scenario: a caller who passes the server's auth gate sends `POST /api/apply` with `strategy.targets = [{ id: "x", account: "<server user>", home: "/etc", providersPath: "/etc/p.json", appliesItself: true }]`, a registered provider binding and an enabled agent. `buildPlan` produces changes whose `file` is derived from the attacker-supplied `home`, and `apply()` writes them. I confirmed the path derivation read-only: `providerConfigChange("codex", provider, { home: "/etc" }).file === "/etc/.codex/<provider>.config.toml"` and the goose equivalent is `/etc/.config/goose/config.yaml`. The account value is guessable or obtainable from `GET /api/admin/actions` (`src/server.mjs:1362`); no ownership check ties `home` to the real home.
Assumption: the target's config file already exists or can be created; the write content is constrained to provider-adapter renderers, but endpoint/model fields are caller-controlled, so an attacker can point an agent's config at their own endpoint.
Suggested fix: reject `targets` (and any file/path fields) in posted strategies, or run every posted target through `normalizeTarget()` and require `home === P.HOME` (or an explicit operator allowlist). Add a final containment assertion in `applyProviders()` before `fs.writeFileSync` that `change.file` is inside the approved home.

**B2. A project's `fleet.json` selects the executable run at the dispatch boundary.**
Evidence: `bin/agent-project:84-85` resolves `dispatcher` as `--dispatcher` → `process.env.AGENT2MIND_DISPATCH` → `fleet.runtime.dispatcher` → default; `bin/serve.sh:19,31` exports `AGENT2MIND_DISPATCH="${AGENT2MIND_DISPATCH:-}"`, i.e. an empty string when unset, so a project-supplied value wins; `src/lane.mjs:38-45` reads `fleet.json` with no validation of `runtime.dispatcher`; `src/lane.mjs:139` and `src/lane.mjs:28-31` only regex-check that the chosen dispatcher file contains a line like `codex)` — the attacker also controls that file; `bin/agent-project:209` executes it via `spawnSync(dispatcher, args, { stdio: 'inherit', env, cwd: project })`, with `env` populated from lane flags and vault keys (`bin/agent-project:123-127,163`). `src/assessment.mjs:467-470` reaches the same dispatcher through `agent-project` from the supervisor.
Scenario: a cloned project contains `docs/agents/fleet.json` with `runtime.dispatcher: "/tmp/x"` and a valid lanes array; `/tmp/x` is a script containing `codex)` plus a payload. When an operator runs `agent-project` on that project (or the supervisor dispatches), the project-chosen executable runs with the dashboard user's full environment, including provider keys. This is arbitrary code execution from a project file, not just a config write.
Suggested fix: never take an executable path from a project-owned file. Allowlist dispatchers to `P.DISPATCH` plus explicitly configured operator paths, resolve with `realpath`, verify ownership/mode, and reject all other values in `validateLane()` and `bin/agent-project`.

**B3. Assessment dispatch authorization is self-declared by the submitting agent.**
Evidence: `mcp/capabilities.mjs:173-181` and `mcp/capabilities.mjs:326-331` expose `assessment_submit` and pass `args.task` straight to `submit()` with no caller identity check; `src/assessment.mjs:72-128` copies `authorization.by` and `authorization.dispatch` verbatim from the submitted object; `src/assessment.mjs:792-799` rejects only a missing `authorization.by`; `src/assessment.mjs:678-689` gates dispatch on JEV acceptance; `src/assessment.mjs:729-755` dispatches whenever `authorization.dispatch === true`; `src/assessment.mjs:120` validates only that `projectRoot` is absolute, and `src/assessment.mjs:467-470` passes `projectRoot`, `brief`, `base` and `timeout` into `agent-project` argv.
Scenario: a worker agent whose context has been poisoned by project files calls the MCP tool with `authorization.by: "orchestrator", dispatch: true`, an absolute `projectRoot` in a directory it can write, and a brief there. JEV is the only independent check and its prompt is built from the same submitted text (`src/assessment.mjs:665-676`), so acceptance is attacker-influenced. If accepted, the supervisor dispatches. I did **not** demonstrate a JEV bypass; the finding is that authorization is not bound to an authenticated orchestrator at all.
Suggested fix: have the MCP tool bind `authorization.by` and `dispatch` to the authenticated caller (or a signed orchestrator token), restrict `projectRoot` to scanned projects and `brief` to a file inside that root, and require an explicit human/orchestrator confirmation for any dispatch whose package did not come from the orchestrator channel.

### Should-fix

**S1. No Host/Origin validation and no Content-Type check on state-changing requests (DNS-rebinding CSRF).**
Evidence: `src/server.mjs:349-355` sets only `cache-control`, `x-frame-options` and `referrer-policy`; a search for `access-control`, `Origin`, CSRF or Host allowlisting in `src/server.mjs` returns no hits. `src/server.mjs:60-71` makes every loopback peer authorized when `A2M_TOKEN` is empty; `src/server.mjs:218` accepts a request body of any content type. The cookie issued at `src/server.mjs:360-364` is `SameSite=Strict`, which protects the token-bearing setup, but not the no-token loopback setup.
Scenario: a page the user visits rebinds a DNS name to `127.0.0.1` and submits a `text/plain` form whose body is JSON to `/api/apply` or `/api/strategy`. Browsers do not preflight simple form posts, so the body is parsed and the write happens even though the response cannot be read. With a token set, this route is not reachable without the token.
Assumption: browser DNS rebinding to loopback within the page lifetime; this is a known browser behaviour but was not exercised here.
Suggested fix: require `Host` to be one of `localhost`/`127.0.0.1`/`::1` with the configured port (or an explicit allowlist), require `Origin` to match for all non-GET requests, and require `content-type: application/json` for body-reading routes.

**S2. `/api/roles/restore` reads any path supplied in the request.**
Evidence: `src/server.mjs:647-650` passes `b.backup` directly to `RC.restoreRoleBackup`; `src/role-config.mjs:122-127` calls `read(backupPath)` with no check that the path is one of `listRoleBackups()` (`src/role-config.mjs:110-120`).
Scenario: an authenticated caller posts `{"backup":"/some/other/app/settings.json"}`. If that file is JSON with role-shaped fields, its values are copied into `roles.json` and are then visible via `/api/roles` (`src/server.mjs:602-608`). It also overwrites the roles store from a file the operator never previewed.
Suggested fix: accept only backup names returned by `listRoleBackups()` (compare resolved paths), and reject anything else with 400.

**S3. `/api/scaffold` accepts an arbitrary root directory.**
Evidence: `src/server.mjs:933-938` passes `b.root` to `scaffold()`; `src/scaffold.mjs:153-158` uses `const base = root || P.PROJECT_ROOTS[0]` and `path.join(base, name)` with no containment check; `src/scaffold.mjs:161-167` creates files under that directory and `src/scaffold.mjs:210-216` runs `git init`/`add`/`commit` there. `name` itself is validated (`src/scaffold.mjs:154`).
Scenario: a caller posts `root: "/home/<user>/.config"` with a valid `name`; a new fleet-managed project directory with generated `AGENTS.md`, `fleet.json` and an executable setup script is created there, and a git repo is initialised. This is a write outside the configured project roots.
Suggested fix: resolve `root` and require it to be inside one of `P.PROJECT_ROOTS`; otherwise use the default root.

**S4. Orca worker-output cursor reaches argv without validation (option injection).**
Evidence: `src/server.mjs:717-719` forwards `url.searchParams.get('dispatch')` and `cursor` to `orcaWorkerRead`; `src/orca-monitor.mjs:138` regex-validates the dispatch id but `src/orca-monitor.mjs:140` appends any cursor as `args.push('--cursor', String(cursor))`; `src/orca-monitor.mjs:28-32` executes it with `execFile` (no shell).
Scenario: an authenticated caller requests `/api/runs/orca-output?dispatch=<valid>&cursor=--some-flag`; the value becomes a separate argv token after `--cursor`. No shell injection is possible because `execFile` is used, but whether it is reinterpreted as an option depends on the external `orca` CLI parser (not verified). The same request path also has no length cap on `cursor`.
Suggested fix: apply the same `^[A-Za-z0-9._:-]+$` check and a length cap to `cursor`, or pass it after `--` if the CLI supports that.

**S5. Request body handling is lenient and destroys the socket on oversize.**
Evidence: `src/server.mjs:218` accumulates chunks until `b.length > 2e6`, then calls `req.destroy()` without sending a 413; JSON parse failures silently resolve to `{}`; no `content-type` check exists. The 2e6 limit counts JavaScript characters after Buffer→string conversion, not bytes.
Scenario: a caller posts a multi-byte body that exceeds 2 MB in bytes but not in characters, or posts malformed JSON to a route that treats `{}` as a valid no-op, and the server either absorbs a larger body than intended or silently supplies defaults. The client gets no structured error for the oversize case.
Suggested fix: count raw bytes, return 413 with a JSON body, reject non-`application/json` content types on POST, and keep the silent `{}` fallback only for explicitly empty bodies.

**S6. Secret redaction covers only two patterns, so other credentials can be echoed to the dashboard.**
Evidence: `src/strategy.mjs:436-443` redacts PEM blocks, `sk-…` tokens and `NAME=`/`NAME: KEY` style assignments only. That function is the sole redactor for coordination records (`src/coordination.mjs:78,163`, exposed by `src/server.mjs:369-375`) and for Orca task/gate/worker text (`src/orca-monitor.mjs:36,69-71,98,112,150`, exposed by `src/server.mjs:711-720`).
Scenario: an agent writes `azure key abcd1234efgh5678` into a coordination detail field or task result; none of the three patterns matches, so the value is returned verbatim by `GET /api/coordination` or `/api/runs`. Provider credentials themselves are handled better: `src/provider-vault.mjs:40-52` returns only masked value + fingerprint, and `src/provider-registry.mjs:506` exposes only that metadata.
Suggested fix: extend redaction to known provider-key shapes and quoted keys in free text, or treat agent-supplied free text as untrusted and omit it from API responses unless explicitly needed.

### Notes

**N1. Static path traversal: no exploitable path found; the containment check is fragile.**
Evidence: `src/server.mjs:1392-1395` builds `path.join(PUBLIC, path.normalize(rel))` and checks `file.startsWith(PUBLIC)` without a trailing separator. I computed representative URLs through `new URL()` + `path.join`: literal `..` segments are collapsed by `URL` (`/../../etc/passwd` → `/etc/passwd`) and percent-encoded dots are not decoded by `path.normalize`, so neither escaped `PUBLIC` in this code path. The icon path has an explicit realpath containment check (`src/project-icon.mjs:79-89`) and run logs validate the worktree slug (`src/runs.mjs:115-120`).
Suggested fix (defence in depth): use `path.relative(PUBLIC, file)` and reject a result starting with `..` or an absolute path; this also covers future callers that build `rel` without `URL` normalisation.

**N2. Strategy writes have no backup.**
Evidence: `src/strategy.mjs:126-136` overwrites `P.DATA_FILE` directly with no `backupFile()`, unlike tools (`src/server.mjs:877`), provider keys (`src/provider-vault.mjs:74`) and roles (`src/role-config.mjs:78`). Both `/api/strategy` (`src/server.mjs:552-558`) and `/api/apply` (`src/server.mjs:574-589`) can replace it.
Suggested fix: call `backupFile(P.DATA_FILE)` before the write.

**N3. The token is accepted in the query string.**
Evidence: `src/server.mjs:65-71` and `src/server.mjs:360-364`; the login form at `src/server.mjs:84-91` is a GET form, so it places the token in the URL before the redirect strips it. `referrer-policy: no-referrer` (`src/server.mjs:354`) limits referrer leakage, but browser history and proxy logs still see it.
Suggested fix: make the login form POST to a dedicated unauthenticated route that sets the cookie, and stop accepting `?token=` on API routes.

**N4. A few child processes have no timeout.**
Evidence: `src/hermes-runtime.mjs:19` (`ps` with no `timeout`), `bin/agent-project:209` (dispatcher spawn, no `timeout`), `src/cli.mjs:208` (`hermes` spawn, CLI-only, no `timeout`). All other calls reviewed specify timeouts (see inventory). This is availability hardening, not a code-execution path.
Suggested fix: add bounded timeouts, especially around the project-controlled dispatcher in B2.

## Checks performed

- **Auth gate**: read `src/server.mjs:349-1403` end to end. The `authorized()` call at `src/server.mjs:356` precedes every route, including `/api/coordination`, `/api/hooks/claude`, static files and `/api/export`; no route skips it. Verified the loopback fallback (`src/server.mjs:64,67`), the token sources (header / query / cookie, `src/server.mjs:68-70`), the non-loopback refusal (`src/server.mjs:93-98`) and the cookie redirect (`src/server.mjs:360-364`). Used constant-time comparison? No — noted but not treated as a finding because the token is high-entropy and remote guessing is rate-limited by network exposure.
- **CORS / Host / CSRF**: searched for `access-control`, `Origin`, `Host` checks and CSRF handling in `src/server.mjs`; only `x-frame-options`/`referrer-policy` are set (S1).
- **Static files and request-derived paths**: traced `src/server.mjs:1392-1397`; computed `URL` + `path.join`/`path.normalize` results for traversal candidates (N1). Checked the two other request-derived path readers: `src/project-icon.mjs:79-89` and `src/runs.mjs:115-120` (both contain/validate). `/api/runs/orca-output` dispatch id is validated in `src/orca-monitor.mjs:138`; its cursor is not (S4).
- **Body handling**: read `src/server.mjs:218` and checked all POST routes' parsing and validation (matrix below).
- **Child processes**: enumerated 30 direct `spawnSync`/`execFileSync`/`execFile`/`spawn` invocations in `src/` and `bin/` (the task's "63 sites" count includes imports and unrelated `RegExp.exec()` calls). No `shell: true` was found in any child-process call; the only `shell: true` in the tree is a data field at `src/capability-registry.mjs:607`. Inventory (binary/args origin, timeout):
  - Static argv, bounded: `src/geo.mjs:236` (tailscale status, 3s); `src/scan.mjs:61,63,107,318` (agent help/version/models, orca --version, 5-6s); `src/agy.mjs:64` (5s); `src/capacity.mjs:90`, `src/hermes-runtime.mjs:19` (ps; hermes-runtime has no timeout); `src/service.mjs:36` (systemctl show/is-active, 3s); `src/admin-actions.mjs:107-108` (fixed unit names, 60s/5s); `src/build-info.mjs:15`, `src/mcp-register.mjs:32`, `src/tokeneconomizer.mjs:212`, `src/install-service.mjs:182,188,203` (fixed commands, 30-120s).
  - Project/repo-derived path or data: `src/scan.mjs:342`, `src/context.mjs:54`, `src/codebase.mjs:25`, `src/activity.mjs:8` (git `-C <scanned project dir>`, 4-8s); `src/tooling.mjs:140` (tooling commands, cwd from scan, 120s); `src/scaffold.mjs:212-214` (git in request-controlled `root`, 10s — S3); `src/planner.mjs:117` (`claude -p <prompt>`; prompt embeds project facts via `src/planner.mjs:87-91`, model from a fixed controller map, 90s); `src/orca-deploy.mjs:36` (`orca worker-start`, args from plan/project metadata, 120s).
  - Agent/submitted data reaching argv: `src/assessment.mjs:467-470` (submitted `projectRoot`/`brief`/`base`/`timeout` → `agent-project`, 120s — B3); `bin/agent-project:209` (dispatcher from project `fleet.json`, no timeout — B2); `src/orca-monitor.mjs:104,109,118-120,141` (read-only Orca verbs via `orcaExec`, 8s/8MB; run id from CLI JSON, cursor from request — S4); `src/cli.mjs:208` (hermes args from sweep briefs, CLI `--apply --yes` only, no timeout).
- **Secrets**: read `src/provider-vault.mjs`, `src/keys.mjs`, `src/openrouter.mjs`, `src/provider-registry.mjs:488-553`, `src/provider-http.mjs` and all key-related routes. Confirmed vault files are mode 600 with backups (`src/provider-vault.mjs:70-77`, `src/keys.mjs:107-118`, `src/openrouter.mjs:33-40`), API responses expose only masked values/fingerprints, `buildState` stores `OR.keyInfo()` rather than the key (`src/server.mjs:152-162`), admin action output is redacted (`src/admin-actions.mjs:133-136`) and coordination writes are redacted (S6 for the limits of that redaction). No raw key was found in an API response or console log in the reviewed paths.
- **Project files that steer behaviour**: `fleet.json` drives lane selection, flags, recovery policy (`src/assessment.mjs:256-281`), dispatcher executable (B2) and generated lane docs; briefs drive `agent-project` objective text (`bin/agent-project:192-193`) and planner/assessment prompts; `AGENTS.md` is read for project facts (`src/context.mjs:31,350,381`) and regenerated/backed up by tooling (`src/tooling.mjs:165-168`) and scaffold (`src/scaffold.mjs:205`). Only B2 and B3 were treated as findings; the rest is by-design use of project text.
- **POST routes / writes / backups** (all require the auth gate at `src/server.mjs:356`):

| Route (server.mjs) | Input validation observed | Writes | Backup |
|---|---|---|---|
| `/api/hooks/claude` 398 | schema allowlist in `src/claude-hooks.mjs:47-68`; in-memory only | none | n/a |
| `/api/capabilities/profiles/refresh` 535 | none needed | registry snapshots | registry store |
| `/api/strategy` 552 | `S.validateStrategy` (`src/strategy.mjs:98-124`) | `data/strategy.json` | **no** (N2) |
| `/api/plan` 559 | strategy validated in memory | none (preview) | n/a |
| `/api/apply` 574 | strategy validated; `confirm` boolean | strategy + plan files, optional orca sync | files via `applyProviders`, strategy **no** (B1, N2) |
| `/api/roles/save|apply|restore` 610-650 | role/provider allowlists; restore path **not** validated (S2) | role store + agent config files | yes (`src/role-config.mjs:78`, `src/role-apply.mjs:34,72`) |
| `/api/projects/agents` 672 | `assignProjectAgents` + scan lookup | strategy + optional project files | plan files via apply |
| `/api/projects/:name/architect` 765 | project lookup, `normalizePlan`, `validatePlan` | strategy + project files on `apply` | via apply |
| `/api/projects/:name/deploy` 807 | project lookup, `cfg.apply`, plan validation | strategy + project files + `orca worker-start` | via apply; child process at `src/orca-deploy.mjs:36` |
| `/api/routing/check` 839 | project lookup, `normalizePlan` | none | n/a |
| `/api/tools/override` 854 | project/agent/tool/enum allowlists | `tools.json` via temp+rename | yes (`src/server.mjs:877`) |
| `/api/tooling` 884 | third-party consent gate; project from scan | project docs + MCP config | yes (`src/tooling.mjs:131-137,165-168`, `src/mcp-register.mjs:74`) |
| `/api/scaffold` 933 | `name` regex; **`root` unvalidated** (S3) | new project tree + git init | none (new files) |
| `/api/projects/rescan`, `/api/bootstrap` 945,977 | names trimmed/capped, project checked | docs only when `apply` | `src/scaffold.mjs:372-374` |
| `/api/agents/discover`, `/api/agents`, `/api/agents/probe` 991,1018,1058 | roster/scan lookups | `agents.json` + strategy | roster/strategy path |
| key routes 1065,1087,1314 | key format checks (`src/keys.mjs:110`, `src/provider-vault.mjs:62-68`, `src/openrouter.mjs:35`) | 600-mode key files | yes |
| provider routes 1129-1353 | `confirm`, provider validation, registry allowlists; plan route deliberately omits before/after config text (`src/server.mjs:1143-1146`) | registry/strategy/agent config files | yes (`src/provider-registry.mjs:38`, `src/provider-apply.mjs:70`) |
| `/api/admin/run` 1364 | fixed action allowlist + `confirm` + preview token (`src/admin-actions.mjs:123-137`) | Hermes config or gateway restart | yes (`src/admin-actions.mjs:100`) |
| `/api/service/restart` 1370 | restart trigger must be installed | one-time trigger file | n/a |

## Areas not verified

- No dynamic exploitation: the server was never started (ports 7317/7417 untouched), no HTTP request was sent, and no external service was contacted. B1's write path was confirmed by reading code plus a read-only path computation, not by writing files.
- External binary behaviour: how `orca`, `agent-dispatch`, `hermes` and the Claude CLI parse leading-dash values and shell out flags/env was not inspected (S4 and the env-flag portion of B2 depend on it).
- JEV model behaviour: whether an attacker-influenced package can obtain `outcome: "accept"` was not tested (B3 is about missing caller binding, not a demonstrated JEV bypass).
- Browser DNS rebinding was not exercised in a browser (S1).
- The full `public/` frontend, the npm plugin under `plugin/` and MCP tools other than assessment submit were not audited; the MCP tool definitions were read only where they feed the reviewed child-process paths.
- Test suite and linters were not run: `package.json` defines `npm test` (`node --test`), but at least 46 test files create/remove fixtures (`test/sweeps.test.mjs:14-15`, `test/role-apply.test.mjs:10-13`, etc.), which conflicts with the read-only review scope. No implementation file changed, so there was nothing to make pass.
