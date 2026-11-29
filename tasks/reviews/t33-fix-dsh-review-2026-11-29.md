# Independent review: T33 fix (dsh)

**Verdict: REJECT** — the S1 registration fix is incomplete. A new WorkBuddy provider is still
added without its key, and the new regression test only exercises the validation helper, not the
key save. One should-fix docs drift and four notes remain.

- Base: `2b37d3c` (old T33 head, `agent/claude/t33-workbuddy`)
- Head: `e1795b2` (`agent/claude/t33-fix`)
- Brief: `tasks/claude-t33-fix.md` on `main` (byte-identical to `tasks/claude-t33-workbuddy.md`;
  see N3)
- Policy: `AGENTS.md` "Current direction" rule 10 (karpathy-guidelines) and
  `docs/orchestration-policy.md` review rules.
- Diff: `git diff 2b37d3c e1795b2` is 14 files, +207/−21, including main's intervening brief/merge
  commits. The fix commit itself (`git show e1795b2 --stat`) is 7 files, +49/−20:
  `data/agents.json`, `src/provider-adapters.mjs`, `src/provider-vault.mjs`, `README.md`,
  `GUIDE.md`, `test/codebuddy-settings.test.mjs`, `test/providers-six.test.mjs`.
- Read-only: no implementation file was changed and no server was started (7317/7417 untouched).
  No external network was used. The only writes are these two report files.

## Summary

The two headline fixes from round 1 are partly there. The roster fix is real: the tracked
`data/agents.json` codebuddy entry now carries `flag: --model`, `modelsCmd: ["--help"]` and
`modelsParse: "supported-list"`, matches `DEFAULT_AGENTS`, and the full suite passes on a clean
worktree (1494/1494). `canBind` now canonicalizes the kind, so opencode's N1 is fixed. The
`validateProviderRegistration` shortcut also removes the old hard 400 on the add/update route.

