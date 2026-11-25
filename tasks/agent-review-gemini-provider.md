# Task G2: Independent review — gemini-provider G1

Type: review
Plan: gemini-provider / revision 1; task G2.
Base: 8145013.

## Goal
Independently review the committed diff on branch `agent/muse/gemini-provider-g1` (commit `ba60f98`, worktree may need `git worktree` inspection or the branch directly — muse implemented it). Do not edit any implementation file. Produce `tasks/gemini-provider.review.md` with exact locations.

## What G1 claims
- `src/provider-kinds.mjs` — new `gemini` kind: label `Google Gemini (AI Studio)`, envKey `GEMINI_API_KEY`, endpointKey `GEMINI_BASE_URL`, default/base `https://generativelanguage.googleapis.com/v1beta/openai`, portal https://aistudio.google.com/docs/openai, docs https://ai.google.dev/gemini-api/docs/openai, authModes ['api-key'], hint names AI Studio key source (GOOGLE_API_KEY alias) and Vertex out of scope. No gooseId, no artwork.
- `src/provider-discovery.mjs` — `gemini` case in endpointFor: kind default, explicit operator endpoint wins, GET base + /models.
- `src/provider-vault.mjs` — gemini in probeUrl.
- `test/providers-gemini.test.mjs` (10 tests) — metadata, state exposure, validation, canonicalEndpoint, discovery URL/Bearer/models/-prefix passthrough/dedup, 401/404 fail-closed, probe URLs, empty-key rejection, canBind false × all adapters. No real network.
- README/GUIDE/HANDOFF — six vendors, AI Studio key source, Vertex out of scope, models/ prefix kept.

## Official reference (fetched 2026-11-25)
https://aistudio.google.com/docs/openai and https://ai.google.dev/api/models — OpenAI-compatible base `https://generativelanguage.googleapis.com/v1beta/openai/`, Bearer GEMINI_API_KEY (x-goog-api-key alone fails on this layer), GET /models returns ids with the `models/` prefix; Vertex AI (OAuth) is a different surface and intentionally out of scope.

## Recorded worker verification (spot-check, do not just trust)
- Scoped five-file suite: 59/59 pass. git diff --check clean. Full suite 969 tests: 968 pass, 0 fail, 1 cancelled (known pre-existing architecture-view:432 60s timeout, reproduces at base).

## Review checklist
- Endpoint correctness against the official docs (base path, /models join, trailing-slash handling in canonicalEndpoint).
- No invented model ids; `models/` prefix passthrough; fail-closed on missing/rejected keys with the existing errors.
- No secrets in payloads/logs; probe is read-only; 401/404 behavior unchanged.
- No adapter (canBind) broadening; no unrelated edits; docs honest (AI Studio source, Vertex exclusion).
- Run the scoped suites yourself and record actual output.

## Verdict
End the review file with one of: `ACCEPT` (0 blocking), `ACCEPT WITH NONBLOCKING` (list), or `REJECT` (blocking findings with exact locations and suggested fixes).

## Delivery
Write ONLY `tasks/gemini-provider.review.md` (in your worktree; it will be committed for you). No push, no merge, no dispatch, no implementation edits. No autonomous retry (budget 0); return blockers to the lead.
Placement: this machine (local), this project's current execution host.
