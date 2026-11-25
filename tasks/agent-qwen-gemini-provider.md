# Task G1: Google Gemini (AI Studio) provider kind

Type: core
Plan: gemini-provider / revision 1; task G1.
Base: current main HEAD (record your exact base before editing).

## Goal
Add the user-requested Google Gemini as the sixth catalog provider kind, exactly following the pattern of the five you already shipped (qwen, zai, kimi, deepseek, tencent-hunyuan).

Official facts (fetched 2026-11-25 from https://aistudio.google.com/docs/openai and https://ai.google.dev/api/models — verify nothing beyond these):
- OpenAI-compatible base: `https://generativelanguage.googleapis.com/v1beta/openai/` (trailing slash in docs; canonicalEndpoint must produce `.../openai/models` for discovery).
- Auth: `Authorization: Bearer $GEMINI_API_KEY` — the key from Google AI Studio. `x-goog-api-key` alone does NOT work on this layer (400). `GOOGLE_API_KEY` is a documented alias env (docs: if both set, GOOGLE_API_KEY takes precedence) — mention it in the hint, keep envKey GEMINI_API_KEY.
- `GET /models` on the OpenAI-compatible path works and returns `{data:[{id:"models/gemini-...", display_name, owned_by:"google"}]}` — ids carry the `models/` prefix; both `gemini-x` and `models/gemini-x` are accepted by the API. Pass ids through EXACTLY as returned; do not strip, rename or filter.
- Vertex AI is a different auth surface (OAuth service account) — out of scope; say so in the docs.

Files:
- src/provider-kinds.mjs — kind id `gemini`, label `Google Gemini (AI Studio)`, envKey GEMINI_API_KEY, endpointKey GEMINI_BASE_URL, endpointDefault + baseUrl https://generativelanguage.googleapis.com/v1beta/openai, portalUrl https://aistudio.google.com/docs/openai, docs https://ai.google.dev/gemini-api/docs/openai, authModes ['api-key'], registrationMethods like the five, apiVersionHint noting the key source and Vertex distinction. No gooseId, no artwork (letter fallback is fine).
- src/provider-discovery.mjs — endpointFor case: kind default, explicit operator endpoint wins; GET base + /models.
- src/provider-vault.mjs — probeUrl case mirroring discovery.
- test/providers-gemini.test.mjs (new) — same coverage as your providers-five tests: kind metadata, providerState exposure, registry validation (bare config valid), canonicalEndpoint (origin filled with the kind path; other hosts untouched; explicit override wins incl. trailing-slash handling), discovery URL + Bearer header + models/ prefix passthrough + dedup, 401/404 fail-closed, probe URLs, empty-key rejection, canBind false for gemini × all adapters. No real network.
- README.md, GUIDE.md, docs/HANDOFF.md — concise, honest; key source = AI Studio; Vertex out of scope.

## Rules
Read the existing five-kind implementation and tests before editing (they are the pattern). Zero runtime dependencies, ESM, node:test. No OAuth, no new auth modes, no secrets changes, no adapter claims, no registry instances. Explicit endpoints always win. Fail closed on missing/rejected keys with the existing errors.

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/providers-gemini.test.mjs test/providers-five.test.mjs test/providers-go-sumopod.test.mjs test/provider-registry.test.mjs test/provider-http.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts. Known pre-existing: test/architecture-view.test.mjs:432 can hit a 60s timeout under load — reproduces at base; do not delete/skip/weaken it; report if it reproduces.

## Delivery
Work only in your assigned worktree. No push, merge, restart or live registration. Report changed files, test outputs, diff reference, questions. No autonomous retry (budget 0); return blockers to the lead.
Placement: this machine (local), this project's current execution host.
