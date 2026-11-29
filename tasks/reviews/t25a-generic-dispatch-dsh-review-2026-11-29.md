# Independent review: t25a-generic-dispatch (codex `a8fb620` vs base `4b1c85d`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t25a-generic-dispatch` (brief `tasks/agent-codex-t25a-generic-dispatch.md`, committed on main)
- **Base:** `4b1c85d` (`T25a: route to codex (JEV escalated copilot p=0.52, grok p=0.34; codex accept p=0.79)`; adds the brief)
- **Head:** `a8fb620` (`agent(codex): agent/codex/t25a-generic-dispatch`)
- **Verdict:** **REJECT** — one blocking finding. The three requested snippets are inserted byte-for-byte and the committed tests pass, but the generated dispatcher still exports only `run_agent`, `need` and `die`. The real `cmd_run` invokes `run_agent` in a child `bash`, so `run_template` is not defined there and every generic dispatch dies with "unknown agent" before any agent binary starts. The fix is a small additional replacement plus a child-shell test.

Read-only review. Only the two report files were written; no implementation file was touched, no server was started on 7317/7417, and no external network was used.

## Context

The brief adds one generic fallback to a copy of `/usr/local/bin/agent-dispatch`: a `run_template()` helper that maps an agent id to `A2M_RUN_<ID>` and word-splits it, a replacement for the `run_agent()` unknown-agent fallback, and a replacement for the `cmd_run()` whitelist fallback. It also asks the CLI to accept `--agent generic`, never write the root-owned dispatcher, and adds tests.

The implementer followed the three snippets exactly, updated `tools/patch-dispatcher.mjs`, and added ten dispatch-patch tests. The missing piece is outside the three snippets: the real dispatcher exports functions before running the agent in a child shell, and the patch does not add `run_template` to that export list. This is an integration defect, not a deviation in the snippet text.

## Diff and brief compliance

- `git diff --stat 4b1c85d a8fb620` = **3 files, +187/−19**: `src/dispatch-patch.mjs` (+49/−0), `test/dispatch-patch.test.mjs` (+106/−1), `tools/patch-dispatcher.mjs` (+32/−18). All three are in the brief's `Files:` allowlist; no other file changed, no new dependency, no secret.
- I generated a copy from the real dispatcher:
  `node tools/patch-dispatcher.mjs --agent generic --source /usr/local/bin/agent-dispatch --out <tmp>/agent-dispatch.generic`.
  The diff against the real file is exactly the brief's three snippets: the `run_template()` block above the `# shellcheck disable=SC2086` comment, the four-line `run_agent()` fallback, and the replaced `cmd_run()` `*)` fallback. The explicit `codex|opencode|…|copilot` list and every built-in branch are unchanged; only the `*)` fallback on the whitelist line changes.
- The generated copy passes `bash -n`. `--check` on the source exits 1; `--check` on the generated copy exits 0.
- `node --check src/dispatch-patch.mjs` and `node --check tools/patch-dispatcher.mjs` pass. `git diff --check` is clean.
- `--out /usr/local/bin/agent-dispatch` is refused (exit 2), and a symlink alias to the real dispatcher is also refused. The tool writes only the private `--out`; it never wrote the real file.
- The three inserted snippets match the brief, but the generated copy still has `/usr/local/bin/agent-dispatch:170` `export -f run_agent need die` and `:172` `timeout … bash -c 'run_agent "$@"' …`. That is the gap behind B1.

## Findings

### B1 — blocking — `run_template` is not exported to the child shell that runs the agent

**File:** `src/dispatch-patch.mjs:160` (the helper is spliced in here); the generated copy keeps `/usr/local/bin/agent-dispatch:170` (`export -f run_agent need die`) and `:172` (`timeout … bash -c 'run_agent "$@"' …`).

**Concrete scenario.** Generate and install the copy, then dispatch a new agent with a template, e.g. `A2M_RUN_FOOAGENT='echo run'` and `FOOAGENT_FLAGS='--model m'`.

