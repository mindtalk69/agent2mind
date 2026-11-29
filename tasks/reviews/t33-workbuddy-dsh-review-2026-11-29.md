# Independent review: T33 WorkBuddy (dsh)

**Verdict: REJECT** — one blocking test failure, one should-fix registration gap, two notes.

- Base: `3283554` (main)
- Head: `2b37d3c` (`agent/claude/t33-workbuddy`)
- Brief: `tasks/claude-t33-workbuddy.md` on `main`; AGENTS.md "Current direction" rule 10
  (karpathy-guidelines)
- Diff: `git diff 3283554 2b37d3c` is 2 commits, 15 files, 183 insertions / 51 deletions
  (`src/agents.mjs`, `src/notices.mjs`, `src/provider-adapters.mjs`,
  `src/provider-discovery.mjs`, `src/provider-kinds.mjs`, `src/provider-registry.mjs`,
  `src/provider-vault.mjs`, `src/scan.mjs`, `public/app.js`, `public/catalog.js`,
  `public/icons/providers/workbuddy.svg`, plus four tests). `data/agents.json` is **not**
  in the diff.
- Read-only review: no implementation file was changed and no server was started (7317/7417
  untouched). The only writes are these two report files.

## Summary

The provider rename is largely correct: the five alias boundaries named in the lead notes all
canonicalize `codebuddy -> workbuddy`, an old `kind: codebuddy` entry keeps its id/key/binding,
the WorkBuddy path is fenced off from model discovery and live probes before `fetchWithAuth`,
the codebuddy adapter is the only adapter that accepts `workbuddy`, env exports are key
references with no empty `CODEBUDDY_BASE_URL`, the SVG is inert, the warning is written with
`textContent`, `parseModelListing('supported-list')` only reads the CLI's own list, and the
codebuddy env flags still carry `--dangerously-skip-permissions`.

The review rejects on one blocking issue and records one should-fix. First, the branch's
committed roster data is stale, so its own changed test fails in a fresh worktree (`npm test`
1492/1493); the implementer's 1493/1493 is only reproducible on the live checkout whose
`data/agents.json` was updated outside the diff. Second, the dashboard's provider form always
validates before saving, and the new no-probe guard makes WorkBuddy validation fail, so the
form cannot register/update a WorkBuddy provider; the key-save path only works after an
"unverified" confirmation or a CLI edit.

## Findings

### B1 — blocking — the branch's own test fails on the committed `data/agents.json`

- File:line: `test/codebuddy-settings.test.mjs:58` (assertion);
  root cause `data/agents.json:97`.
- Concrete scenario: in this worktree at `2b37d3c`,
  `node --test test/codebuddy-settings.test.mjs` reports `not ok 3 - codebuddy takes --model
  and reads its model list from --help`, because `byId('codebuddy').flag` is `''` instead of
  `--model`. `src/agents.mjs:40-47` loads `data/agents.json` before `DEFAULT_AGENTS`, and the
  branch's tracked file still has the old entry (`"flag": ""`, no `modelsCmd`, no
  `modelsParse`). `npm test` gives 1493 tests, 1492 pass, 1 fail. With
  `AGENT2MIND_DATA=$(mktemp -d)` (no data file; `load()` seeds `DEFAULT_AGENTS`) the same test
  passes 6/6, which isolates the failure to the stale tracked data file.
- Live-vs-repo note: the live checkout's
  `/home/orca/projects/agent2mind/data/agents.json` has `flag: "--model"`,
  `flagVerified: true`, `modelsCmd: ["--help"]` and `modelsParse: "supported-list"`; it matches
  `src/agents.mjs` `DEFAULT_AGENTS` on those functional fields (the live `orNote` wording
  differs). The branch's **committed** `data/agents.json` disagrees with both. The live file is
  an out-of-diff, uncommitted operator edit with a backup; a fresh worktree/CI does not get it.
- Why blocking: the brief's "How to verify" and `npm test` do not pass on the branch, and the
  implementer's reported 1493/1493 is not reproducible from the commit.
- Fix: commit the roster update (with the existing backup) or make the test hermetic — point
  `AGENT2MIND_DATA` at a temporary directory (or assert against a seeded `DEFAULT_AGENTS`) so
  the test does not depend on the operator's live `data/agents.json`.

### S1 — should-fix — the dashboard cannot register/update a WorkBuddy provider

- File:line: `src/provider-vault.mjs:194` (validation treats no-probe as invalid);
  form sends `validate:true` at `public/app.js:11162-11163`.
