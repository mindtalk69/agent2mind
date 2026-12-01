# Independent review — jev-empty-evidence-fix3b (codebuddy/hy3)

- **task**: `jev-empty-evidence-fix3b`
- **brief title**: JEV-R2 fix round 3 — assessment suite fixtures supply capability evidence so npm test is green
- **base**: `443d57dbc8cf672230fcc2c056eee4d8c40e949d` — **head**: `11aab9944b793d45e3447c83479e675ca23e3b0f`
- **files changed**: `test/assessment.test.mjs` only
- **verdict**: **accept** — no blocking or should-fix findings; one note (F1)

## Summary

The diff is confined to the original deliverable. It adds one small `registrySnapshot(lanes, version)`
helper shaped to what `jevEvidence()` actually reads (`src/capability-registry.mjs:580-613`), wires it
as the default `readRegistrySnapshot` in both `setup()` and `secondRunner()`, passes `config` through
to `createAssessor`, and rewrites the two stale tests plus one rate-limit fixture so JEV sees at least
one registered candidate.

That is the correct fix for the current source contract: `assess()` short-circuits with
`no_evidence` when the snapshot is null or no candidate is registered (`src/assessor.mjs:13-25`), so
the old `readRegistrySnapshot: () => null` default made most of the suite block before JEV. The
updated `JEV receives the real values from the snapshot...` test now asserts every mapped field
(`registered`, `lane`, `configuredModel`, `reasoning`, `observedModel`, `modelMatch`,
`canRunConfiguredModel`, `ready`, `dispatchable`, `caveats`, `catalogFacts`, `loggedOutcomes`) against
the implementation, and adds an `absent` case that checks a snapshot with zero registered workers
produces no JEV call and `jev.error === 'no_evidence'` (with `fallback: false` so MS Decision is not
reached). The removed `candidates[0].registered === false` assertion is still covered in
`test/capability-registry.test.mjs:393` and `test/assessor-fallback.test.mjs:93,113,133`, so nothing
was dropped from the suite overall.

Regression check confirms the fixtures repair real staleness, not a weakened suite: running the
**base** test file against the head source fails 20 of 39 tests; the head test file passes all 39.

## Findings

### F1 — Default fixture still pairs a null recorded version with a non-null snapshot (note)

`test/assessment.test.mjs:91` still defaults `readRegistryVersion` to `() => null`, while the new
default `readRegistrySnapshot` at `test/assessment.test.mjs:64` carries version `abcabcabcabc`. In
most tests JEV therefore receives `evidence.capabilitySnapshot: 'abcabcabcabc'` while
`local.registryVersion`, `coordination.capabilitySnapshot`, and the `hermes.acknowledged` event all
say `null` — a combination production cannot produce, because `createAssessor` derives the version
from the snapshot when no override is supplied (`src/assessment.mjs:694`). The same mismatch is
visible in the rate-limit test at `test/assessment.test.mjs:676`.

This does not affect any assertion or either acceptance criterion: the one test that cares about
snapshot identity overrides both readers to `cafecafecafe` (`test/assessment.test.mjs:500`), and the
version-change tests override `readRegistryVersion` explicitly. It is recorded only because leaving
the pair inconsistent means the default fixtures would not catch a future regression where JEV
evidence and the recorded/coordination version diverge. Deriving the default version from the
snapshot (or passing both explicitly) would make the fixture mirror production.

## Checks performed

- `git diff 443d57d 11aab99` — exactly one file, `test/assessment.test.mjs`; only fixture defaults, the new helper, `config` pass-through, and stale assertions changed.
- `node --test test/assessment.test.mjs` → 39 tests, 39 pass, 0 fail.
- `node --test test/assessment.test.mjs test/assessor-fallback.test.mjs test/assessor.test.mjs` → 61 tests, 61 pass, 0 fail.
- `npm test` → 1597 tests, 1597 pass, 0 fail, 0 skipped.
- Regression meaningfulness: `git archive` of head into a temp dir with the **base** test file copied in → 20 fail / 19 pass; head file in the same tree → 39 pass. Temp dir removed afterwards.
- Manual trace of `jevEvidence` field mapping (`src/capability-registry.mjs:591-610`) against the new assertions (`test/assessment.test.mjs:505-517`), and of `capabilityEvidenceGap` (`src/assessor.mjs:13-25`) against the new `absent` case.
- Checked that `registered: false` coverage was not lost from the suite (it lives in `capability-registry.test.mjs` and `assessor-fallback.test.mjs`).
- Karpathy guidelines: the change is surgical and single-purpose; the one new helper is used by repeated setups rather than being speculative; success is defined by executable tests, both of which were run.

## Unverified

- No real capability-registry file was read. The hand-built `registrySnapshot` was checked against `jevEvidence`'s consumer contract, not field-by-field against a live `createRegistryStore().current()` output.
- No live JEV, MS Decision, or dispatcher call was made; all deps are mocked. `npm test` being green does not prove a real fleet snapshot supplies a registered worker for the task's project.
- No linter was run: `package.json` has no `lint` script and no eslint/biome/prettier config exists in the repo.
- Cross-runner behavior with the new `secondRunner` snapshot was only exercised through the existing restart tests, not with a real second process.
