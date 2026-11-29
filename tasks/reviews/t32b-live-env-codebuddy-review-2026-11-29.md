# Independent review — T32b live-env (codex result)

- Brief: `tasks/agent-codex-t32b-live-env.md`
- Scope: `git diff f4d9b01 60654ce` (base `f4d9b01`, head `60654ce`), read-only review
- Reviewer: `codebuddy/hy3`
- Guidelines: AGENTS.md § "Current direction" rule 10 and `.agents/skills/karpathy-guidelines/SKILL.md` (think before coding / simplicity / surgical / verify)
- **Verdict: accept** (no blocking or should-fix findings)

## What the branch changes

Three files, exactly the brief's `Files:` allowlist (no scope creep, no new dependencies):

- `src/verify.mjs:118-122` adds `runLiveCommand`, a fixed-string `bash -c '[ -f "$1" ] && . "$1"; shift; exec "$@"'` wrapper, and makes it the default `runLive` (`src/verify.mjs:147`). `$0`=a2m-live, `$1`=ENV_FILE, then `bin` and every argv element follow as positional parameters; nothing is interpolated into the script string. A comment at `src/verify.mjs:134` records why the `OK` check is required (kilo exits 0 on provider errors).
- `src/scan.mjs:4,62-77` switches `probeBin` from stdout-only `execFileSync` to `spawnSync`, setting `help = stdout + stderr` on every path, so help printed to stderr (kilo `run --help`) is no longer lost.
- `test/run-template.test.mjs:70-86,196-211,114-117` adds a probeBin stderr-help fixture and a default-`runLive` fixture that sources a temp env.sh, checks argv literally (`$(touch x)` stays a literal argument) and checks no file was created; also cleans up the shared env.sh fixture after the earlier test.

## Verification performed (actual output)

- `node --test test/run-template.test.mjs` → **11 tests, 11 pass, 0 fail** (incl. the two new tests: `probeBin captures stderr help on success and both streams on failure`, `default live Verify sources env.sh and passes template arguments literally`).
- `npm test` → **1495 tests, 1494 pass, 1 fail**. The single failure is `not ok 422 - codebuddy takes --model and reads its model list from --help` (`test/codebuddy-settings.test.mjs:58`, expected `--model`, actual `''`). See **N1** — it is pre-existing and not caused by this diff.
- No live model calls or network in tests (fake bins; the POST route test stubs `globalThis.fetch` to throw). `npm test` is the project's only test/lint script (`package.json`); there is no separate linter.

## Findings

### N1 — note — `test/codebuddy-settings.test.mjs:58` (pre-existing failure, not this change)

`npm test` is not fully green: the one failure asserts `byId('codebuddy').flag === '--model'` but the tracked `data/agents.json` still has `flag: ""` / `flagVerified: false` for codebuddy (the T33 source-of-truth in `src/agents.mjs` already says `--model`). Evidence this is unrelated to the reviewed diff: `data/agents.json` is byte-identical at base `f4d9b01` and head `60654ce` (`git diff` reports no change), both commits carry the same roster source, and the diff touches only `src/scan.mjs`, `src/verify.mjs`, `test/run-template.test.mjs` — none of which define `byId()` or the codebuddy roster. This is the T33 tracked-roster bug fixed on main after this branch's base; the implementer's 1494/1495 result is accurate. Do not attribute it to T32b.

### N2 — note — `src/scan.mjs:68-75` (stderr now parsed on success too)

Concatenating stderr on success is required by the brief (kilo prints help to stderr and exits 0), but it also applies to every other CLI. Concrete scenario: a CLI prints clean help to stdout and exits 0, while a warning on stderr says `WARN: --model is ignored` — `modelFlag` now becomes `--model` from that warning, so `verifyAgent`'s model-flag check (`src/verify.mjs:171`) passes and `discovery.mjs:55-56` marks the flag verified/changes the discovered flag, even though the real help never advertised `--model`; likewise a stderr line containing "provider" can win the `providerLine` shown in the UI/probe route. This is the accepted tradeoff of the brief's "stdout + stderr" instruction, the regexes are unchanged, and no such live binary was observed — not a blocking finding, recorded for visibility.

## Checks performed

1. Inspected the full `git diff f4d9b01 60654ce`; changed files are exactly the brief's allowlist, no dependency or config changes.
2. `node --test test/run-template.test.mjs`: 11/11 pass.
3. `npm test`: 1495 tests, 1494 pass, 1 fail (N1); identified and root-caused the failure against `data/agents.json`.
4. Verified the `bash -c` script is a fixed literal with `bin`/argv as positional parameters (`exec "$@"`), so a template token is never interpolated; the new test asserts `$(touch x)` stays literal, exact argv is preserved, and no `x` file is created.
5. Verified missing env.sh is tolerated: `[ -f "$1" ] && . "$1"` skips sourcing when the file is absent, then `shift; exec "$@"` still runs; the POST Verify route test uses a fresh HOME with no env.sh and still passes its live check.
6. Verified the pass rule: `execFileSync` returns stdout and throws on non-zero exit, so a pass requires exit 0 **and** `OK` in stdout (`src/verify.mjs:133-136`); stderr cannot manufacture the `OK`, and the new comment records the provider-error rationale.
7. Verified the `bash -c` wrapper is only the default: callers that inject `runLive` (existing tests, programmatic use) are unaffected.
8. Compared `spawnSync` with the old `execFileSync`/catch for help extraction: non-zero exit, ENOENT and timeout all leave `stdout`/`stderr` populated (or empty) in both paths, so `modelFlag`/`effortFlag`/`providerLine`/`help` get equivalent input; the code ignores `result.error`/`result.status`, which is fine for help text, and the empty `catch {}` is now dead but harmless.
9. Traced all `probeBin` consumers (`verify.mjs`, `discovery.mjs`, `server.mjs` probe route, `app.js` probe UI) and the headless `required` check for the stderr effect recorded in N2.
10. Checked the diff against the four karpathy rules: minimal and focused, no speculative abstraction, no adjacent refactors, and regression tests added for both reported bugs.

## Areas not verified

- No real `kilocode` 7.8.40 binary was available; stderr-help behavior was validated only with a fake fixture (constraints forbid live model calls / external network).
- Sourcing the real `~/.config/agent2mind/env.sh` on the live server (Azure env vars) was not exercised; tests use a temp env.sh with a single export.
- No live CLI stderr was sampled, so the N2 false-positive scenario was reasoned about rather than observed.
- The 120 s live timeout and signal/partial-output behavior of `spawnSync` under a real hanging CLI were not exercised.
