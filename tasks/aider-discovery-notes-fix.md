# Task: Fix the aider flagNote assertion (aider-discovery-notes, fix 1)

Type: core

## Goal
On `agent/aider/aider-discovery-notes-r1bb3dd99e4bc6c65` (commit 9dab2aa) the `src/discovery.mjs` change is
correct, but one new assertion in `test/discovery.test.mjs` fails:

```
not ok 9 - aider is offered with a template-ready one-shot command
  The input did not match the regular expression /openai\.azure\.com/. Input:
  'discovered --model; verify the default model'
```

The original brief was wrong here, not the worker: `candidateOf()` in `src/discovery.mjs` (line ~69) always
replaces `flagNote` on a discovered candidate with the probe text, so `out[0].flagNote` never holds the
`DISCOVERABLE` note. `orNote` is passed through unchanged (`...k`), so the `orNote` assertion is fine.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- test/discovery.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM test edit; `node --test`; no network.
- Skills to load: none
- Complexity and ambiguity: low; one line.
- Incorrect-result impact: low (test only).
- Review depth: routine
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: agent/aider/aider-discovery-notes-r1bb3dd99e4bc6c65 (9dab2aa)
- Head or immutable artifact: <fill at review handoff>

## Scope
- In scope: `test/discovery.test.mjs`, in the test `aider is offered with a template-ready one-shot command`,
  replace exactly this line:
  `  assert.match(out[0].flagNote, /openai\.azure\.com/);`
  with:
  `  assert.match(DISCOVERABLE.find((k) => k.id === 'aider').flagNote, /openai\.azure\.com/);`
  `DISCOVERABLE` is already imported on line 3. Keep the `orNote` assertion as it is.
- Out of scope - do NOT touch: `src/discovery.mjs` and every other file.

## Acceptance criteria
- [ ] `node --test test/discovery.test.mjs` passes (10/10)
- [ ] `npm test` green

## How to verify
```bash
node --test test/discovery.test.mjs && npm test
```
