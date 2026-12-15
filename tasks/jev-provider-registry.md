# Task: run JEV through a registry provider (SumoPod jev-1.14.0), selectable in Settings

Type: core + ui · Impact: high (decision path for high-impact assignments) · Base: main
Operator request 2026-12-15: JEV is called directly at TypeSafe (`api.typesafe.ai`), which now returns HTTP 402 (no credits). SumoPod is already a registered provider (`data/providers.json` id `sumopod`, kind `sumopod`, endpoint `https://ai.sumopod.com/v1`, key in the vault) and lists `jev-1.14.0` and `jev-1.13.0`. Settings must let a decision profile pick the provider and the model.

## Verified facts (orchestrator, 2026-12-15, synthetic payload only, no project data)
- `POST https://ai.sumopod.com/v1/systemone` with `Authorization: Bearer <SumoPod key>` and body `{ model: "jev-1.14.0", state, questions }` returns 200 in about 0.6 s with the same shape as TypeSafe: `answers.best` (`type: score`, `probabilities` keyed 0-3, `legend`, `confidence`), `answers.safe.noul`, plus `usage` (with `cost`), `id`, `provider`, `u_trace_id`. `https://ai.sumopod.com/systemone` is a 404.
- Today `src/jev.mjs:143` hardcodes `model: 'jev-latest'`, and the `jev` route in `src/assessor.mjs` (lines ~59-70 and ~126-140) calls `checkDecision(input)` with no options, so the `jev-decision` role's provider and model are never used at runtime. `layaOptions` (assessor.mjs ~30-45) shows the existing pattern for per-profile endpoint, key and confidenceField.

Files: src/jev.mjs, src/assessor.mjs, src/decision-profile.mjs, public/roles.js, test/jev.test.mjs, test/assessor-fallback.test.mjs, test/decision-profile.test.mjs, test/decision-profiles-ui.test.mjs, tasks/reports/jev-provider.md
Do NOT touch `src/role-apply.mjs`, `data/*.json`, `docs/agents/fleet.json`.

## What to build
1. **Profile options** (`src/decision-profile.mjs`): `options` may also carry `provider` (a registry provider id, string matching `^[a-z0-9-]{1,32}$`) and `model` (string, 1-64 chars, `^[A-Za-z0-9._:/-]+$`). `validateDecisionProfile` rejects anything else; `endpoint` and `keyFile` keep working and win over a provider's endpoint and key.
2. **`checkDecision`** (`src/jev.mjs`): new option `model` (default `'jev-latest'`, so nothing changes without it) used as `payload.model`; the result and the recorded coordination events carry the model that answered.
3. **Resolution for the `jev` route** (`src/assessor.mjs`, both `assessProfile` and the legacy path stay consistent): when the profile has `options.provider`, resolve it from the registry (`PR.loadProviders`) and the vault (`readProviderKey`, never print or log the key; keep using `redactKey`): endpoint = the provider's endpoint without a trailing slash + `/systemone`, `key` = the vault key, `keyRequired: true`, `confidenceField: 'confidence'`, `model` = `options.model` or `'jev-latest'`. Allowed provider kinds: `jev` and `sumopod` only (they serve `/systemone`); any other kind, a missing provider, a disabled one or a missing key is an `unavailable` outcome with a clear detail, never a silent fallback to TypeSafe. With no `options.provider` the behaviour is exactly today's (hosted TypeSafe with its own key).
4. **Settings UI** (`public/roles.js`, the Decision profiles form near the Provider, Endpoint and Key file fields): add a "JEV provider" select (default "TypeSafe (direct)", then registry providers of kind `jev` or `sumopod`, read from the providers list the page already loads) and a "JEV model" text input (placeholder `jev-1.14.0`). Both are labelled, escaped, saved into `profile.options`, shown in the profile table columns (provider/model chips), and the client checks mirror the server rules. Follow the existing field pattern; no new dependency; no inline handlers.

## Tests (each must fail on current main)
- `decision-profile`: options.provider and options.model validation (accept and reject cases).
- `jev` with an injected `fetch`: `payload.model` follows the option; default stays `jev-latest`.
- `assessor-fallback`: a profile with `{ provider: "jev", options: { provider: "sumopod", model: "jev-1.14.0" } }` calls `https://ai.sumopod.com/v1/systemone` with the vault key and that model (stub fetch and stub key reader); an unknown provider, a wrong kind or a missing key gives `unavailable` and the chain continues to its fallback; no key appears in any returned object or log line.
- `decision-profiles-ui`: the two new fields render, escape, save and round-trip.
- All existing tests in those files stay unchanged and passing. No real network in tests.

## How to verify
```
node --check src/jev.mjs && node --check src/assessor.mjs && node --check src/decision-profile.mjs && node --check public/roles.js
node --test test/jev.test.mjs test/assessor-fallback.test.mjs test/assessor.test.mjs test/decision-profile.test.mjs test/decision-profiles-ui.test.mjs
bash -lc 'npm test'
```
Report in `tasks/reports/jev-provider.md`: the change, which new tests fail on main (mutate on a temp copy), and the privacy note that with a provider profile the real task briefs go to that provider (SumoPod) instead of TypeSafe. Do not apply any profile: the operator sets it in Settings. Independent review follows; do not merge.
