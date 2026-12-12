# Task: the scan advertises every model in pi's models.json, not only pi's default

Type: core · Impact: moderate (routing eligibility for pi)

## Problem (2026-12-13)
`src/scan.mjs` builds pi's advertised models from the provider catalog, the orca catalog and
`modelsFor(def)`, plus pi's **default** (`readPiSettings()` → `~/.pi/agent/settings.json`
`defaultProvider`/`defaultModel`, ~line 601). It never reads `~/.pi/agent/models.json`. That file
declares the custom provider models pi can run:
`providers.azure.models[].id` = gpt-6.1-sol, gpt-6-luna, gpt-6-astra, grok-4.7.

So when pi's default changed to `grok-4.7` (2026-12-13 00:02), the lane pin `azure/gpt-6-astra`
turned "not advertised by this agent", and Hermes refused pi although `pi --model
azure/gpt-6-astra` works. The operator restored the default as a stopgap. This task removes the
dependency on the default.

## Change
- `src/scan.mjs`: `export function readPiModels(file = path.join(P.HOME, '.pi', 'agent', 'models.json'))`.
  - It returns the qualified ids `<provider>/<id>` for every `providers.<provider>.models[]` entry
    that has a string `id`.
  - A missing file, invalid JSON, or an unexpected shape returns `[]`. Never throw.
  - Read only ids. Never return or log any other field: the file can hold base URLs and key
    references.
- Add those ids to pi's `advertised` list where the pi default is added (~601), deduplicated and
  keeping order. Use `qualifyPiModel` for consistency.
- No change to how the **current** model is chosen.

Files: src/scan.mjs, test/scan-pi-models.test.mjs

## Tests (`test/scan-pi-models.test.mjs`, temp files only; never read the real ~/.pi)
- A models.json with two providers gives qualified ids in order.
- Missing file, invalid JSON, `providers` not an object, entries without `id` → `[]` or a skip, no
  throw.
- The result has no field other than the ids, even when the entries carry `baseUrl`/`apiKey`.
- An integration check through the scan's pi path with an injected home or file: a model that
  exists only in models.json shows `available: true` when the default is a different model.

## How to verify
```bash
node --check src/scan.mjs && node --test test/scan-pi-models.test.mjs && npm test
```