The S1 fix does not do what the commit message and lead note say ("registration ... stores the
key"). `validateProviderRegistration` returns `accepted` for a WorkBuddy key but writes nothing.
The dashboard then calls the key route with `test:true` and no `force`; that route still calls
`testProviderCredential`, which refuses WorkBuddy before any fetch, so it returns 400 and the key
is never saved. The new test at `test/providers-six.test.mjs:261` calls
`validateProviderRegistration` for the key path (plus a separate `canBind` assertion) and never
checks the key file, so it passes while the actual flow fails. A provider can now be added, but it
is left with `validation.ok: true` and no key; the
operator sees "Provider registered, but key not saved" and must complete a second, separate
force-save path in Manage providers.

README also still contains two paragraphs that contradict the shipped behavior: codebuddy is
described as a vendor-managed CLI with no model flag (and "without passing a `--model` flag"), and
all eight catalog kinds are described as probed at `<base>/models` even though WorkBuddy is never
probed.

## Round-1 findings status

| Round-1 finding | Status |
|---|---|
| B1 — stale tracked `data/agents.json` | **fixed.** Tracked entry matches `DEFAULT_AGENTS`; the test now asserts both; `npm test` passes 1494/1494 on this clean worktree. |
| S1 — dashboard cannot register/update a WorkBuddy provider | **partially fixed.** Add/update validation no longer 400s, but the key save still does (this round's B1). |
| N1 — README/GUIDE describe CodeBuddy as a provider/vendor-locked agent | **partially fixed.** The cited lines were updated, but README:480-483 and :571 still contradict T33 (this round's S1). |
| N2 — "nothing is invented" test only checks id shape | **addressed, weakly.** Heading assertions were added, but they are vacuous when codebuddy is not installed (this round's N1). |
| opencode N1 — `canBind` does not canonicalize the kind | **fixed.** `src/provider-adapters.mjs:99` applies `canonicalKind`; a raw `kind: codebuddy` now binds, and the test asserts it. |

_This round's finding ids are its own; the status table above uses the round-1 ids._

## Findings

### B1 — blocking — a new WorkBuddy provider is still stored without its key; the S1 regression test does not exercise the key save

- File:line: `src/provider-vault.mjs:196-199` (returns `accepted` without writing the key);
  `src/server.mjs:1514-1516` (the key route still calls `testProviderCredential` and 400s without
  `force`); `public/app.js:11171-11172` (registration sends `{test:true}`, not `force:true`);
  `test/providers-six.test.mjs:261-269` (the new test calls `validateProviderRegistration` for the
  key path plus a separate `canBind` assertion, and never checks the key file).
- Concrete scenario: Dashboard → Providers → WorkBuddy → paste a key → **Register provider**.
  1. `POST /api/providers` with `validate:true` calls `validateProviderRegistration`
     (`src/server.mjs:1487`). The new branch at `src/provider-vault.mjs:196-199` sees the
     WorkBuddy kind and the key and returns
     `{ok:true, status:"accepted", detail:"Key stored ... not tested ..."}`. `addProvider` then
     writes the provider record. **No key file is written.**
  2. The client (`public/app.js:11169-11172`) then calls
     `POST /api/providers/<id>/key` with `{key, test:true}`. The route calls
     `PV.testProviderCredential` (`src/server.mjs:1514`), whose `probeUrl` throws
     `WORKBUDDY_NO_PROBE`; `testProviderCredential` converts that to `{ok:false, ...}`. Because
     `b.force !== true`, the route returns 400 at `:1515-1516` and never reaches
     `saveProviderKey` at `:1519`.
  3. The client shows `Provider registered, but key not saved: not tested: WorkBuddy/Token Plan
     keys ...` (`public/app.js:11176`). The provider exists with `validation.ok: true` but no
     `.key` file. The operator must go to Manage providers and save the key again, where the UI
     offers the `force:true` confirmation (`public/app.js:11074-11077`).
- Direct evidence (temp `stateDir`, injected `fetchImpl` that throws, never called):
  `validateProviderRegistration({id:"wb",kind:"workbuddy"}, key)` returned
  `{"ok":true,"status":"accepted",...}`; `fs.existsSync(providerKeyFile("wb"))` was `false`;
  `testProviderCredential(...)` returned `{"ok":false,"error":"not tested: WorkBuddy ..."}`;
  only `saveProviderKey("wb", key)` wrote the file. The repository test does not perform the last
  two steps, so its name "registering a WorkBuddy provider stores the key" is not true of the
  implementation.
- Why blocking: this is the exact S1 workflow the fix claims to close. The normal
  Register-provider flow still ends with a keyless provider whose validation record says
  `accepted`; a bound codebuddy agent will then export a missing/empty `CODEBUDDY_API_KEY` (or the
  CLI silently falls back to its native login), which is the failure mode S1 was meant to remove.
  The test gives false confidence because it never checks storage.
- Fix: make `testProviderCredential` return a skipped success for `workbuddy`/`codebuddy` (like the
  existing `azure-cli` branch), or have the key route skip the test for those kinds, or send
  `force:true` from the registration flow. Add a regression test that calls the validation **and**
  the key-save path and asserts `providerKeyFile(id)` exists; keep the
  "not tested against an endpoint" detail.

### S1 — should-fix — README still calls CodeBuddy a vendor-managed no-model-flag CLI and says all eight catalog kinds are probed

- File:line: `README.md:480-483` (vendor-managed/no-model-flag paragraph), `README.md:571`
  ("Eight named vendors ... probed at `<base>/models`"); contrast `README.md:192`,
  `GUIDE.md:164`, and `data/agents.json` (codebuddy `flag: "--model"`).
- Concrete scenario: An operator reads README:480-483 and concludes CodeBuddy has no model flag,
  shows a **vendor-managed** badge, and is configured only in `~/.codebuddy/settings.json`
  "without passing a `--model` flag". The roster now sets `flag: "--model"` and
  `modelsCmd: ["--help"]`; the dashboard's `vendorManaged` condition
  (`public/app.js:698`) is false on the `!a.flag` term once `a.flag` is set (the separate
  `openrouter === 'vendor'` term can still show the badge when no models are known, but the
  README's "no model flag" and "without passing `--model`" claims are wrong either way), and
  `GUIDE.md:164` says the opposite
  ("CodeBuddy takes `--model`; its ids come from `codebuddy --help`"). The same README file
  contradicts itself. Separately, README:571 says all eight catalog kinds are probed at
  `<base>/models`, while WorkBuddy is explicitly never probed
  (`src/provider-vault.mjs:196`, `src/provider-discovery.mjs:47-50`); the same paragraph at
  `:579` says it is never probed.
- Why should-fix: user-facing documentation is part of the N1 fix the lead requested and now
  directly contradicts the shipped flag and probe behavior. Not blocking because it changes no
  execution or test result.
- Fix: update 480-483 to say CodeBuddy now takes `--model`, its id list comes from
  `codebuddy --help`, and `~/.codebuddy/settings.json` supplies the current default; qualify
  571 so WorkBuddy is excluded from the "probed at `/models`" claim.

### N1 — note — the N2 heading check is vacuous when codebuddy is not installed

- File:line: `test/codebuddy-settings.test.mjs:85`.
- Concrete scenario: `seen.advertised` comes from the real `codebuddy` binary. On a machine/CI
  without codebuddy it is `[]`, so the loop over `Arguments:`, `Options:`, `Commands:`, `Usage:`
  asserts nothing; a regression to line parsing would still pass. With the installed 2.187.0
  binary here, `parseModelListing` returns 26 ids and no heading leaks, so the current parser is
  correct. The dedicated parser test at `:62` already covers the exact `Currently supported:`
  list.
- Suggestion: add a hermetic test that feeds a fixture help text through a stub binary (or directly
  through `parseModelListing`/the scan path) and asserts headings are excluded, so the regression
  guard does not depend on the host's PATH.

### N2 — note — stale test titles still describe pre-T33 behavior

- File:line: `test/providers-six.test.mjs:68` ("Qwen and CodeBuddy need real endpoints") and
  `:101` ("... all five kinds").
- Concrete scenario: the body at `:68-81` now asserts `validateProvider({kind:"workbuddy"})` and
  `{kind:"codebuddy"}` are valid **without** an endpoint, and the discovery test at `:101` covers
  five of the six catalog kinds because WorkBuddy is deliberately excluded. The titles mislead a
  future maintainer about the contract the tests protect.
- Suggestion: rename them to the current behavior ("Qwen needs a real endpoint; WorkBuddy and the
  old codebuddy kind validate bare" and "model discovery ... for the five probed kinds").

### N3 — note — the fix brief's `Files:` allowlist does not cover the files the fix changes

- File:line: `tasks/claude-t33-fix.md:16-30` (the `Files:` list on `main`).
- Concrete scenario: the fix brief on main is byte-identical to the round-1 brief and lists only
  `src/`, `public/` and test files. `e1795b2` also changes `data/agents.json`, `README.md` and
  `GUIDE.md`. The lead notes explicitly requested those fixes, so the changes are authorized in
  practice, but the recorded `Files:` scope does not match the diff. Under the review policy the
  brief is the approved scope.
- Suggestion: record the B1/N1 scope amendment in `tasks/claude-t33-fix.md` (or a new revision) so
  the brief and the diff agree.

### N4 — note — `canBind` canonicalizes the supports check but not the experimental lookup

- File:line: `src/provider-adapters.mjs:99` and `:102`.
- Concrete scenario: `canonicalKind(provider.kind)` is used for `adapter.supports`, but the
  `experimental` check still receives the raw `provider.kind`. No current adapter marks
  `workbuddy`/`codebuddy` experimental, so there is no behavior change today; a future adapter
  that marks the canonical kind experimental would not report it for a raw old-kind object.
- Suggestion: compute `const kind = canonicalKind(provider.kind)` once and use it for both checks.

## Checks performed

- Read `tasks/claude-t33-fix.md` and `tasks/claude-t33-workbuddy.md` on `main` (they are
  byte-identical), AGENTS.md "Current direction" rule 10, `.agents/skills/karpathy-guidelines/SKILL.md`,
  `docs/orchestration-policy.md` review rules, and the round-1 dsh/opencode reports and verdicts.
- Read `git diff 2b37d3c e1795b2` (14 files, +207/−21) and `git show e1795b2 --stat` (7 files,
  +49/−20), then the surrounding code: `src/provider-vault.mjs`, `src/provider-registry.mjs`,
  `src/provider-kinds.mjs`, `src/provider-adapters.mjs`, `src/provider-discovery.mjs`,
  `src/server.mjs` provider routes, `public/app.js` provider form/key flow, `test/*`, `README.md`,
  `GUIDE.md`, `data/agents.json`.
- Brief's exact verify:
  `node --test test/providers-six.test.mjs test/codebuddy-settings.test.mjs test/notices.test.mjs test/provider-credit.test.mjs`
  → **44 tests, 44 pass, 0 fail** (exit 0). Round 1 was 43/42/1; the new WorkBuddy test makes 44.
- Full suite: `node --test` (`npm test`) → **1494 tests, 1494 pass, 0 fail, 0 skipped, 0
  cancelled, 0 todo** (exit 0). This is on the clean review worktree, with the committed
  `data/agents.json`, so the round-1 roster B1 is reproducibly fixed.
- Round-1 B1 evidence (roster): `data/agents.json` codebuddy entry has `flag: "--model"`,
  `flagVerified: true`, `modelsCmd: ["--help"]`, `modelsParse: "supported-list"`; `DEFAULT_AGENTS`
  and `byId("codebuddy")` agree on all four fields; the codebuddy-settings test passes without any
  live data.
- Round-1 S1 evidence (key path): direct in-process probe with a temp `stateDir` and an injected
  `fetchImpl` that throws ("must not fetch"): `validateProviderRegistration` returned `ok:true`; no
  `providers/wb.key` file existed; `testProviderCredential` returned `ok:false` with
  `WORKBUDDY_NO_PROBE`; `saveProviderKey` wrote the file only when called directly. Read
  `src/server.mjs:1510-1522` (key route) and `public/app.js:11169-11177` (registration sends
  `test:true`, no `force`).
- opencode N1: `canBind` applies `canonicalKind` at `src/provider-adapters.mjs:99`; the
  all-adapter × all-kind test passes; only `ADAPTERS.codebuddy` lists `workbuddy`; raw
  `{kind:"codebuddy"}` now binds. The `experimental` raw-kind check is N4.
- Alias boundaries: `loadProviders`, `validateProvider`, `normalizeProvider`, `kindMeta` and
  `canonicalEndpoint` all canonicalize `codebuddy -> workbuddy`; the "existing kind:codebuddy
  provider loads as workbuddy ..." test passes with the same id, env names and no
  `CODEBUDDY_BASE_URL` when the endpoint is empty.
- No-network audit: `probeUrl` (`src/provider-vault.mjs:93`) and `endpointFor`
  (`src/provider-discovery.mjs:47-50`) still reject `workbuddy`/`codebuddy` before any
  `fetchWithAuth`; the new `validateProviderRegistration` branch returns before
  `testProviderCredential`; no WorkBuddy key is sent. The direct probe's `fetchImpl` was never
  called.
- Env/warning/logo: the bound-codebuddy test still emits only a `CODEBUDDY_API_KEY="$(cat ...)"`
  reference and no empty `CODEBUDDY_BASE_URL`; the warning is still set via `textContent`; the
  WorkBuddy SVG is unchanged and the test still passes.
- Parser: with installed codebuddy 2.187.0, `codebuddy --help` parsed to 26 ids and none of the
  four help headings leaked; the exact-list parser test passes.
- `node --check` on every changed `.mjs`/`.js` file passes; `git diff --check 2b37d3c e1795b2` is
  clean; `package.json` has no lint script (`test: node --test` only).
- Read-only check: `git status --short` is empty; only the two report files are added; no server
  on 7317/7417; no external network.

## Areas not verified

- No running dashboard/server or browser HTTP round trip (constraint: no servers on 7317/7417).
  B1 is established from a direct function-level probe plus the `src/server.mjs` and
  `public/app.js` code path, not an HTTP request.
- No real WorkBuddy key, endpoint, network probe or model discovery (constraint: no external
  network). The no-probe guard was checked with an injected `fetchImpl` that throws and was never
  called. Tencent's Token Plan terms were not fetched; the warning text is taken as stated.
- No live Apply, dispatch or `/usr/local/bin/agent-dispatch` run; the env export and flag
  composition were checked by the tests and code reading, not a live dispatch.
- `codebuddy` runtime behavior with `CODEBUDDY_API_KEY` in `-p` mode and `CODEBUDDY_BASE_URL`
  precedence was not exercised.
- The live `/home/orca/projects/agent2mind/data/agents.json` and vault were not used or modified;
  this review used the committed worktree only.
- `README.md`/`GUIDE.md` were read, not rendered; the S1/N1 docs observations are textual.
- `src/mai-decision.mjs`'s configurable provider-key read path was not exercised (unchanged by
  this fix).
- The fix brief's `Files:` scope does not formally cover `data/agents.json`/`README.md`/`GUIDE.md`
  (N3); there is no amended brief on `main` to verify against.
