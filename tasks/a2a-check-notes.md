# Task: AR5 — AR3 review notes: empty a2a name, dispatcher check, research step

Type: tail

## Goal
Three note-level findings from the AR3 gate (advisory adk-pilot N1/N2, muse N1). Each is latent today; fix
them before a second A2A agent is added.

1. **Empty endpoint name (adk-pilot N1).** `src/scan.mjs` ~line 525 checks `typeof def.a2a !== 'string'`. An
   empty or whitespace-only `a2a` passes that check and then gives `A2A endpoint '' is not configured`.
   Treat a non-string **or** a blank string (`!def.a2a.trim()`) as `a2a entry has no endpoint name`.
2. **Dispatcher check (adk-pilot N2).** `src/lane.mjs` ~lines 213-217 set `out.checks.dispatcher = 'a2a'` for
   A2A agents, but a `dispatcher` argument whose file has a branch for the same agent id then overwrites it
   with `'branch'`. When `match?.dispatchVia === 'a2a'`, skip the dispatcher-file checks entirely.
3. **Research step (muse N1).** `src/verify.mjs` ~lines 200-212 build a research step whose first command is
   `${a.bin} --help`. An A2A agent has `bin: null`, so this would render `null --help`. For A2A agents
   (`a.runtime === 'a2a'` or `a.dispatchVia === 'a2a'`, whichever this file already uses for its A2A checks),
   do not add the research check or step.

Files:
- src/scan.mjs
- src/lane.mjs
- src/verify.mjs
- test/agents-a2a.test.mjs
- test/lane.test.mjs
- test/verify.test.mjs

## Classification and review
- Incorrect-result impact: low (diagnostic text and check labels; no dispatch or gate behavior). One reviewer.
- Base: main.

## Acceptance criteria
- [ ] test/agents-a2a.test.mjs: an a2a entry with `a2a: ''` and one with `a2a: '   '` are not ready, with note
      `a2a entry has no endpoint name`.
- [ ] test/lane.test.mjs: an A2A lane checked with a dispatcher file that has a branch for that agent id keeps
      `checks.dispatcher === 'a2a'`.
- [ ] test/verify.test.mjs: an A2A agent with an unresolved `research` entry produces no `research` check and
      no step command containing `null`.
- [ ] CLI agents keep their current behavior in all three places (existing tests keep their assertions).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/scan.mjs && node --check src/lane.mjs && node --check src/verify.mjs
node --test test/agents-a2a.test.mjs test/lane.test.mjs test/verify.test.mjs
npm test
```

## Out of scope
- The A2A adapter, the review gate, `data/agents.json`, `src/agents.mjs` validation.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Temp state only in tests; no network, no real vault.