1. `cmd_run` checks the template in the parent shell: `*) [[ -n $(run_template "$agent") ]] || die …`. The helper is defined in the parent, so this check passes for `fooagent`.
2. `cmd_run` runs `export -f run_agent need die` and then `timeout -k 30s "$tmo" bash -c 'run_agent "$@"' _ "$agent" "$prompt"`.
3. A child bash inherits only the exported functions. `run_template` is not among them.
4. The child's generic fallback runs `tpl=$(run_template "$agent")`, prints `run_template: command not found`, leaves `tpl` empty, and hits `die "unknown agent '$agent' (no $agent) branch and no A2M_RUN_ template in env.sh)"`.

Every generic dispatch fails before the agent binary is invoked, even though `A2M_RUN_<ID>` is set and the parent-side whitelist check passed.

**Reproduction (this worktree).** I extracted the patched `run_template` and `run_agent` from the generated copy and ran the production shape:

```bash
set -euo pipefail
die() { echo "die: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null || die "need $1"; }
# <patched run_template() and run_agent() definitions>
export -f run_agent need die
A2M_RUN_FOOAGENT='echo run' bash -c 'run_agent "$@"' _ fooagent hi
```

Observed:

```text
environment: line 65: run_template: command not found
die: unknown agent 'fooagent' (no fooagent) branch and no A2M_RUN_ template in env.sh)
```

A same-shell invocation (the shape used by the committed behavior test) prints `run --model m hi`; the child-shell shape fails. The real dispatcher uses the child-shell shape.

**Why blocking.** The feature's stated purpose is to run a template for an agent with no built-in branch. It cannot do that in the installed dispatcher. The tests pass only because S1 exercises the functions in one shell.

**Fix.** In `patchGenericDispatcher`, also replace the copy's `export -f run_agent need die` with `export -f run_agent need die run_template` (or add `export -f run_template` immediately after the helper), anchoring on the real line and failing loudly if it is missing, the same way the other anchors are handled. Then add the child-shell test from S1. The three brief snippets themselves can stay unchanged.

### S1 — should-fix — the behavior test runs `run_agent` in the same shell, so it cannot catch B1

**File:** `test/dispatch-patch.test.mjs:194-229` (the test builds one bash script containing both functions; line 204 calls `run_agent` in that same shell).

**Concrete scenario.** The test at line 214 runs `fooagent` with `A2M_RUN_FOOAGENT='echo run'` and `FOOAGENT_FLAGS='--model m'`, and correctly gets `run --model m hi`. It never performs `export -f run_agent` and never starts a child `bash -c`; the production path at `/usr/local/bin/agent-dispatch:170-172` does both. The test therefore passes while B1 fails. Add a test that exports `run_agent` (and, after the fix, `run_template`) and invokes `bash -c 'run_agent "$@"'` with the same env. It should fail on the current head and pass after the export fix.

### N1 — note — template and flag tokens are still subject to pathname expansion

**File:** `src/dispatch-patch.mjs:131` (unquoted `$tpl ${!fv:-}`).

**Concrete scenario.** With a template `A2M_RUN_FOO='echo *.log'` or flags `FOO_FLAGS='*'`, the shell expands the glob against the dispatch directory before running the agent, so the agent sees matching file names rather than the literal tokens. The brief requires word-splitting and no `eval`; it does not mention pathname expansion. T25b's generated `A2M_RUN_<ID>` values come from run tokens validated by a regex that excludes `*`, `?` and `[`, and every built-in dispatcher branch already expands `*_FLAGS` unquoted, so this is not a regression and not a T25a blocker. Note for the brief/T25b: document that templates and flags must not contain glob metacharacters, or set `set -f` around the generic invocation if hand-written templates are supported.

## Checks performed

