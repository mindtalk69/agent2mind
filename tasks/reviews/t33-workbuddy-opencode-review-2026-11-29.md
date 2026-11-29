# Review: t33-workbuddy (claude) — opencode, 2026-11-29

- Task: `tasks/claude-t33-workbuddy.md` (committed on main); PRD T33, operator decisions 2026-11-29.
- Base `3283554`, head `2b37d3c`. Diff: 15 files, +183/−51. Review was read-only; only this report
  and its verdict file were written.
- Verdict: **reject** — one blocking finding (B1). Everything else checks out; the fix is a one-file
  roster commit, not a code change.

## Verification run

| command | result |
|---|---|
| `node --test test/providers-six.test.mjs test/codebuddy-settings.test.mjs test/notices.test.mjs test/provider-credit.test.mjs` (brief's verify, this worktree = clean checkout of the branch) | 42/43 pass, 1 fail |
| `npm test` (full suite) | 1492/1493, 1 fail |
| `codebuddy --help` (installed 2.187.0) + `parseModelListing(out, 'supported-list')` | 26 ids parsed, matches CLI output, no invented ids |

The single failure is B1 below; it is the only reason for the reject.

## Findings

### B1 — blocking: tracked `data/agents.json` still has the old codebuddy roster; the branch fails its own test suite on a clean checkout

- `data/agents.json:97` (tracked): `flag: ""`, `flagVerified: false`, no `modelsCmd`/`modelsParse`.
- `src/agents.mjs:20` (this diff): `flag: '--model'`, `flagVerified: true`, `modelsCmd: ['--help']`,
  `modelsParse: 'supported-list'`.
- `test/codebuddy-settings.test.mjs:58` (this diff) asserts `byId('codebuddy').flag === '--model'`.

The live roster was updated only in the main checkout, **outside the diff and uncommitted**
(`git -C ~/projects/agent2mind status` → `M data/agents.json`; backups
`data/agents.json.agent2mind.bak.20261129174911` and `…20261129192132`). This worktree is a clean
checkout of head `2b37d3c` with no local changes to `data/`, and its suite fails:

```
not ok 3 - codebuddy takes --model and reads its model list from --help
  '' !== '--model'   (test/codebuddy-settings.test.mjs:58)
```

Concrete scenario: merge the branch (it does not touch `data/agents.json`, so main's tracked file
stays old), clone or CI main → `npm test` fails 1/1493 and the roster disagrees with its code
default. The repo commits roster updates (git log: copilot lane pin, qwen models, cline dispatchable),
so the branch should carry the updated `data/agents.json` too. Fix: commit the roster update
(live wording: `flag --model`, `modelsCmd ['--help']`, `modelsParse 'supported-list'`) on the branch.

Minor evidence note: the live entry's `orNote` wording ("its own auth, no public model catalog; a 429
is the WorkBuddy plan limit") differs from the code default ("native login by default; a WorkBuddy key
is optional") — same substance; whichever wording lands, code and data should match.

### N1 — note: `canBind` does not canonicalize the kind itself (fails closed)

`src/provider-adapters.mjs:99` compares `provider.kind` against `adapter.supports` without calling
`canonicalKind`. A raw `{kind:'codebuddy'}` object would be refused even though it should bind
(`test/providers-six.test.mjs` asserts exactly that refusal: "canBind sees canonical kinds from
loadProviders"). All production callers (server.mjs:1355 via `providerById`, provider-registry paths)
feed `loadProviders`-normalized providers, so no wrong accept is possible; the residual risk is a
spurious refusal on a not-yet-persisted raw body. Fail-closed; not blocking.

### N2 — note: no WorkBuddy provider/key exists yet anywhere

Neither the branch's `data/providers.json` nor the live checkout's has a `codebuddy`/`workbuddy`
entry, and the vault has no `workbuddy.key` (checked `~/.config/agent2mind/providers/`), so live
`env.sh` exports no `CODEBUDDY_API_KEY` — codebuddy runs on its native login, per the operator
decision. The alias-compat requirement is covered by the synthetic test
(`an existing kind:codebuddy provider loads as workbuddy…`). Informational.

### N3 — note: dispatch flags unaffected

Live `~/.config/agent2mind/env.sh:10`:
`export CODEBUDDY_FLAGS="${CODEBUDDY_FLAGS---dangerously-skip-permissions --model hy3}"`, and live
`data/strategy.json` keeps `baseFlags: "--dangerously-skip-permissions"`, `modelFlag: "--model"`.
`compose()` (src/strategy.mjs:210) strips only `--model <x>` patterns out of `baseFlags`, so the
skip-permissions flag survives the rename; nothing in the diff changes that. Verified live.

## Checklist the lead asked for

1. **alias `canonicalKind` at every boundary** — confirmed applied at `loadProviders`
   (provider-registry.mjs:28), `validateProvider` (:237), `normalizeProvider` (:277), `kindMeta`
   (provider-kinds.mjs:331) and `canonicalEndpoint` (:307); the derived helpers
   `providerEnvKey/providerEndpointKey/providerLabel/providerGooseId` go through `kindMeta`, so they
   are covered. Grepped every direct `PROVIDER_KINDS[…]` use: provider-registry.mjs:240 (after
   canonicalization), :577 (kind catalog — old kind intentionally gone from the picker),
   provider-vault.mjs:94 (unreachable for workbuddy/codebuddy because `probeUrl` throws first).
   A loaded kind:codebuddy entry keeps id, key file reference and binding (covered by test).
2. **no code path sends a WorkBuddy key over the network** — searched every key consumer:
   `probeUrl` throws for both kinds before any fetch (provider-vault.mjs:93); `endpointFor` throws
   for both kinds before any fetch (provider-discovery.mjs:47-50); `provider-credit.mjs` bills only
   deepseek (`AGENT_BILLING = { dsh: 'deepseek' }`); `researchProviderSupport` queries Context7 docs
   and never receives the key; `public/app.js` fetches only local `/api` routes. No path found.
3. **env exports for a bound codebuddy agent** — `providerEnv` emits `CODEBUDDY_API_KEY` as a
   `$(cat …codebuddy.key)` vault reference and `CODEBUDDY_BASE_URL` only when an endpoint is set;
   an empty endpoint yields no BASE_URL line (covered by the T33 test).
4. **codebuddy adapter does not let other agents bind workbuddy** — only `ADAPTERS.codebuddy`
   lists `workbuddy` in `supports`; the loop test covers every adapter × kind pair and asserts
   exactly `codebuddy/workbuddy` is allowed; native stays default.
5. **logo SVG is inert** — 29 tags; no `<script>`, no `on*` handlers, no `href`/`xlink`, no
   `<image>`/`<foreignObject>`; the only URL is the SVG `xmlns`.
6. **warning set via textContent** — app.js `warning.textContent = meta.warning ? … : ''` with a
   `hidden` toggle; test asserts it is never innerHTML.
7. **parseModelListing cannot invent ids** — reads only the CLI's own `Currently supported: (…)`
   list, filters each token through `MODEL_ID` (`/^[A-Za-z0-9][\w.:@/-]*$/`), dedups, caps at 1000;
   verified against the real `codebuddy --help` output on this machine (26 ids, `'bad id!'` dropped).
8. **dispatch flags keep `--dangerously-skip-permissions`** — see N3.
9. **repo default vs live entry** — they disagree; that is B1.

## Checks performed

- Read the full diff `3283554..2b37d3c` and the surrounding code of every touched boundary, plus the
  untouched key-consumer modules (provider-credit, research, provider-http, headless, planner) to
  close the alias and no-network checklists.
- Ran the brief's verify commands and the full suite on a clean checkout of the branch head; counts
  above; real failure output quoted in B1.
- Ran `codebuddy --help` (local binary) and the new parser against its real output.
- Compared repo `data/agents.json`, live `data/agents.json` (+ backups), `src/agents.mjs` defaults,
  live `data/strategy.json`, live `env.sh`, and the vault key directory.
- Searched the SVG for script/handler/external-reference content.

## Areas not verified

- The Tencent Token Plan terms document itself (external network fetch prohibited by the review
  constraints); the warning text's paraphrase is taken as stated.
- codebuddy runtime behavior with `CODEBUDDY_API_KEY` in `-p` mode and `CODEBUDDY_BASE_URL`
  precedence (would require a live run against an account); the docs-based claims in comments are
  accepted as stated.
- The provider form's warning rendering in a running browser (verified by code reading and string
  assertions, not a live UI session).
- The `codebuddy --help` output format on CLI versions other than the installed 2.187.0.

Per the brief's format, each finding above appears in
`tasks/reviews/t33-workbuddy-opencode-review-2026-11-29.verdict.json` with the same id and severity.
