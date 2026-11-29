# Independent review: t32b-live-env (codex `60654ce` vs base `f4d9b01`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t32b-live-env` (brief `tasks/agent-codex-t32b-live-env.md`, committed on `main` at `f4d9b01`)
- **Base:** `f4d9b01` (`brief: T32b follow-up (live test sources env.sh; probe reads stderr help)`)
- **Head:** `60654ce` (`agent(codex): agent/codex/t32b-live-env`, one commit)
- **Verdict:** **ACCEPT** — no blocking findings. Both brief objectives are implemented as specified: the default live test now runs the configured argv through the same `bash -c` env.sh bootstrap a real dispatch uses, and `probeBin` now combines stdout + stderr. The new tests exercise the env.sh source, literal `$(...)` argv, and stderr-only help. Focused suite is 11/11; `npm test` is 1494/1495, and the sole failure is the pre-existing T33 `codebuddy` roster mismatch (`data/agents.json`), which this diff does not touch and which `main` fixes after the base. Two notes: the stderr concatenation is unconditional (residual noise risk for flag/provider parsing) and the pre-existing test failure should not be charged to this change.
- Read-only review. Only the two report files were written. No implementation file was modified, no server was started on 7317/7417, and no external network was used. Probes used temp directories that were removed.

## Context

The brief is a small T32b follow-up with two defects found on the live server:

1. **Live test environment.** `src/verify.mjs`'s default `runLive` ran the CLI directly with the service environment, while a real dispatch runs inside `/usr/local/bin/agent-dispatch`, which sources `~/.config/agent2mind/env.sh` first. Kilo's Azure provider needs variables from that file, so the live test failed although a shell that sourced `env.sh` printed OK. The brief requires `execFileSync('bash', ['-c', '[ -f "$1" ] && . "$1"; shift; exec "$@"', 'a2m-live', P.ENV_FILE, ...argv], { cwd: <fresh mkdtemp>, timeout: 120000, stdio: ['ignore','pipe','pipe'], encoding: 'utf8' })`, with argv as positional parameters (never interpolated), and keeps the pass rule **exit 0 AND stdout contains OK** (with a comment saying kilo exits 0 on provider errors).
2. **Help on stderr.** `src/scan.mjs`'s `probeBin` used `execFileSync` and kept only stdout on success. Kilo 7.8.40 prints `run --help` to stderr and exits 0, so the help was empty and Verify reported "subcommand help is missing --auto". The brief requires `spawnSync` with the same timeout/args and `help = stdout + stderr` on success and failure.

The brief's `Files:` allowlist is exactly `src/verify.mjs`, `src/scan.mjs`, `test/run-template.test.mjs`.

## Scope and diff

- `git diff --stat f4d9b01 60654ce` = **3 files, +50/−4**: `src/scan.mjs` (+7/−2), `src/verify.mjs` (+9/−1), `test/run-template.test.mjs` (+38/−1).
- `git diff --name-status f4d9b01 60654ce` = `M src/scan.mjs`, `M src/verify.mjs`, `M test/run-template.test.mjs` — all three are in the brief's `Files:` allowlist; no out-of-scope file is touched.
- `git diff --check f4d9b01 60654ce` is clean; no `package.json`/lockfile change, no new dependency, no secret. The diff changes no data or roster file.
- The commit is one commit on top of the base, and the working tree for this review is clean.

## What changed

1. **`src/verify.mjs:118-122`** adds the default runner:

```js
function runLiveCommand(bin, args, options) {
  return execFileSync('bash', [
    '-c', '[ -f "$1" ] && . "$1"; shift; exec "$@"', 'a2m-live', P.ENV_FILE, bin, ...args
  ], options);
}
```

   `src/verify.mjs:147` changes the default from `runLive = execFileSync` to `runLive = runLiveCommand`. `src/verify.mjs:134` adds the requested comment: "Kilo can exit 0 on provider errors, so require OK on stdout as well." The existing `liveCheck` body (`:124-144`) still calls `runLive(bin, args, { cwd, timeout: 120000, stdio: ['ignore','pipe','pipe'], encoding: 'utf8' })` and keeps `output.includes('OK')`.

2. **`src/scan.mjs:67-70`** replaces the `execFileSync`/catch pair with `spawnSync` and `help = (stdout ?? '') + (stderr ?? '')`; `modelFlag`, `effortFlag` and `providerLine` (`:73-75`) are unchanged and now see the combined text. The `version` probe (`:72`) is unchanged.