- Concrete scenario: Dashboard → Providers → WorkBuddy → paste a key → **Register provider**.
  The submit sends `POST /api/providers` with `validate:true`; the server calls
  `validateProviderRegistration` (`src/server.mjs:1486-1488`), which calls
  `testProviderCredential`; `probeUrl` throws `WORKBUDDY_NO_PROBE`
  (`src/provider-vault.mjs:93`), which `testProviderCredential` converts to
  `{ ok:false, error: ... }` (`:141`) and `validateProviderRegistration` returns as
  `ok:false` (`:194-197`). The server then returns 400 and the provider is never added.
  A direct call with `{ id: "wb", kind: "workbuddy", auth: { mode: "api-key" } }`,
  a key, and a `fetchImpl` that throws `MUST NOT FETCH` returned
  `{ ok: false, detail: "not tested: WorkBuddy/Token Plan keys may only be used inside ..." }`
  and did not fetch. The add/update route has no `force` or "save unverified" path. The key
  save route is better: on a failed test the UI offers a confirmation and retries with
  `force:true` (`public/app.js:11074-11077`), so an already-registered provider's key can be
  stored; but a new WorkBuddy provider cannot be registered from the dashboard at all. For a
  new provider the working paths are `node src/cli.mjs provider add ...` plus
  `provider key set --force`, or a direct `providers.json` edit.
- Why should-fix: it does not break the native default or the existing `kind: codebuddy`
  migration (the adapter/binding/export test passes), but it makes the optional WorkBuddy
  binding and the new warning form a dead end for a dashboard user. The warning tells the
  operator the key is never tested; validation should agree.
- Fix: treat the no-probe result as a skipped success (like the existing `azure-cli` branch in
  `testProviderCredential`, which returns `ok:true, skipped`) or add an explicit no-probe kind
  flag and let the server/UI skip validation and the key test for it. Never send the key.

### N1 — note — README/GUIDE still describe CodeBuddy as a provider and a vendor-locked agent

- File:line: `README.md:192` (also `README.md:577-578`, `README.md:660`;
  `GUIDE.md:164,319,321`).
- Concrete scenario: the README table still says `codebuddy | no | Tencent CodeBuddy — own
  auth, no public model catalog`; the provider list says keys come from
  `codebuddy.ai/profile/keys` and "endpoint is the operator's real CodeBuddy base URL"; the
  adapter paragraph lists `codebuddy` as vendor-locked and "not offered". GUIDE still calls
  CodeBuddy a provider with an operator-specific base URL. T33 renames the provider kind to
  `workbuddy`, makes the endpoint optional, and makes `codebuddy` the one adapter that accepts
  a WorkBuddy provider.
- Scope: `README.md`/`GUIDE.md` are outside the brief's `Files:` allowlist, so this is a
  follow-up docs task, not a request to widen the implementation diff. `docs/HANDOFF.md`
  already has the T33 entry on main; only README/GUIDE remain stale.

### N2 — note — the "nothing is invented" test now checks only id shape

- File:line: `test/codebuddy-settings.test.mjs:80`.
- Concrete scenario: the old assertion was `assert.deepEqual(seen.advertised, [])`; the new one
  only checks that every advertised id matches `^[A-Za-z0-9][\w.:@/-]*$`. If
  `parseModelListing` regressed to line parsing, the real `codebuddy --help` headings
  `Arguments:`, `Options:` and `Commands:` all match that regex and would be advertised as
  models while the test still passes. The parser code is correct today (it reads only the
  parenthesised `Currently supported:` list) and the dedicated parser test at line 62 covers
  the exact list, so this is a regression-protection note, not a current defect.

## Checks performed

- Read the brief on main (`tasks/claude-t33-workbuddy.md`), AGENTS.md "Current direction"
  rule 10, and `.agents/skills/karpathy-guidelines/SKILL.md`; read the full diff
  `3283554..2b37d3c` and the surrounding registry/adapter/scan/strategy code.
- Alias boundaries: `canonicalKind` is applied in `loadProviders`
  (`src/provider-registry.mjs:26-31`), `validateProvider` (`:237`), `normalizeProvider`
  (`:277`), `kindMeta` (`src/provider-kinds.mjs:330-334`) and `canonicalEndpoint`
  (`:305-314`). A temporary `providers.json` with `{ id: "codebuddy", kind: "codebuddy" }`
  loads with the same id, kind `workbuddy`, `canBind("codebuddy", p).ok === true`, a
  `.../codebuddy.key` reference and no `CODEBUDDY_BASE_URL` when the endpoint is empty.
  `test/providers-six.test.mjs` covers this in "an existing kind:codebuddy provider loads as
  workbuddy with the same id, endpoint and env names" and it passes. (Note: `canBind` itself
  does not canonicalize; every production caller feeds it a provider from `loadProviders` or
  `normalizeProvider`, so a raw old-kind object is not a reachable path.)
