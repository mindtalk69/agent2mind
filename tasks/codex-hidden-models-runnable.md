# Task: JE5 — a hidden codex model the API still supports counts as runnable

Type: core

## Goal
Since JE4 (2026-12-04), the only model fault is "the worker cannot run its configured model". Four codex lanes pin
`gpt-5.6-sol`: sim-koreksi, smartlib-basic, agentcv and Agent_Socialmedia. Snapshot `918cd8f9b83a` marks
`modelAvailable: false` for each of them, so `configuration` and `model-available` fail and JEV will call codex wrong
there.

`~/.codex/models_cache.json` lists `gpt-5.6-sol` with `visibility: "hide"` and `supported_in_api: true`. Codex runs it
with `--model gpt-5.6-sol`; it is only absent from codex's own picker. `parseCodexModels` (src/providers.mjs:9) drops
every hidden row. That is right for the picker and the UI (test/providers.test.mjs:12 pins it), but wrong for "can
this lane run its pin". Today the cache has `hide` rows `gpt-reserve`, `gpt-5.6-sol`, `gpt-5.6-terra` and
`codex-auto-review`. The last one is codex's review pass, which is already listed in `CODEX_AUXILIARY_MODELS`
(src/fleet-audit.mjs:11).

Files:
- src/providers.mjs
- src/scan.mjs
- src/capabilities.mjs
- test/providers.test.mjs
- test/model-availability.test.mjs
- test/capabilities.test.mjs

## Classification and review
- Incorrect-result impact: high. It decides whether a lane counts as able to run, for JEV and the registry. Two
  independent reviewers.
- Base: main.

## Scope
1. **providers.mjs.** Keep `parseCodexModels` and its test unchanged. Add `export function
   parseCodexRunnableModels(j)`. It returns the slugs with `visibility === 'hide'`, `supported_in_api !== false`, a
   slug, and not in `CODEX_AUXILIARY_MODELS`, in cache order. Also add `codexRunnableModels()`, which reads the same
   file as `codexModels()`. Import the constant from `src/fleet-audit.mjs` (it imports only capacity.mjs and
   provider-credit.mjs). If that still creates a cycle, stop and report: do not copy the string.
2. **scan.mjs.** Every agent row the scan yields (sync and async paths, see ~536 and ~649) gets `runnable`: for codex,
   `codexRunnableModels()`; for every other agent, `[]`. Do not add these models to `models` or `advertised`: the
   picker and the dashboard keep their lists.
3. **capabilities.mjs.** Carry `runnable` onto each capabilities agent. In `findModelAvailabilityRow(agent, model)`:
   when no row matches and the agent is ready and dispatchable, and `model` is in `agent.runnable`, return
   `{ id: model, available: true, verified: false, hidden: true, reason: 'hidden in the agent picker; supported by its API' }`.
   Keep the order: a matching row wins first, then not-ready, then runnable, then not-advertised.
4. Change nothing in the registry, JEV or lane verification. With correct availability, JE4's checks are enough.

## Acceptance criteria (each a test)
- [ ] `parseCodexRunnableModels` on the four `hide` rows above, plus a hidden row with `supported_in_api: false` →
      `['gpt-reserve','gpt-5.6-sol','gpt-5.6-terra']`. No `codex-auto-review`, nothing unsupported, and no visible rows.
- [ ] The existing `parseCodexModels` test passes unchanged.
- [ ] `findModelAvailabilityRow` for a ready codex agent with `runnable: ['gpt-5.6-sol']` and visible rows without it →
      available true, hidden true.
- [ ] Same agent, model `gpt-9-unknown` → not advertised (available false), as today.
- [ ] Same model, agent not ready → the not-ready row, as today.
- [ ] A capabilities agent built from a scan row with `runnable` carries it, and its `models` list does not include
      the runnable ids.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/providers.mjs && node --check src/scan.mjs && node --check src/capabilities.mjs
node --test test/providers.test.mjs test/model-availability.test.mjs test/capabilities.test.mjs
npm test
```

## Existing tests that touch this area (checked before dispatch)
test/providers.test.mjs:12 pins hidden rows out of `parseCodexModels`; keep it. model-availability, capabilities,
capacity, lane, verify and scan-cli-models tests use `advertised`/`models`. They must not need changes, because
`models` and `advertised` stay the same. If one fails, stop and report it: do not edit files outside Files.

## Out of scope
- The model picker, the dashboard lists, lane `--reverify`, other agents' hidden models.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
