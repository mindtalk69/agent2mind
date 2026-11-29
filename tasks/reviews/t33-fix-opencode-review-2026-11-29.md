# Review: t33-fix (claude) — opencode, 2026-11-29

- Task: `tasks/claude-t33-fix.md` (committed on main); round 2 of T33 after the dsh + opencode
  rejects. AGENTS.md "Current direction" rule 10 (karpathy-guidelines) applied.
- Base `2b37d3c` (old T33 head), head `e1795b2`. The range contains the fix commit `e1795b2`
  (7 files: `data/agents.json`, `src/provider-adapters.mjs`, `src/provider-vault.mjs`,
  `test/codebuddy-settings.test.mjs`, `test/providers-six.test.mjs`, `README.md`, `GUIDE.md`)
  plus bookkeeping commits already on main (briefs, round-1 review files, ROUTING-LOG, HANDOFF,
  PRD T33 row). Review was read-only; only this report and its verdict file were written.
- Verdict: **accept** — no blocking findings. All five round-1 items are addressed; one residual
  note recorded (N1).

## Verification run (clean checkout, `git status` empty)

| command | result |
|---|---|
| `node --test test/providers-six.test.mjs test/codebuddy-settings.test.mjs test/notices.test.mjs test/provider-credit.test.mjs` (brief's verify) | 44/44 pass, 0 fail |
| `npm test` (full suite) | 1494/1494 pass, 0 fail, 0 skipped, exit 0 |
| direct calls (see below) | registration accepted without any fetch; probe refuses without fetch; roster reads committed values |

## Round-1 items — all resolved

- **B1 (blocking, roster not committed)** — `data/agents.json:94-108` now carries the codebuddy
  entry with `flag: "--model"`, `flagVerified: true`, `modelsCmd: ["--help"]`,
  `modelsParse: "supported-list"`, and it is the **only** entry changed in `data/`. The values are
  byte-identical to `src/agents.mjs:20` `DEFAULT_AGENTS`, including the `orNote` wording (my
  round-1 minor evidence note is resolved too). Verified on this clean checkout: `byId('codebuddy')`
  reads the committed file, and the previously failing test passes.
- **dsh S1 (should-fix, form could not register WorkBuddy)** — `src/provider-vault.mjs:194-200`:
  `validateProviderRegistration` returns accepted with "Key stored for the codebuddy CLI; not
  tested against an endpoint (Tencent Token Plan terms)" when a key is present (passed or vault),
  and "key is required" otherwise — before `testProviderCredential`, so no fetch. Verified with a
  `fetchImpl` that throws: accepted, never called. Consequences confirmed in the routes: register
  (`src/server.mjs:1486-1490`) now adds/updates the provider; the `Test` button route
  (`src/server.mjs:1533`) reports accepted/untested honestly.
- **dsh N1 (docs)** — README table and provider list now name WorkBuddy (keys from workbuddy.ai,
  `CODEBUDDY_API_KEY`, endpoint optional, "never tests or probes this key", native login default);
  the adapter paragraph says codebuddy takes Native (default) or WorkBuddy; GUIDE matches. All
  statements agree with the implementation.
- **dsh N2 (heading leakage not covered)** — `test/codebuddy-settings.test.mjs:84-85` rejects
  `Arguments:` / `Options:` / `Commands:` / `Usage:` in the advertised ids.
- **opencode N1 (canBind raw kind)** — `src/provider-adapters.mjs:99` canonicalizes
  `provider.kind`; the old "refuses raw kind" assertion was replaced with "canBind canonicalizes a
  raw old kind too" (`test/providers-six.test.mjs:267`).

## Safety re-checks on the new code

- The no-probe guard is intact and now unreachable-by-pass is impossible: `probeUrl` still throws
  for both kinds before any URL/fetch (`src/provider-vault.mjs:92-93`), and the new registration
  branch returns before `testProviderCredential` (`:194-200`). No code path sends a WorkBuddy key
  over the network.
- `workbuddy.authModes` is `['api-key']` only (`src/provider-kinds.mjs:227`), so the new branch's
  only failure path is a missing key; the `method === 'endpoint'` / mode-`none` early return at
  `:190` cannot apply to a valid workbuddy provider.
- `KIND_ALIASES` is exactly `{ codebuddy: 'workbuddy' }` (`src/provider-kinds.mjs:327`) and no
  adapter lists either spelling in `experimental`, so the raw-kind comparison left at
  `provider-adapters.mjs:102` cannot diverge in practice.
- `validateProvider` canonicalizes the kind before the endpoint-required check
  (`src/provider-registry.mjs:237,248`), so "endpoint optional" still holds through registration.

## Findings

### N1 — note: the form's automatic key save still reports failure for WorkBuddy, and "Key stored" is said before anything is stored

- File:line: `public/app.js:11171-11176` (form key save, `test: true`, no force);
  `src/provider-vault.mjs:198` (detail wording).
- Concrete scenario: register a WorkBuddy provider from the dashboard form with a key. Registration
  now succeeds (the S1 fix), then the form automatically posts the key to
  `/api/providers/:id/key` with `test: true` and no `force`; `testProviderCredential` keeps the
  no-probe refusal (`ok: false`, no fetch — verified by direct call with a throwing `fetchImpl`),
  so the route returns 400 and the form shows "Provider registered, but key not saved: … Correct
  the key and save again." The key then lands through the card's Save-key button (confirm →
  `force: true`, `public/app.js:11074-11078`, stored with status `unverified` and detail "Key saved
  without successful live validation") or `provider key set --force`. Functional, honest, and never
  fetches — but two steps. Related wording nit: the registration detail "Key stored for the
  codebuddy CLI" is emitted by the validation layer before any storage happens (the register route
  never stores a key); the persisted validation record does carry the honest "not tested against an
  endpoint" half, so nothing is misrepresented about testing. Not blocking; a follow-up could make
  `testProviderCredential` return a skipped-success for no-probe kinds and have the form flow use it.

## Checks performed

- Read the brief, both round-1 reviews and verdicts on main, the full range diff `2b37d3c..e1795b2`,
  and the fix commit's own 7-file diff separated from the bookkeeping commits.
- Ran the brief's verify command and the full suite on a clean checkout; counts above.
- Directly called `validateProviderRegistration` (accepted, honest detail, no fetch with a throwing
  `fetchImpl`), `testProviderCredential` (refuses, no fetch), and `byId('codebuddy')` (committed
  roster values).
- Traced the whole form flow: submit → register (validate:true) → automatic key save → card
  Save-key confirm/force fallback; and the `/test` and `/key` routes.
- `git diff --check 2b37d3c e1795b2` clean; `data/agents.json` parses; only the codebuddy entry
  changed in `data/`; no implementation file touched by this review.

## Areas not verified

- The Tencent Token Plan terms document itself (no external network); the warning paraphrase is
  accepted as stated.
- A live dashboard/browser round trip (no servers on 7317/7417); the flow is established from code
  reading plus direct function calls, not HTTP.
- A real WorkBuddy key/endpoint (none exists on this machine); the codebuddy CLI's runtime use of
  `CODEBUDDY_API_KEY`/`CODEBUDDY_BASE_URL`.
- `codebuddy --help` output format on CLI versions other than the installed 2.187.0.

Per the brief's format, the finding above appears in
`tasks/reviews/t33-fix-opencode-review-2026-11-29.verdict.json` with the same id and severity.
