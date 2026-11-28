# Independent review: T31 env.sh supplies *_FLAGS as defaults (base c06c4f0, head 214e484)

Verdict: **accept**. No blocking findings. One should-fix (S1, docs-only) and three notes (N1–N3).

## Scope checked

- `git diff c06c4f0 214e484 --stat`: 12 files, all inside the brief's Files list —
  `src/strategy.mjs`, `src/scan.mjs`, `test/env-default-flags.test.mjs` (new),
  `test/env-preserve.test.mjs`, `test/codex-config.test.mjs`, `test/strategy.test.mjs`,
  `CLAUDE.md`, `README.md`, `GUIDE.md`, `docs/HANDOFF.md`,
  `docs/prd/2026-11-27-autonomous-loop.md`, `tasks/T31-env-default-flags.task.json`.
  Single commit `214e484`. No implementation file outside the brief was touched.
- Read-only review; only the two report files were written. `~/.config/agent2mind/env.sh`
  and `/usr/local/bin/agent-dispatch` were read, never modified. No servers started.

## What the change does (matches the brief, all 5 acceptance items)

1. **Generator writes defaults** (`src/strategy.mjs:280`):
   `export X="${X:-value}"` instead of `export X="value"`. An explicitly passed value
   (agent-project's per-project lane pin) survives; an unset var gets the global default.
2. **Reader unwraps the default form** (`src/scan.mjs:211-216`): greedy
   `/^\$\{([A-Z][A-Z0-9_]*):-(.*)\}$/` plus a `def[1] === m[1]` name check, so
   `${OTHER:-...}` is never misattributed; old-form lines still parse unchanged.
3. **Shell semantics proven** by the new test plus my own probes (see Checks): explicit
   wins, unset gets default, empty gets default, leading-`-`/spaces preserved,
   safe under `set -u` and POSIX `sh`.
4. **Docs corrected**: `CLAUDE.md`, `README.md`, `GUIDE.md` (Apply section),
   `docs/HANDOFF.md` (new 2026-11-28 entry), PRD table (new T31 row) all state that
   `agent-dispatch` sources env.sh and that the file now supplies defaults.
5. **`npm test` green**: 1226/1226 (see Checks).

## Bug corroboration (problem statement holds)

- `agent-dispatch` line 28 sources `~/.config/agent2mind/env.sh`; line 29 sets
  `set -euo pipefail` — the source precedes `set -u`, and `${X:-...}` is safe under
  `set -u` regardless (probe case 4).
- `bin/agent-project:174` spawns the dispatcher with
  `env = { ...process.env, [result.envVar]: result.flags }`, so pre-T31 the dispatcher's
  source of env.sh silently replaced the lane pin with the global value. Mechanism confirmed.
- Copilot session logs corroborate the symptom: across
  `~/.copilot/session-state/*/events.jsonl`, `"model":"gpt-6-luna"` (572 hits) and
  `"model":"gpt-6.1-terra"` (148) dominate while `"model":"mai-code-2"` appears 16 times —
  consistent with "ran Auto instead of mai-code-2" on 2026-11-28.

## Findings

### S1 (should-fix) — GUIDE.md troubleshooting row is now misleading, failure mode inverted
- File: `GUIDE.md:780`: `model changed but dispatches unchanged | env not sourced by
  the coordinator | start the coordinator from a shell that sources env.sh`.
- Post-T31 the dispatcher sources env.sh itself, so "env not sourced by the coordinator"
  is no longer the cause — and the prescribed fix points the wrong way: a stale
  `*_FLAGS` exported in the coordinator shell is inherited through `process.env`
  (`bin/agent-project:174` spreads it) and now **wins** over the fresh env.sh default
  via `${X:-default}`. Sourcing env.sh into the coordinator shell would export the
  *global* values and actively override every project lane pin for subsequent dispatches.
- Repro: `export CODEX_FLAGS='--approve-for-me --model gpt-6.1-sol'` in the coordinator
  shell, then dispatch a project whose lane pins 6.2 via agent-project — without T31's
  reader anyone would expect the pin to win, but the shell-inherited stale value is what
  the dispatcher sees (env.sh default only applies when the var is unset/empty).
- Suggested fix: change the row to `stale *_FLAGS exported in the coordinator shell |
  start a clean shell (or unset *_FLAGS) and re-run Apply so env.sh is regenerated`.
  Docs-only; code behavior is correct.

### N1 (note) — docs/HANDOFF.md:1534 keeps a stale dated lesson; leave it, history is append-only
- File: `docs/HANDOFF.md:1534`: "**`agent-dispatch` does not source `env.sh`.** …"
  sits in a dated 2026-10-26 lessons list. T31's own 2026-11-28 entry (line ~1706)
  corrects the record, and HANDOFF is append-only, so no edit is proposed. Readers
  following old lessons verbatim could be misled; the new entry mitigates it.

### N2 (note) — `$`, backtick, `"` in flag values behave identically before/after; pre-existing surface
- `validateStrategy` (`src/strategy.mjs:130-135`) rejects whitespace in models and
  newlines in flags, but not `$`, backticks, or `"`. Probe: `export Q_FLAGS="a$b"`
  sources to `[a]` and `export Q2_FLAGS="a\"b"` breaks quoting — **byte-identically**
  in old form and new `${X:-...}` form. T31 neither introduces nor worsens this;
  hardening validation (reject/escape shell metacharacters) is a separate change,
  out of scope here.

### N3 (note) — theoretical `}`-in-value divergence between shell and readback
- Shell: `unset X; "${X:-a}b}"` → `[ab}]` (bare `}` terminates the expansion early).
  Reader: `readEnvFlags` greedily unwraps the same line to `a}b`. So a default value
  containing `}` would run as one string while the dashboard reports another.
- Unreachable via `compose()` in practice (flags/models are brace-free tokens; probe of
  real generated output contains no braces), and the old form had no such concept at
  all. No action; recorded so a future flags charset change knows the constraint.

### Checked and explicitly not a finding — empty explicit value (`X=`) correctly gets the default
- `:-` (not `-`) treats empty as unset. This matches the documented contract
  (`src/lane.mjs:208`: "lane has no flags; the dispatcher will use its default flags")
  and preserves pre-T31 behavior (old `export X="value"` also overwrote empty).
  There is no documented "suppress all flags with empty" mechanism, so no override is lost.
  Probe case 3 confirms: `X=''` → default applied.

### Checked and explicitly not a finding — no other consumer expects the old form
- `readEnvFlags` has exactly one caller: `collectAgents` (`src/scan.mjs:450`); `capacity`,
  `server`, `cli`, `assessment` contain no `_FLAGS`/env.sh reads. Drift comparison
  (`src/strategy.mjs:507-511`) strips only the timestamp, so the first post-upgrade Apply
  yields one correct one-time env.sh diff, then stable. Dotfile `MUSE_FLAGS` writes via
  `replaceOrAppend` (`src/strategy.mjs:307`) keep the old form, which is harmless: the
  reader parses both forms, and at dispatch time agent-project's spawn env wins over any
  login-shell value. The privileged dispatcher-hardening suggestion (`src/strategy.mjs:631`)
  already used the `${V:-...}` form pre-T31; the dispatcher branches themselves
  (`src/dispatch-patch.mjs:8,73`) expand `${KIMI_FLAGS:-...}`/`${CLINE_FLAGS:-}` at use —
  env.sh was the only hard-override layer, which is exactly what T31 fixes.

## Checks

- `node --test test/env-default-flags.test.mjs` → 3/3 pass.
- `npm test` → 1226/1226 pass, 0 fail (47s).
- Own probes (this worktree, `/tmp` scratch only): generated file contains
  `export COPILOT_FLAGS="${COPILOT_FLAGS:---model fusion}"`; unset→default,
  explicit pin wins, empty→default, re-source under `set -u` safe, POSIX `sh` safe,
  spaces/leading-dash preserved; unwrap regex handles `}`/`:-`-in-value and
  name-mismatch correctly.
- `git diff c06c4f0 214e484 --stat` file list equals the brief's Files list; no
  implementation file outside scope touched.

## Unverified

- Live end-to-end dispatch through `agent-dispatch` with a real lane pin (would require
  dispatching a worker; out of scope for a read-only review and prohibited by constraints).
- Copilot `session.shutdown` per-session model attribution beyond aggregate `events.jsonl`
  model counts quoted above.
- Operator Apply on the real `~/.config/agent2mind/env.sh` (read-only review; the
  one-time old-form→new-form drift diff was reasoned from `buildPlan`, not executed).

## Karpathy guidelines (AGENTS.md rule 10)

- Think before coding: no code written — review only, as briefed.
- Simplicity first: the one-line generator change plus a 5-line reader unwrap is the
  minimal fix; no new abstraction, no speculative hardening added.
- Surgical changes: diff touches exactly the brief's files; tests updated alongside
  behavior (`codex-config`, `env-preserve`, `strategy` expectations).
- Goal-driven: brief's 5 acceptance items each traced to a file:line or a probe above.
