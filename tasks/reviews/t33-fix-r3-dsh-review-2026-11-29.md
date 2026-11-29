# Independent review: T33 fix r3 (dsh)

**Verdict: ACCEPT** — the round-2 blocking finding is fixed and verified end-to-end: `POST
/api/providers/<id>/key` now stores a WorkBuddy key without probing it (mode 600), and the real
server route has a regression test. Two residual should-fix items (the README's universal
"all eight kinds are probed" sentence and the validation helper's "Key stored" wording) and two
notes remain; none is blocking.

- Base: `2b37d3c` (old T33 head, `agent/claude/t33-workbuddy`)
- Head: `9cd41ad` (`agent/claude/t33-fix`)
- Brief: `tasks/claude-t33-fix.md` on `main`, revision `72dd209` (the `Files:` list now covers
  `data/agents.json`, `README.md`, `GUIDE.md`, `src/server.mjs` and the new route test); policy:
  `AGENTS.md` "Current direction" rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md`.
- Diff: `git diff 2b37d3c 9cd41ad` is 16 files, +266/−30, but that range includes main's intervening
  brief/log/merge commits (`7574d52`, `2497e96`, `f4d9b01`). The fix itself is two commits:
  `e1795b2` (7 files, +49/−20) and `9cd41ad` (5 files, +60/−10). I read both and the surrounding code;
  attribution below follows the two fix commits, not the main-side commits in the range.
- Read-only: no implementation file was changed and no external network was used. The only HTTP was
  loopback to throwaway servers on ephemeral ports in the new route test and in my own two-step
  probe. The pre-existing listeners on 7317/7417 were not touched. The only writes are these two
  report files.

## Round-2 finding status (r2 ids; this round's findings are separate)

| Round-2 finding | Status |
|---|---|
| B1 — a WorkBuddy provider was stored without its key; the test only checked the helper | **fixed.** The key route now sets `noProbe = PV.neverProbed(provider.kind)` and skips `testProviderCredential` (`src/server.mjs:1512-1520`), then writes the key at `:1521`. `test/workbuddy-key-route.test.mjs` starts the real server and asserts a 200, `test:null`, a mode-600 key file and the non-probe detail. I also drove the actual two-step dashboard flow (add with `validate:true`, then key route): key file present with the posted value, mode 600. |
| S1 — README still described CodeBuddy as vendor-managed/no `--model`, and said all eight kinds are probed | **partially fixed.** README:480-483 and the WorkBuddy bullet at :577-580 are rewritten correctly, but the lead sentence at :571 still says all eight are "probed at `<base>/models`" (this round's S1). |
| N1 — the N2 heading check is vacuous without codebuddy on PATH | **deferred by the lead.** The guard is kept here; the lead says the help-heading guard now lives in `parseModelLine` on `agent/claude/cli-models-cache`, reviewed separately. I did not re-review that branch. |
| N2 — stale test titles in `test/providers-six.test.mjs` | **fixed.** The titles at `:68` and `:101` now describe bare WorkBuddy validation and the five probed catalog kinds. |
| N3 — the fix brief's `Files:` allowlist did not cover the fix | **fixed on main.** `72dd209` adds `data/agents.json`, `README.md`, `GUIDE.md`, `src/server.mjs` and the new route test to the brief. The lead committed it on main rather than the branch; the review reference is main. |
| N4 — `canBind` passed the raw kind to the `experimental` lookup | **still present.** This round's N2. |

_This round's finding ids are its own; the table above uses the round-2 ids._

## Findings

### S1 — should-fix — README still says all eight catalog kinds are probed at `/models`, which is false for WorkBuddy

- File:line: `README.md:571-572` (the universal "Eight named vendors ... probed at
  `<base>/models`" sentence), `README.md:577-579` (the WorkBuddy bullet that says agent2mind
  "never tests or probes this key"), `src/provider-discovery.mjs:47-50` (`workbuddy`/`codebuddy`
  throw before any fetch).
- Concrete scenario: an operator reads `README.md:571-572`, selects WorkBuddy in the provider form
  and clicks **Fetch models** on the saved card. The discovery route is guaranteed to fail with
  "no model discovery for WorkBuddy: its keys may only be used inside supported AI tools;
  codebuddy --help lists the models" (`src/provider-discovery.mjs:50`), because WorkBuddy is
  deliberately excluded. The same paragraph then says it is never probed, so the README
  contradicts itself. Round 2's S1 explicitly asked to qualify `:571`; the lead sentence was not
  changed, only the bullet was.
- Fix: qualify the lead sentence ("seven of the eight are probed at `/models`; WorkBuddy is never
  probed...") or move WorkBuddy out of the "probed" list. A one-line change.

### S2 — should-fix — `validateProviderRegistration` says "Key stored" but never writes a key; the form's Validate banner repeats it

- File:line: `src/provider-vault.mjs:196-200` (the new `neverProbed` branch returns
  `detail: "Key stored for the codebuddy CLI; not tested against an endpoint ..."`), while the
  function's own contract at `:179` says "Registration checks never persist credentials".
  Consumers: `src/server.mjs:1444` (`POST /api/providers/validate`) and
  `public/app.js:10972-10976` (the form's **Validate registration** button).
- Concrete scenario: paste a WorkBuddy key in the provider form and click **Validate
  registration**. `/api/providers/validate` returns `ok:true` with that detail; the form banner
  renders "Accepted · Valid — Key stored for the codebuddy CLI; not tested against an endpoint
  ...". No `providers/<id>.key` exists afterwards, because the helper never calls
  `saveProviderKey`; the separate Register flow is what stores it. My throwaway-server probe
  confirmed this: `VALIDATE-ONLY 200 {"ok":true,"detail":"Key stored ..."}` followed by
  `KEY AFTER VALIDATE-ONLY false`. The same detail is also written by the add-with-`validate:true`
  step before the client's key call, so a failed second call leaves a provider record marked
  `accepted` while the key is absent.
- Why should-fix, not blocking: the dashboard's normal Register flow now does store the key in its
  second step (verified), so the round-2 failure mode is gone. But the user-facing text claims a
  write that did not happen, on a credential operation, and it weakens the evidence around the
  fix.
- Fix: make the helper's detail non-claiming ("Key accepted for the codebuddy CLI; the Register
  step stores it") or have the `neverProbed` branch persist the key through `saveProviderKey` and
  drop the separate key call. Keep the "not tested against an endpoint" wording.

### N1 — note — the new `test/providers-six.test.mjs` title says it stores the key, but the body only validates

- File:line: `test/providers-six.test.mjs:261` (title), body `:262-269`.
- Concrete scenario: the test imports only `validateProviderRegistration`, asserts `ok:true` and
  the non-probe detail, and never checks `providerKeyFile()`; its name "registering a WorkBuddy
  provider stores the key..." is therefore still not what it tests. Storage is covered separately
  by `test/workbuddy-key-route.test.mjs:13`, which does assert the key file and mode 600. Rename
  the unit test to "validateProviderRegistration accepts a WorkBuddy key without probing" so a
  future maintainer does not read the helper as the storage path.

### N2 — note — `canBind` canonicalizes `supports` but not the `experimental` lookup (round-2 N4)

- File:line: `src/provider-adapters.mjs:99` (uses `canonicalKind(provider.kind)`) and `:102`
  (still `(adapter.experimental || []).includes(provider.kind)`).
- Concrete scenario: no current adapter marks `workbuddy`/`codebuddy` experimental, so there is no
  behavior change today. A future adapter that marks the canonical kind experimental would not
  report it for a raw old-kind object. Compute `const kind = canonicalKind(provider.kind)` once
  and use it for both checks.

## Checks performed

- Read `tasks/claude-t33-fix.md` on main (revision `72dd209`), the round-2 dsh report and verdict,
  AGENTS.md "Current direction" rule 10, `.agents/skills/karpathy-guidelines/SKILL.md`, and the
  review policy in `docs/orchestration-policy.md`.
- Inspected `git diff 2b37d3c 9cd41ad` (16 files, +266/−30) and both fix commits:
  `e1795b2` (7 files, +49/−20) and `9cd41ad` (5 files, +60/−10). Read the surrounding code in
  `src/provider-vault.mjs`, `src/provider-registry.mjs`, `src/provider-discovery.mjs`,
  `src/provider-adapters.mjs`, the provider routes in `src/server.mjs`, the provider form/key flow
  in `public/app.js`, all touched tests, `README.md`, `GUIDE.md`, `data/agents.json` and
  `docs/HANDOFF.md`.
- Brief's exact verify:
  `node --test test/providers-six.test.mjs test/codebuddy-settings.test.mjs test/notices.test.mjs test/provider-credit.test.mjs`
  → **44 tests, 44 pass, 0 fail** (exit 0). The new route test separately:
  `node --test test/workbuddy-key-route.test.mjs` → **1 test, 1 pass, 0 fail**.
- Full suite: `npm test` (`node --test`) → **1495 tests, 1495 pass, 0 fail, 0 skipped, 0
  cancelled, 0 todo** (exit 0), matching the implementer's count.
- B1 end-to-end (throwaway server on an ephemeral loopback port, temp `AGENT2MIND_DATA`/`STATE`/
  `PROVIDERS`): `POST /api/providers` add with `validate:true` → 200 `validation.ok:true`; no key
  file yet. `POST /api/providers/workbuddy-test/key` with `{test:true}` → 200, `test:null`; key
  file contains the posted value with mode `0600`; `GET /api/providers` shows
  `credential.found:true` and `validation.status:"unverified"`, detail "Key stored ... not tested
  against an endpoint". This closes the round-2 B1 scenario (the final status stays "registered /
  needs validation" because nothing was probed; the card's Validate button can mark it accepted).
- The new route test starts `src/server.mjs` on an ephemeral 127.0.0.1 port with temp data/state
  dirs, `A2M_ASSESSMENTS=off` and `A2M_FLEET_AUDIT=off`; it asserts 200, `test:null`, key contents,
  key mode `0600` and the validation detail. No endpoint is contacted.
- No-probe / no-network audit: `probeUrl` (`src/provider-vault.mjs:94-95`) rejects both kinds before
  any fetch; `endpointFor` (`src/provider-discovery.mjs:47-50`) rejects before any fetch; the key
  route skips `testProviderCredential` for `neverProbed` (`src/server.mjs:1514-1515`); the unit
  test's `testProviderCredential` calls use an injected `fetchImpl` that throws, and the route test
  asserts `test:null`. No WorkBuddy key is sent.
- Alias path: `loadProviders` canonicalizes the kind (`src/provider-registry.mjs:28`), and
  `neverProbed` covers both `workbuddy` and the old `codebuddy` (`src/provider-vault.mjs:91`). The
  route test deliberately uses the old `kind:codebuddy` entry and stores `/providers/codebuddy.key`,
  so the compatibility path is exercised through the real server.
- Roster: the tracked `data/agents.json` codebuddy entry has `flag:"--model"`, `flagVerified:true`,
  `modelsCmd:["--help"]`, `modelsParse:"supported-list"`; `DEFAULT_AGENTS` and `byId("codebuddy")`
  agree (checked directly), and the updated test covers both.
- Test titles/behaviour: `providers-six:68` and `:101` now match their bodies; the new provider
  test at `:261` is N1 below. The parser test still parses the exact `Currently supported:` list
  and drops `bad id!`; the heading assertions in `test/codebuddy-settings.test.mjs:85` remain
  vacuous when codebuddy is absent (the lead's deferred N1).
- `node --check` on every changed `.mjs`/`.js` file (`src/server.mjs`, `src/provider-vault.mjs`,
  `src/provider-adapters.mjs`, `public/app.js`) passes; `git diff --check 2b37d3c 9cd41ad` is clean.
  `package.json` has no lint script (`test: node --test` only).
- README/GUIDE/HANDOFF: the CodeBuddy `--model` / `codebuddy --help` / WorkBuddy wording is now
  present in README:192, README:480-483, README:577-580, GUIDE:164, GUIDE:319-321 and
  docs/HANDOFF.md:1747-1752; the remaining contradiction is S1.
- Scope/read-only: `git status --short` is empty before the report writes; the brief's `Files:`
  list now covers the files changed by `e1795b2`/`9cd41ad`; no implementation file was edited.
- Restricted ports: existing listeners on 7317/7417 were observed and left alone; this review
  started no server on either port. No external network was used.

## Areas not verified

- No browser-rendered dashboard or live HTTP round trip against the deployed service; the form and
  card text was checked in `public/app.js`, and B1 was checked with the real server on an ephemeral
  loopback port, not against 7317/7417.
- No real WorkBuddy key, endpoint, network probe or model discovery (constraint: no external
  network). The no-probe guards were checked with injected throwing fetch implementations, and the
  route with a dummy key. Tencent's Token Plan terms were not fetched; the warning text is taken as
  stated.
- No live Apply, dispatch or `agent-dispatch` run; env export and flag composition were checked by
  the tests and code reading, not a live dispatch.
- `codebuddy` runtime behavior with `CODEBUDDY_API_KEY` in `-p` mode and `CODEBUDDY_BASE_URL`
  precedence was not exercised.
- N1 (the heading guard being vacuous without codebuddy) is deferred by the lead to
  `agent/claude/cli-models-cache`; I did not review that branch or its `parseModelLine` guard.
- The final `validationStatus` after the key save is `registered` (not `accepted`) because nothing
  is probed; I observed it in the throwaway-server probe but did not treat it as a defect, since
  the card's Validate action can mark it accepted without a network call.
- The `git diff 2b37d3c 9cd41ad` range includes main-side commits; I attributed only `e1795b2` and
  `9cd41ad` to the fix and did not re-review the main-side brief/log/merge edits.
- The live `/home/orca/projects/agent2mind` data/vault and the deployed service were not used or
  modified; this review used the committed worktree and throwaway temp dirs only.
