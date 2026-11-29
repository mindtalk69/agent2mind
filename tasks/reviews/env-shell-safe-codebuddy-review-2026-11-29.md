# Review: env.sh shell-metacharacter guard (claude, 408318a)

- Reviewer: codebuddy/hy3
- Base: `a27f11c`, head: `408318a` (branch `agent/claude/env-shell-safe`)
- Brief: `tasks/claude-env-shell-safe.md` (on `main`), AGENTS.md rule 10 / karpathy-guidelines
- **Verdict: REJECT** (2 blocking findings)

## What the diff does

`src/strategy.mjs` adds `SHELL_UNSAFE = /[$`"\\\r\n]/` + exported `shellUnsafe()` (line 152),
rejects those characters in `model`, `baseFlags`, `extraFlags` and `providerModels` values in
`validateStrategy` (167-169, 176), and makes `envFileContent` drop the composed flag line with an
explanatory comment instead of emitting `export X="...${X-value}"` when the composed value is unsafe
(317-318). One test is added in `test/env-default-flags.test.mjs:46-72`.

The regex is correct for the double-quoted context: `$`, backtick, `"` and `\` are the shell-significant
characters inside `"..."`; CR/LF are needed because these are line-oriented files. Single quotes are
correctly left alone — they are literal inside double quotes. The env.sh guard checks the *composed*
value, so it also covers unsafe content that arrives via `effort`, `modelFlag` or `model`.

## Checks performed

- `git diff a27f11c 408318a` inspected in full; surrounding data flow read in `src/strategy.mjs`,
  `src/provider-registry.mjs:460-504`, `src/agents.mjs:49-54`, `src/paths.mjs`, `bin/agent-project`.
- `node --check src/strategy.mjs` — PASS.
- `node --test test/env-default-flags.test.mjs` — 4/4 pass (0 fail).
- `npm test` — 1437/1437 pass (0 fail, 0 skipped); matches implementer's count.
- Read-only reproduction via `buildPlan()`/`validateStrategy()`/`envFileContent()` (no repo files written).
- `data/strategy.json` **shape** only: 15 agents, 17 projects, 0 targets; `model`, `baseFlags`,
  `extraFlags`, `effort`, `modelFlag` are all strings with no shell-unsafe characters in any entry, and
  no `providerModels` value is shell-unsafe. So this change does not strand any current operator value
  on save. Values themselves were not used as evidence.

## Blocking findings

### B1 — blocking — `src/strategy.mjs:609` — same injection still reaches sourced dotfiles

The brief's goal is that a hand-edited `strategy.json` "must still never put shell code into a file the
dispatcher sources". Only `envFileContent` got the guard. `buildPlan` still writes `compose(a)` raw into
`~/.profile` and `~/.bashrc` through `queueDot` → `replaceOrAppend` (345-351, 609, 656-659), which emits
`export MUSE_FLAGS="${value}"` with no escaping. Those login files are a deliberate env channel for
agents: `src/strategy.mjs:643-645` says provider env is written there "so Orca-launched agents ... inherit
them too".

Concrete scenario (reproduced read-only): hand-edit `strategy.json` so the enabled `muse` entry has
`extraFlags: "--x $(touch /tmp/a2m-dotfile-pwned)"`. `envFileContent` correctly emits
`# MUSE_FLAGS left out: ...`, but `buildPlan` produces two `dotfile` changes whose `after` contains
`export MUSE_FLAGS="--model fusion --x $(touch /tmp/a2m-dotfile-pwned)"` for both `~/.profile` and
`~/.bashrc`. Sourcing either executes the substitution (`bash -c 'export X="$(printf INJECTED)"'` yields
`INJECTED`). Apply would write these lines; a login shell then runs the injected command. The fix
therefore does not close the attack class for a sourced file. Minimal fix: apply the same `shellUnsafe`
guard in `queueDot`/`replaceOrAppend` (omit the write with a comment), or route both writers through one
guarded export helper. The line is pre-existing, but it is the same data and the same vulnerability the
brief asks to eliminate, so leaving it unguarded is not a surgical, complete fix.

