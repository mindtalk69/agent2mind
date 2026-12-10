# Task: Read aider's model from ~/.aider.conf.yml in the scan

Type: core

## Goal
aider publishes no model list, so Hermes rules its lane out with "model azure/gpt-5.5 availability unknown (the
agent publishes no model list); re-verify the lane", and `lane --reverify` needs a recorded run that cannot
happen while the lane is ineligible (assessment `asm-aider-discovery-notes-7317a0ba6610e355`, 2026-12-10).
aider's model is set in its own config file, `~/.aider.conf.yml`, as a top-level `model: azure/gpt-5.5` line.
Read it the way the scan already reads kimi's `default_model` from `~/.kimi-code/config.toml`: report it as
aider's current model and add it to `advertised`.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/scan.mjs
- test/aider-config.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM edit and `node --test`; no network.
- Skills to load: none
- Complexity and ambiguity: low; copy of an existing reader (kimi) and its wiring.
- Incorrect-result impact: moderate (a wrong value would make the aider lane look available for a model it does not run).
- Review depth: routine
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
- In scope, `src/scan.mjs`:
  1. Add `export function readAiderConfig(file = path.join(P.HOME, '.aider.conf.yml'))` directly after
     `readKimiConfig` (around line 389), same shape: returns `{ file, present, model }`. `model` is the value of
     a top-level `model:` key: a line matching `/^model:\s*["']?([^"'\s#]+)/m` (column 0 only, so an indented
     key or a `# model:` comment does not count; quotes and a trailing `# comment` are stripped). Missing file:
     `present: false, model: null`. File without the key: `present: true, model: null`.
  2. In `agentEntries`, next to `const kimi = readKimiConfig();` (around line 534), add
     `const aider = readAiderConfig();`.
  3. In the `model` chain (around lines 564-583), add a case right after the kimi case, same form:
     `def.id === 'aider' && aider.model ? { value: aider.model, source: '~/.aider.conf.yml' }`. It must stay
     after `modelFromFlags`, so an explicit `AIDER_FLAGS --model` still wins.
  4. In the `advertised` block (around lines 590-600), after the kimi line, add
     `if (def.id === 'aider' && aider.model && !advertised.includes(aider.model)) advertised.unshift(aider.model);`
- In scope, `test/aider-config.test.mjs` (new). Copy the style of `test/kimi-config.test.mjs` (tmp dir via
  `fs.mkdtempSync`), testing only `readAiderConfig`:
  - `model: azure/gpt-5.5` → `model === 'azure/gpt-5.5'`, `present === true`
  - quoted with a trailing comment, `model: "azure/gpt-5.5"  # coding lane` → `'azure/gpt-5.5'`
  - only `# model: x` and an indented `  model: y` under another key → `model === null`, `present === true`
  - missing file → `present === false`, `model === null`
  Do not add a `scanAgents()` test: the committed roster has no aider entry, so it would not find aider.
- Out of scope - do NOT touch:
  - any other agent's reader or model case; `src/discovery.mjs`, `src/headless.mjs`, `src/capabilities.mjs`
  - `data/*.json`, `docs/agents/fleet.json`, `env.sh`, `agent-dispatch`, `~/.aider.conf.yml`

## Acceptance criteria
- [ ] `readAiderConfig` exported from `src/scan.mjs` with the behaviour above
- [ ] the scan reports aider's config model as current (source `~/.aider.conf.yml`) and advertised, after `modelFromFlags`
- [ ] `test/aider-config.test.mjs` passes; `test/kimi-config.test.mjs` still passes
- [ ] `npm test` green

## How to verify
```bash
node --check src/scan.mjs && node --test test/aider-config.test.mjs test/kimi-config.test.mjs && npm test
```
