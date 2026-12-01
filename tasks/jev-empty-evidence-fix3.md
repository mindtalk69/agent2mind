# Task: JEV-R2 fix round 3: assessment suite fixtures supply capability evidence (JEV-R2-fix3)

Type: tests

## Goal
Branch `agent/grok/jev-empty-evidence-fix2-r7e479006250298cd` (head 443d57d) is correct and its targeted tests pass,
but `npm test` has 20 failures, all in `test/assessment.test.mjs`. Cause: the supervisor fixtures there have no
capability snapshot (`setup()` ~77 defaults `readRegistrySnapshot` to `() => null`; the separate setup ~633 also passes
`() => null`), so under the JEV-R2 rule the routing check now skips JEV (`no_evidence`) and the jobs no longer reach the
states these tests assert. These tests are about other behavior (dispatch, caching, restart, recovery, capacity, plan
gate), not about empty evidence, so they need fixtures with capability evidence. Production is unaffected: the live
registry has every agent2mind worker registered.

Files:
- test/assessment.test.mjs

## Spec
1. Add one small helper in `test/assessment.test.mjs` that builds a registry snapshot registering given agents for
   project `proj` (the shape `jevEvidence` in `src/capability-registry.mjs:580` reads: `version`, `models`,
   `workers[]` with `project`, `worker`, `key`, `lane`, `configured`, `observed`, `modelMatch`, `readiness`,
   `outcomes`; `test/assessor.test.mjs` on this branch has a working example). Make `setup()`'s default
   `readRegistrySnapshot` return it for the fixture's lanes, and use it in the setup at ~633 the same way.
   `readRegistryVersion` defaults stay as they are unless a test needs them to match.
2. Tests that are explicitly about a missing or changing snapshot keep their explicit overrides
   ("no registry snapshot: nothing is recorded or invented", the version-change tests).
3. "JEV receives the real values from the snapshot, and the request names it" (~474) asserts JEV is called with an
   unregistered candidate. Under JEV-R2 that is skipped by design. Rewrite it as two assertions: (a) with the worker
   registered, JEV is called and the evidence carries `capabilitySnapshot` and a `registered: true` candidate with the
   snapshot's values; (b) with the worker absent from the snapshot, JEV is not called and the JEV step records
   `no_evidence`. Do not make a live MS Decision call: disable the fallback for (b) via config or an injected stub.
4. No other test changes; no production change.

## Acceptance criteria
- [ ] `node --test test/assessment.test.mjs` passes.
- [ ] `npm test` green (0 failures).

## How to verify
```bash
node --test test/assessment.test.mjs test/assessor-fallback.test.mjs test/assessor.test.mjs && npm test
```

## Constraints
- Only the file above. No new dependency. No live JEV/MS/network calls.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