3. **Tests.** `test/run-template.test.mjs:70-85` adds the stderr-help fixture: `run --help` prints `--auto --model` to stderr and exits 0; the test asserts `probe.help === '--auto --model\n'` and `modelFlag === '--model'`, plus the combined `Usage:\n--model\n` output for a non-zero top-level `--help`. `test/run-template.test.mjs:196-211` adds the default-live test: a temp `env.sh` exports `A2M_TEST_LIVE_ENV=sourced`, the fake bin prints OK only when that variable is set, `$#` is 2, `$1` is the literal `$(touch x)`, `$2` is the prompt, and no `x` file exists; `verifyAgent(..., { live: true })` uses the default `runLive` and must pass. `:117` adds a `t.after` cleanup for the existing env.sh test so the new test controls the file.

## Lead-note checks

### 1. Fixed script string, positional argv, no interpolation

- The `-c` script is the fixed literal `[ -f "$1" ] && . "$1"; shift; exec "$@"`. `a2m-live` is `$0`; `P.ENV_FILE` is `$1`; `bin` and every composed flag / the prompt follow as `$2..$n`. `exec "$@"` is quoted, so each positional parameter remains exactly one argv element (`src/verify.mjs:118-122`).
- There is no `bash -c` string built from `bin`, flags, or prompt. The only pre-existing tokenization is `compose(strategy).split(/\s+/)` at `src/verify.mjs:130`; that decides how flags are split before they become positional parameters, and it does not put them into the script string or re-parse them in the shell.
- The new test proves the boundary concretely: the template token is `$(touch x)`, the fake bin requires it to arrive literally as `$1`, and the fixture prints no `OK` if `x` exists (`test/run-template.test.mjs:196-211`). The test passes (`ok 10` in the focused run).
- **env.sh missing is tolerated.** `[ -f "$1" ] && . "$1"` is a list whose failure status is discarded by the following `;`; `bash -c` runs without `set -e`, so `shift; exec "$@"` still runs when the file is absent. This mirrors the installed dispatcher, which has the same `[ -f ... ] && . ...` shape at line 28, *before* its `set -euo pipefail` (read from `/usr/local/bin/agent-dispatch`). The existing `POST Verify ...` test runs the child verify with a `HOME`/`AGENT2MIND_STATE` that has no `env.sh` and passes, so absence is exercised in the suite, not just argued.
- **Path match in the default deployment.** `P.ENV_FILE` is `STATE_DIR/env.sh` (`src/paths.mjs:10`); `STATE_DIR` defaults to `HOME/.config/agent2mind`, and `deploy/agent2mind.service` does not set `AGENT2MIND_STATE`. That is the same `$HOME/.config/agent2mind/env.sh` the dispatcher sources.

### 2. Pass rule still exit 0 AND OK

- `execFileSync` throws on a non-zero exit, so `liveCheck`'s `catch` (`src/verify.mjs:138-140`) returns a `fail` check; only a zero exit reaches `output.includes('OK')` (`:135`). The added comment at `:134` states why the OK check matters for kilo. `output` is the stdout string returned by `execFileSync`; the child's stderr is not part of the OK check.
- Existing coverage still exercises the two negative paths: a thrown command fails, and a zero-exit output without `OK` fails (`test/run-template.test.mjs:187-193`). The new test exercises the positive path with the default runner.

### 3. `probeBin` stderr concatenation and every caller that parses `help`

