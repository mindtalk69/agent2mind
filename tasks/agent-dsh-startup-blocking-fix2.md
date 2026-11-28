# Fix 2: startup-blocking-fix — a new test fails deterministically; do not duplicate the agy fallback list

Type: core
Base: branch `agent/dsh/startup-blocking-fix` (your branch). Commit on top of it.

Files:
- src/scan.mjs
- src/agy.mjs
- test/startup-responsive.test.mjs

## Blocking: the verify command fails
`node --test test/startup-responsive.test.mjs` fails every run (lead ran it twice):
`not ok 5 - a spend worker that exits 0 without a result rejects the state refresh` —
`The input did not match the regular expression /create:exit0/. Input: ''` (test/startup-responsive.test.mjs:379).
Find why the marker is not captured (preload/env not reaching the worker, stderr not collected, timing) and fix the test or the code
so the scenario is genuinely exercised. Report the real cause. Run the file 5 times; all must pass.

## Should-fix (lead): one source for the agy fallback models
`src/scan.mjs` now copies `FALLBACK` from `src/agy.mjs` ("Mirrors FALLBACK in src/agy.mjs"). Export it from `src/agy.mjs` and import it
in `src/scan.mjs` instead of duplicating the list.

## How to verify
```bash
node --check src/scan.mjs && node --check src/agy.mjs
for i in 1 2 3 4 5; do node --test test/startup-responsive.test.mjs || exit 1; done
npm test
```

## Constraints
No other changes; no new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=dsh branch=agent/dsh/startup-blocking-fix2 base=agent/dsh/startup-blocking-fix -->
