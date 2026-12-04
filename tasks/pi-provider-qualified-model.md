# Task: PI1 — pi's model is provider-qualified (azure/grok-4.7) in env.sh and in the scan

Type: core

## Goal
Operator 2026-12-04: pi now uses Azure Foundry with grok-4.7 (`~/.pi/agent/settings.json`: `defaultProvider: "azure"`,
`defaultModel: "grok-4.7"`). Two problems follow:

1. Apply wrote `export PI_FLAGS="${PI_FLAGS---model grok-4.7}"`. pi has six authenticated providers serving that name and
   refuses: `Model "grok-4.7" is ambiguous across providers: azure/grok-4.7, github-copilot/grok-4.7, … Use --provider or
   provider/model.` So every unpinned pi dispatch fails. `pi --model azure/grok-4.7 -p "reply with the word ok"` works.
2. The 10 project pi lanes are now pinned to `azure/grok-4.7` (operator decision, done by the Orchestrator). `node src/cli.mjs
   lane <project> --lane "tests & CI" --agent pi --reverify` refuses: `pi does not list azure/grok-4.7`, because the scan
   (src/scan.mjs ~516-517, ~537) reports pi's model as the bare `defaultModel` (`grok-4.7`).

Files:
- src/scan.mjs
- src/strategy.mjs
- test/scan.test.mjs
- test/strategy.test.mjs

## Classification and review
- Incorrect-result impact: moderate (pi only; wrong value breaks pi dispatch). One independent reviewer.
- Base: main.

## Scope
1. **Scan.** When `readPiSettings()` has both `provider` and `model`, and `model` contains no `/`, pi's model value and the
   advertised entry become `<provider>/<model>` (`azure/grok-4.7`). A model that already contains `/` (OpenRouter ids such as
   `nvidia/nemotron-3-ultra-550b-a55b:free`, or an already-qualified id) is left unchanged.
2. **env.sh flags.** In `compose()` (src/strategy.mjs ~220), for agent `pi`: when the model has no `/` and pi's settings name a
   `defaultProvider`, emit `--model <defaultProvider>/<model>`. Read the settings through the existing `readPiSettings`
   (export or reuse; allow injection through `opts.piSettings` for tests, as `opts.codexConfig` does for codex). Other agents
   unchanged.
3. Do not touch the pi provider adapter, settings writing, project fleet files, or env.sh by hand.

## Acceptance criteria (each a test)
- [ ] Scan with settings `{defaultProvider:'azure', defaultModel:'grok-4.7'}` → pi model value `azure/grok-4.7`, and it is
      in pi's advertised list.
- [ ] Scan with `{defaultProvider:'openrouter', defaultModel:'nvidia/nemotron-3-ultra-550b-a55b:free'}` → unchanged.
- [ ] `compose({id:'pi', modelFlag:'--model', model:'grok-4.7'}, {piSettings:{provider:'azure', model:'grok-4.7'}})` →
      `--model azure/grok-4.7`.
- [ ] Same with model `azure/grok-4.7` → not doubled; with no settings → `--model grok-4.7` (unchanged).
- [ ] Codex/goose compose tests unchanged; `npm test` green.

## How to verify
```bash
node --check src/scan.mjs && node --check src/strategy.mjs
node --test test/scan.test.mjs test/strategy.test.mjs
npm test
```

## Existing tests that touch this area
test/scan.test.mjs, test/scan-async.test.mjs, test/strategy.test.mjs, test/codex-config.test.mjs, test/goose-config.test.mjs
(compose). Outside-Files tests must pass unchanged; if one fails, stop and report.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