- Network/key audit: `probeUrl` rejects `workbuddy` and `codebuddy`
  (`src/provider-vault.mjs:93`); `endpointFor` throws for both before `fetchWithAuth`
  (`src/provider-discovery.mjs:47-51`); `testProviderCredential` converts the guard to an error
  before any fetch (`:141`). The key-reading callers are the CLI (`src/cli.mjs:1041,1057`),
  provider apply/verify (`src/provider-apply.mjs:109-111`), discovery
  (`src/server.mjs:1426-1429,1443-1447,1455`, `src/role-validate.mjs:77`) and the provider
  test/validate routes (`src/server.mjs:1514,1532`); all go through the guarded probe or
  discovery. `src/provider-credit.mjs` only reads DeepSeek/OpenRouter. No WorkBuddy key is
  sent by agent2mind.
- Env exports: the bound-codebuddy test in `test/providers-six.test.mjs` verifies a
  `CODEBUDDY_API_KEY="$(cat ".../codebuddy.key" ...)"` reference and the absence of
  `CODEBUDDY_BASE_URL` when no endpoint is set (it passes). An independent
  `envFileContent` probe with `baseFlags: "--dangerously-skip-permissions"`,
  `modelFlag: "--model"` and model `hy3` produced
  `export CODEBUDDY_FLAGS="${CODEBUDDY_FLAGS---dangerously-skip-permissions --model hy3}"`;
  the live `/home/orca/.config/agent2mind/env.sh:10` has the same value.
- Adapter scope: only `ADAPTERS.codebuddy` lists `workbuddy`; the `registration does not
  broaden adapter support` test loops every adapter × kind and passes, including
  `canBind("codebuddy", "native").ok === true`.
- SVG: `public/icons/providers/workbuddy.svg` contains no `<script>`, `on*` handler,
  `href`/`xlink`, or external reference; only `xmlns` and internal `url(#...)`/`#clip...`
  references.
- Warning: `public/app.js:1036-1037` writes `meta.warning` with `textContent` and toggles
  `hidden`; the element is created at `public/app.js:1284`; `PROVIDER_KINDS.workbuddy.warning`
  contains the Tencent terms text. The test at `test/providers-six.test.mjs:250-259` checks
  both `textContent` and the SVG/icon.
- Parser: `parseModelListing` (`src/scan.mjs:105-115`) reads only the parenthesised
  `Currently supported:` list, filters every token through `MODEL_ID`, deduplicates and caps
  at 1000; it cannot invent an id outside the CLI text. The installed codebuddy 2.187.0
  `--help` parsed to 26 real ids (`default-model`, `hy3`, ..., `kimi-k3`).
- Notices: `noticeFor` names `Codebuddy (WorkBuddy)` for codebuddy failures; the notices suite
  passes.
- Time-bomb test: the `provider-credit` test now reads the cache at the same clock it was
  written with; the file passes.
- Tests (exact brief command):
  `node --test test/providers-six.test.mjs test/codebuddy-settings.test.mjs
  test/notices.test.mjs test/provider-credit.test.mjs` — 43 tests, 42 pass, 1 fail
  (`not ok 3`, the B1 assertion). `npm test` — 1493 tests, 1492 pass, 1 fail, 0
  skipped/cancelled/todo, exit 1. With `AGENT2MIND_DATA=$(mktemp -d)`,
  `node --test test/codebuddy-settings.test.mjs` — 6/6 pass.
- `node --check` on all changed JS (`src/*.mjs`, `public/app.js`, `public/catalog.js`) —
  pass; `git diff --check 3283554 2b37d3c` — clean. `package.json` has no lint script
  (`test: node --test` only).
- Live data comparison: the live `data/agents.json` entry has `--model`,
  `modelsCmd: ["--help"]`, `modelsParse: "supported-list"` and an `orNote` that differs in
  wording from `src/agents.mjs`; the branch's tracked file has `flag: ""` and no
  `modelsCmd`/`modelsParse`. The live file is uncommitted (mode 644; backups exist).

## Areas not verified

- No running dashboard/server or browser round trip (constraint: no servers on 7317/7417).
  S1 is established from the direct `validateProviderRegistration` call plus the
  `public/app.js`/`src/server.mjs` code path, not an HTTP request.
- No real WorkBuddy key, endpoint, network probe or model discovery (constraint: no external
  network). The no-probe guard was checked with an injected `fetchImpl` that throws and was
  never called.
- No live Apply, dispatch or external `/usr/local/bin/agent-dispatch` run; the
  `--dangerously-skip-permissions` flag composition was checked by simulation and by reading
  the live `env.sh`.
- README/GUIDE documentation was read, not executed; the N1 drift is a documentation
  observation outside the brief's Files allowlist.
- `src/mai-decision.mjs:11` can read a provider key by a configurable `providerId` with a fixed
  Azure Foundry env-key name; no normal assessment path sets that id to a WorkBuddy provider,
  and it was not exercised. It is not part of the provider form/binding path reviewed here.