- `src/scan.mjs:67-70` now combines stdout and stderr for **all** outcomes. The parsing consumers are `modelFlag`, `effortFlag`, `providerLine` (`:73-75`); `verifyAgent`'s model-flag check and headless `required` check (`src/verify.mjs:171-176`); `discovery.mjs:55-70` (`modelFlag`, `providerLine`); and the `/api/agents/probe` endpoint (`src/server.mjs:1242-1244`), whose result `public/app.js:10769` displays.
- **Empirical check of installed CLIs.** I ran the same `spawnSync` probe for the 15 installed agent CLIs with their registry / `HEADLESS.helpArgs` arguments and compared the old success rule (stdout only) with the new rule (stdout + stderr). The only parsed-field change was **`agy`**: its help goes entirely to stderr (3511 bytes, status 0), so at base `modelFlag`/`effortFlag` were `null`; the new code finds `--model` and `--effort`. That is a fix of the same class of bug, not a regression. `codex` has 103 bytes of stderr on success (`WARNING: proceeding, even though we could not create PATH aliases: Read-only file system`) and `muse` has 116 bytes (update-check `EROFS`), but neither contains a `--model`/`--effort`/provider token, so no parsed field changed. Every other CLI that ran cleanly was unchanged. `kilocode`, `opencode`, `goose` and `pi` could not be sampled cleanly in this review sandbox because their `HOME` is read-only and they failed on state-directory writes; their stream behavior is taken from the brief/code, not from a clean run.
- `verifyAgent`'s headless check uses `help.includes(...)`, so extra stderr can only add help text; it cannot hide a required token. `providerLine` is "first line containing provider", so a stderr warning could displace a stdout line if the stdout help has no provider line; none was observed. **See N1** for the residual risk.

### 4. `spawnSync` timeout/error handling versus the old catch

I compared the old `execFileSync` + catch and the new `spawnSync` code directly with fake binaries (same `timeout: 300`, `encoding: 'utf8'`, piped stdio):

| case | old (`execFileSync`, success = stdout only) | new (`spawnSync`, stdout + stderr) | regression? |
|---|---|---|---|
| exit 0 | `"out\n"` | `"out\nerr\n"` | intended (brief asks for both streams) |
| exit 3 | `"out\nerr\n"` | `"out\nerr\n"` | none |
| timeout (`sleep 5`, 300 ms) | `"out\nerr\n"` | `"out\nerr\n"`, `error.code = ETIMEDOUT` | none |
| unreadable/non-executable | `""` | `""`, `error.code = EACCES` | none |

- `spawnSync` reports spawn/timeout failures in its return value instead of throwing, so the `catch {}` at `src/scan.mjs:70` is effectively dead code. It is harmless, but it is also not needed.
- The code ignores `r.error` and `r.status`. That is not a behavioural regression versus the base: on a non-zero exit the old catch produced exactly stdout+stderr, and on timeout it produced the same partial output. The new code does not distinguish "timed out" from "help returned nothing", but neither did the old path. The committed failure-case assertion at `test/run-template.test.mjs:85` matches the combined output of a non-zero help probe.

## Verification

| Command | Result |
|---|---|
| `node --check src/scan.mjs && node --check src/verify.mjs && node --check test/run-template.test.mjs` | pass (exit 0) |
| `node --test test/run-template.test.mjs` | **`1..11`, tests 11, pass 11, fail 0**, exit 0, ~2.10 s; the new live test is `ok 10`, the new probe test is `ok 3` |
| `npm test` | **`1..1495`, tests 1495, pass 1494, fail 1**, exit 1, ~22.47 s; `not ok 422 - codebuddy takes --model and reads its model list from --help` |
| `node --test test/codebuddy-settings.test.mjs` | 5/6 pass; the failure is `test/codebuddy-settings.test.mjs:58:10`, `Expected values to be strictly equal: '' !== '--model'` |
| `git diff --check f4d9b01 60654ce` | clean |
| 15-CLI probe comparison (old stdout-only vs new stdout+stderr) | only `agy` changes its parsed fields (new `--model`/`--effort`, a fix); `codex`/`muse` stderr noise changes nothing; cleanly-run CLIs otherwise unchanged |
| `spawnSync` vs `execFileSync` edge-case probe | success adds stderr as intended; non-zero, timeout and EACCES output match the old catch |
| installed dispatcher inspection | line 28 is `[ -f "$HOME/.config/agent2mind/env.sh" ] && . "$HOME/.config/agent2mind/env.sh"`, before `set -euo pipefail`, matching the new template's `[ -f "$1" ] && . "$1"` shape |

### The one `npm test` failure is pre-existing and outside this diff