- `git diff 4b1c85d a8fb620` reviewed in full; 3 files, +187/−19, all within the brief's `Files:` allowlist; no other implementation file, no new dependency, no secret.
- Generated a copy from the real `/usr/local/bin/agent-dispatch`; the diff is exactly the brief's three snippets; `bash -n` passes; `--check` exits 1 before and 0 after.
- `node --check src/dispatch-patch.mjs` and `node --check tools/patch-dispatcher.mjs` pass; `git diff --check` is clean.
- `node --test test/dispatch-patch.test.mjs test/security-dispatcher-allowlist.test.mjs` => **18 tests, 18 pass, 0 fail, 0 skipped** (10 dispatch-patch + 8 security).
- `npm test` => **1440 tests, 1440 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**, exit 0.
- The only conditional skip in `test/dispatch-patch.test.mjs` is at line 163 (`if (!fs.existsSync(SHARED_DISPATCH)) return t.skip(...)`); it is conditional and did not trigger here because the real dispatcher exists. There is no unconditional skip in that file.
- Idempotence (`already: true` on a second patch), missing-anchor throws, the unchanged built-in `codex` line, and the unchanged explicit `cmd_run` whitelist are covered by tests and pass.
- `--out /usr/local/bin/agent-dispatch` and a symlink alias to it are refused with exit 2; the tool writes only the private `--out`; the real root file was not written.
- Behavior tests confirm `A2M_RUN_FOOAGENT='echo run'` + `FOOAGENT_FLAGS='--model m'` -> `run --model m hi`; `$(touch …)` stays literal and no file appears; unknown ids (including `Bad;id` and single-letter `x`) die; a built-in branch is unchanged.
- Agent-id mapping check: `src/agents.mjs:51-54` `envVar` and `addAgent` restrict ids to `^[a-z][a-z0-9_-]{1,24}$`; the helper's regex is the same, and `tr 'a-z-' 'A-Z_'` agrees for every accepted id. The brief's literal `A2M_RUN_X` example is unreachable for a one-character id; the test's `A2M_RUN_XX` adaptation is correct.
- Built-in shadowing check: explicit `case` branches precede `*)` in `run_agent`, and the explicit `cmd_run` whitelist is untouched; a template cannot override `codex` or another built-in.
- `set -euo pipefail` check: `local tpl fv` and `tpl=$(run_template "$agent")` are separate commands (no `local` masking), and `run_template` ends with `return 0`. The observed runtime failure is the missing export (B1), not a `set -e` trap.
- B1 reproduction: extracted the patched helper/`run_agent`, ran `export -f run_agent need die`, then `A2M_RUN_FOOAGENT='echo run' bash -c 'run_agent "$@"' _ fooagent hi`; the child prints `run_template: command not found` and dies with `unknown agent 'fooagent' … no A2M_RUN_ template`.
- AGENTS.md rule 10: the diff is surgical (only the three brief files, no new dependency), the helper is the smallest insertion, and the new test is the intended goal check; the blocking defect is a correctness gap in the real dispatch path, not an overbuild.

## Unverified

- End-to-end installation of the generated copy at `/usr/local/bin/agent-dispatch` and a live dispatch as root; the root file cannot be written here, and the child-shell harness reproduces B1 without installing.
- A real new-agent CLI/model run: no network or live model was used. The generic path fails at the export boundary before any binary is invoked.
- Hardlink-to-root refusal was not exercised (the workspace and `/usr/local` are on different filesystems in this worktree); the exact-path and symlink cases were exercised, and the inode check is present.
- The full `cmd_run` path with worktree creation and agent invocation was not run (side effects); only function-level, syntax, text, and generated-copy checks were performed.
- Pathname expansion (N1) was reasoned from shell semantics; the suite does not test a glob in a template or flags.

## Conclusion

Reject. The implementation follows the brief's three snippets exactly, stays in scope, and its tests pass, but the generic fallback is non-functional in the real dispatcher because `run_template` is not exported to the `bash -c` child that calls `run_agent`. Fix B1 by exporting `run_template` in the generated copy, add the child-shell test S1, and re-review. N1 is a non-blocking note.
