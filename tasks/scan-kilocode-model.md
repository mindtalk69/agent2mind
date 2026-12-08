# Task: scan reports kilocode's real model (azure/gpt-6-astra)

Type: core

## Goal
`node src/cli.mjs scan` shows kilocode with `model: null`, `provider: vendor`, and one model entry
`{ id: null, available: false }`. Yet a headless `kilocode run --auto` runs on
**azure/gpt-6-astra**: its log says `providerID=azure modelID=gpt-6-astra agent=code`.

kilocode (v7.8.40, an opencode fork) keeps the selected model outside anything the scan reads:
- `~/.local/state/kilo/model.json`, written by its own model picker, for example
  `{"model":{"code":{"providerID":"azure","modelID":"gpt-6-astra"}},"recent":[...]}`. The key is the
  agent mode; headless `run` uses `code`.
- `~/.config/kilo/kilo.jsonc` may set a top-level `"model": "<provider>/<model>"`. When present, it
  wins (opencode semantics). Today it has no `model` key. The file is JSONC (comments allowed).

Change, following `readCodebuddySettings` (`src/scan.mjs` around line 399) and its use in the model
chain (around lines 542–560):
1. Add `export function readKiloModel({ configFile, stateFile } = {})`, with defaults
   `~/.config/kilo/kilo.jsonc` and `~/.local/state/kilo/model.json` under `P.HOME`. It returns
   `{ model, source }`:
   - config `model` (a string with a `/`) → `source: '~/.config/kilo/kilo.jsonc'`;
   - else state `model.code` → `"<providerID>/<modelID>"`, `source: '~/.local/state/kilo/model.json'`;
   - else `{ model: null, source: null }`.

   Strip `//` and `/* */` comments before `JSON.parse`, but never inside strings (the `$schema`
   URL contains `//`). An unreadable or invalid file gives `null` and never throws.
2. In the model chain, for `def.id === 'kilocode'` with no model from flags, use this reader (after
   `modelFromFlags`, like kimi and codebuddy). Add the model to `advertised`, as codebuddy does.
3. Make sure the capacity provider for kilocode comes from the model prefix (`azure`), not the
   roster's `vendor`. Check how `providerSource: 'model prefix'` is derived for other agents and
   reuse it. If that needs a change outside `src/scan.mjs`, stop and report instead.

Tests (new `test/scan-kilocode.test.mjs`, temp files only):
- state only → `azure/gpt-6-astra` from the state file;
- a config `model` overrides the state;
- a JSONC config with comments and a `$schema` URL parses;
- missing or invalid files → `null`, no throw.

Files:
- src/scan.mjs
- test/scan-kilocode.test.mjs

## Context
- Skills to load: none.
- Do not edit `data/agents.json` (it has the operator's uncommitted edits).
- Never read the real home directory in tests.
- Run `npm test` before reporting.

## Classification and review
- Required capabilities: core; Node ≥20. Complexity: low. Impact: moderate (routing evidence).
- Review: an independent reviewer through Hermes.
- Base: main.

## Acceptance criteria
- [ ] The tests pass. `npm test` gives 0 fail.
- [ ] After merge, `node src/cli.mjs scan` shows kilocode `model: azure/gpt-6-astra` (the orchestrator
      checks this).

## How to verify
```bash
node --check src/scan.mjs
node --test test/scan-kilocode.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.