- The failing assertion is `assert.equal(byId('codebuddy').flag, '--model')` (`test/codebuddy-settings.test.mjs:58`). `byId` reads `data/agents.json`; at this head that roster entry has `"flag": ""` and `"flagVerified": false` (`data/agents.json:93-99`), so the assertion gets `''`.
- `git diff f4d9b01 60654ce -- data/agents.json` is empty; the diff touches only `src/scan.mjs`, `src/verify.mjs` and `test/run-template.test.mjs`.
- The fix is on `main` after this branch's base: commit `e1795b2` ("T33 fix: commit the codebuddy roster entry ...") is not an ancestor of `f4d9b01` (`git merge-base --is-ancestor e1795b2 f4d9b01` exits 1), and `git show main:data/agents.json` has `"flag": "--model"` for codebuddy. This matches the lead note: the implementer's 1494/1495 is the T33 tracked-roster bug, not this change.

## Findings

### N1 — stderr is concatenated for every successful probe; warning text can seed flag/provider parsing (note)

`src/scan.mjs:69` (consumers at `:73-75`). The brief explicitly requires capturing stderr on success, and the change does exactly that, but the parsing regexes are unchanged, so a CLI that exits 0 from `--help` and prints a warning such as `warning: --model is deprecated, use -m` to stderr would make `modelFlag` `--model` even when the CLI does not accept that flag; a warning line containing "provider" can likewise become `providerLine`. **Scenario:** a future CLI whose real model flag is `-m` prints a deprecation warning mentioning `--model` on stderr while its stdout help is empty; `probeBin` reports `--model`, `verifyAgent` passes the "model flag" check, and `discovery`/the probe panel show `--model`. I probed all 15 installed CLIs and found no current misread (only `agy` changed, correctly), so this is a residual-risk note, not a defect against the brief: the brief asks for both streams, and suppressing stderr after checking stdout would have missed kilocode (all of its help is on stderr). A future hardening could prefer stdout help when it is non-empty and only fall back to stderr, but that is beyond this brief.

### N2 — the sole `npm test` failure is the pre-existing T33 codebuddy roster mismatch, not this diff (note)

`data/agents.json:97` (`"flag": ""` for codebuddy; test at `test/codebuddy-settings.test.mjs:58`). **Scenario:** `npm test` reports `1..1495`, 1494 pass, 1 fail at `not ok 422`; the test expects `byId('codebuddy').flag === '--model'`, but the tracked roster still has the old empty flag. The diff does not touch `data/agents.json` or `src/agents.mjs`, and `main` commits `e1795b2` after this branch's base to set `--model`. This is recorded so the 1494/1495 count is not mistaken for a defect in `src/verify.mjs`/`src/scan.mjs`; no action is required in this task.

## AGENTS.md rule 10 / karpathy-guidelines check

- **Think before coding:** the implementation follows the brief's exact `bash -c` shape rather than inventing a new environment mechanism; the only new helper is five lines and the comment explains the kilo exit-0 trap.
- **Simplicity first:** no new dependency, no config surface, no abstraction beyond `runLiveCommand`; the pass rule and existing `liveCheck` flow are reused.
- **Surgical changes:** the diff is confined to the three allowlisted files. The one change to an existing test (`t.after` cleanup at `test/run-template.test.mjs:117`) is directly needed to let the new test control `env.sh`; no adjacent refactor or drive-by cleanup.
- **Goal-driven execution:** the two acceptance tests map one-to-one to the two brief items, and both pass. The `$(touch x)` fixture is a real injection probe rather than a string assertion, and the stderr-only fixture is a real fake binary.

## Areas not verified

- No real live model call was made (no external network, and the brief forbids live calls in tests); the live path is exercised only with a fake bin and a temp `env.sh`.
- `kilocode`, `opencode`, `goose` and `pi` could not be probed cleanly in this review sandbox because their `HOME`/state directories are read-only and they failed on EROFS writes; their stream behavior is taken from the brief, the code and the installed dispatcher, not a clean local run.
- The new test was not executed against the base source to demonstrate a red→green transition; the base default `runLive = execFileSync` is evident from the diff, and the fixture requires the sourced variable, so the base would fail it.
- No real `agent-dispatch` dispatch of a project was run; the comparison with dispatcher line 28 is static reading of the installed file.
- Did not test `env.sh` containing `set -e`, a syntax error, non-exported assignments, or output on stdout; the dashboard-generated file uses `export` lines, and the installed dispatcher's structure was the reference.
- Did not exhaustively probe every CLI build/version; the stream comparison covered the 15 CLIs currently installed, and four of those could not run cleanly (above).
- The pre-existing codebuddy failure was verified from the test run, `data/agents.json`, and `main`'s `e1795b2`; the full suite was not re-run on the base commit.
