# Independent review — capabilities-credit-isolation (2026-12-01)

- task: capabilities-credit-isolation
- base: 2267a3b1641fb0dfd1b7c63f74b3d6424b8f9062
- head: e726e15c5130b92986ed364408438976d84537f5
- reviewer: codebuddy/hy3
- scope: read-only review of `git diff 2267a3b1641fb0dfd1b7c63f74b3d6424b8f9062 e726e15c5130b92986ed364408438976d84537f5`; only this report and its `.verdict.json` were written
- verdict: **accept** (no findings — no blocking, should-fix, or note findings)

## Diff under review

Two files, +25/−5:

- `src/capabilities.mjs:217-220`: `buildCapabilities` gains a `providerCredits = readProviderCredits()` destructured parameter, placed immediately before `generatedAt`.
- `src/capabilities.mjs:225-228`: the live `readProviderCredits()` call that used to sit inside the `buildCapacity({...})` argument is replaced by the new `providerCredits` variable.
- `test/capabilities.test.mjs:32,84,98,122,131`: every pre-existing `buildCapabilities` call now passes `providerCredits: null` explicitly, so no test call falls through to the live-file default.
- `test/capabilities.test.mjs:197-209`: a new test builds two capability snapshots from identical options — one with `providerCredits: null`, one with a DeepSeek `{ status: 'empty', available: false }` entry — and asserts the tail recommendation order flips from `['dsh','codex']` to `['codex','dsh']`.

The change is surgical: `readProviderCredits` was already imported at `src/capabilities.mjs:6`, so no import churn was needed; all callers use option objects rather than positional arguments, so inserting the parameter before `generatedAt` breaks none of them; production behavior is unchanged because callers that omit `providerCredits` still get the live read via the default.

## Acceptance criteria mapping

| Criterion | Result |
|---|---|
| With `data/provider-credits.json` deepseek = `{ "status": "empty", "available": false }`, `node --test test/capabilities.test.mjs` passes and the test does not read that file | pass — 9/9 tests pass with that file present; instrumented `fs.readFileSync` probe recorded zero reads of the file during the whole test file (see Checks) |
| The new credits-input test passes | pass — `an injected empty DeepSeek balance lowers dsh in tail recommendations` is `ok 9`; it fails on the reviewed base (8 pass / 1 fail), so it genuinely exercises the new input rather than passing vacuously |
| `npm test` green | pass — 1605 tests, 1605 pass, 0 fail with the empty-DeepSeek credits file present; working tree is clean after removing the temporary fixture |

The mechanism is sound end to end: `buildCapabilities` forwards the injected object to `buildCapacity` (`src/capacity.mjs:244-248,288-299`), where an `empty` DeepSeek status sets `tokenHeadroom = 'exhausted'`; `scoreRow` at `src/capabilities.mjs:148-149` applies a −30 penalty, which is what reorders the two tail candidates. Passing `null` is consistent with `buildCapacity`'s own default and with `readProviderCredits()` returning `null` when the file is absent, so existing assertions keep their meaning.

## Checks performed

- `git diff 2267a3b1641fb0dfd1b7c63f74b3d6424b8f9062 e726e15c5130b92986ed364408438976d84537f5` — inspected in full, plus `git diff --stat`/`--numstat` (2 files, 25 insertions, 5 deletions).
- `Read` of the full `src/capabilities.mjs`, `src/capacity.mjs`, `src/provider-credit.mjs`, `test/capabilities.test.mjs`, `docs/review-verdict.md`, and the karpathy-guidelines skill; `Grep` of all 15 `buildCapabilities(` call sites across src/ and test/.
- `node --test test/capabilities.test.mjs` (no credits file) → 9 tests, 9 pass, 0 fail.
- Created a temporary `data/provider-credits.json` with a fresh `at` and `providers.deepseek = { "status": "empty", "available": false }`, then reran `node --test test/capabilities.test.mjs` → 9 pass, 0 fail.
- Isolation probe: preloaded an `fs.readFileSync` wrapper that appends to a marker file whenever a path containing `provider-credits.json` is opened. Under that preload, the capabilities test produced **no** marker entries; a control `buildCapabilities({ ...without providerCredits })` produced one, as did a direct `readProviderCredits()`. This confirms the probe works and that the test's explicit `null` arguments prevent the default from being evaluated.
- Base reproduction: extracted `2267a3b` to a scratch directory, copied in the head `test/capabilities.test.mjs`, and ran the same test file → 8 pass, 1 fail, the failure being the new credits-input test. The temporary fixture and scratch directory were removed afterward.
- `npm test` with the empty-DeepSeek credits file present → 1605 tests, 1605 pass, 0 fail (about 48 s). `git status --short` is empty after cleanup.
- `package.json` defines no lint script (`lint: NONE`), so no linter was available to run.

Karpathy-guidelines check: the stated commands were treated as the success criteria and run directly rather than reasoned about; the file-read claim was made falsifiable with an instrumented probe and a positive control; no speculative generality or adjacent cleanup was requested or introduced.

## Findings

**No findings.** There are no blocking, should-fix, or note findings for this diff. The parameter is wired correctly, the injected fixture travels from `buildCapabilities` through `buildCapacity` and `scoreRow` to the recommendation, all six pre-existing test calls are isolated from the live credits file, and the full suite is green.

## Unverified areas

- Real provider behavior: only an injected `{ status: 'empty', available: false }` fixture was exercised; no live DeepSeek 402 response or real `refreshProviderCredits` write was observed.
- Production call path `src/server.mjs:276`, which omits `providerCredits` and therefore still uses the live-file default. The control probe confirmed the default reads the file, but the server endpoint was not run end to end.
- Other test files that call `buildCapabilities` without `providerCredits` (`test/capacity.test.mjs`, `test/model-availability.test.mjs`, `test/mcp.test.mjs`, `test/codebuddy-settings.test.mjs`, `test/capability-registry.test.mjs`) remain coupled to the live file by design of this scoped change. `npm test` passed with an empty-DeepSeek file present, so this did not surface as a failure, but isolating those files was outside the reviewed scope.
- No linter execution: `package.json` has no lint script.