### B2 — blocking — `src/strategy.mjs:167` — save-path validation omits `effort` and `modelFlag`

`validateStrategy` checks only `model`, `baseFlags`, `extraFlags` and `providerModels` values. `compose()`
(208-220) also folds in `agent.effort` (as `${def.effort} ${agent.effort}` for `agy`, `grok`, `muse`, per
`src/agents.mjs`) and `agent.modelFlag` — both are strategy fields, and `modelFlag` is seeded from the
operator-editable "model flag" input (`#f-flag`, `public/index.html:217`, `public/app.js:10084`). Neither is
validated.

Concrete scenario (reproduced): a strategy entry `{id:'muse', ..., effort:'$(touch /tmp/a2m-effort-pwned)'}`
or `modelFlag:'--model $(touch /tmp/a2m-flag-pwned)'` passes `validateStrategy` with **zero** errors, while
`buildPlan` emits `export MUSE_FLAGS="--model fusion --effort $(touch ...)"` (or the `modelFlag` variant)
into both login files. env.sh is safe only because line 317 checks the composed value; the dotfile path
from B1 is not. The brief explicitly asks to "Reject them in validateStrategy (save path)" — this is a
gap in the save path, not just in the hand-edited path. Fix by validating the two remaining compose inputs
(or validating the composed value itself) in addition to B1's writer guard.

## Non-blocking findings

### N1 — note — `src/strategy.mjs:164-169` — redundant validation, duplicate errors

The newline check for `baseFlags`/`extraFlags` (164-166) is now a strict subset of `shellUnsafe`
(167-169), and the `/\s/` model check (161) overlaps for CR/LF. A single value with a newline now produces
two errors (e.g. "must be a single line" and "must not contain ..."), mildly degrading the dashboard's
400 message. No security impact; simplifying to one pass would be clearer but is cosmetic.

### N2 — note — `test/env-default-flags.test.mjs:70` — stale marker can cause a false failure

The test asserts `/tmp/a2m-pwned` does not exist but never removes it before the run. A leftover marker
from a previous failed run (or another process) makes this otherwise deterministic test fail. It passed
here. Remove the marker at test start, or use a per-run temp path.

## Verified non-issues

- **Other fields reaching env.sh**: `envVar()` (`src/agents.mjs:51-54`) sanitizes ids to `[A-Z0-9_]`, so
  `export <id>_FLAGS=` names cannot carry metacharacters. `providerEnvExports`/`envLine`
  (`src/provider-registry.mjs:468-504`) escapes `\`, `"`, `$`, backtick for provider values; the only
  deliberate `$(` is the key-file reference. `providerModels` values are validated on save and escaped
  in provider exports. Preserved env.sh lines (`strategy.mjs:299-304`) are pre-existing operator content,
  not strategy fields.
- **Lane flags / catalog / goose config**: `fleetJson` lane flags go into JSON and markdown, not shell;
  `bin/agent-project:174` passes flags as an argv/env value via spawn, not a shell string. The catalog is
  read-only in this path. `alignGooseConfig` writes YAML and the codex config edit writes TOML, neither is
  sourced/eval'd as shell; both also receive model values already covered by validation on save.
- **Existing operator values**: no current strategy entry would be rejected by the new validation (shape
  check above).
- New test's env.sh sourcing check is genuine (it reads/executes the generated file), not a string-only
  assertion.

## Not verified

- `/usr/local/bin/agent-dispatch` itself is outside this repo; its exact sourcing of env.sh was taken
  from the brief and code comments, not inspected.
- The dashboard→API save route was not exercised end-to-end; `effort` reachability was inferred from
  strategy/fleet shapes and `modelFlag` from the Add-agent form, not by posting a save.
- No live Apply was run (read-only review), so the dotfile injection was demonstrated at plan-generation
  level plus an isolated `bash` substitution check, not by writing to the real `~/.profile`/`~/.bashrc`.
- Other users' `data/strategy.json` files (different machine/agent home) were not inspected; only the
  local shape was checked.
