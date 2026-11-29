# Independent review: t25a-generic-dispatch-fix (codex `7bee026` vs base `4b1c85d`)

- **Reviewer:** `opencode/glm-5.3-flash`
- **Task:** `t25a-generic-dispatch-fix` (brief `tasks/agent-codex-t25a-generic-dispatch-fix.md`, committed on main; original brief `tasks/agent-codex-t25a-generic-dispatch.md`)
- **Base:** `4b1c85d` (`T25a: route to codex …` — the T25a base)
- **Head:** `7bee026` (`agent(codex): agent/codex/t25a-generic-dispatch-fix`)
- **Prior reject:** `tasks/reviews/t25a-generic-dispatch-dsh-review-2026-11-29.md` (B1 export missing, S1 test shape, N1 globbing)
- **Verdict:** **ACCEPT** — no blocking findings. Both dsh blockers are fixed and verified by me independently: the patched copy of the real dispatcher now exports `run_template` to the child shell, and the new child-shell test runs the copy through `cmd_run`'s real `export -f` + `timeout … bash -c 'run_agent "$@"'` path. The test fails on the previous patch (I reproduced the failure with the `a8fb620` module itself) and passes here. `npm test` is 1442/1442.

Read-only review. Only the two report files were written; no implementation file was touched, the root dispatcher was never written (md5 unchanged before/after all operations), no server was started on 7317/7417, and no external network was used.

## What the fix round changed

`git diff a8fb620 7bee026` = 2 files, +73/−9: `src/dispatch-patch.mjs` (+31/−6) and `test/dispatch-patch.test.mjs` (+51/−3). Full T25a (`4b1c85d..7bee026`) = 3 files, +253/−21; all within the briefs' `Files:` allowlists, `git diff --check` clean, no new dependency, no secret.

1. **B1 fix (export):** `patchGenericDispatcher` now anchors on the exact `cmd_run()` line `  export -f run_agent need die` and replaces it with `  export -f run_agent need die run_template`. The anchor is byte-exact against the real dispatcher (line 170; two-space indent) and against the test FIXTURE. Missing anchor → `throw new Error('no \`export -f run_agent need die\` in cmd_run()')` before any text is returned; `--out` then writes nothing (tool prints "no file was written", exit 2). Idempotency is now keyed on the full generic export line.
2. **S1 fix (child-shell test):** the FIXTURE gained `die`/`need` and the real `cmd_run` body (`export -f …`, `timeout -k 30s "$tmo" bash -c 'run_agent "$@"' _ … >> .agent.log …`). The new test runs the whole patched copy (`bash copy fooagent hi`), so it exercises the production child-shell path, not a same-shell call. It covers `echo run` + `--model m` → `run --model m hi`, `echo *` in a dir with files → literal `*`, and flags `*.txt` → literal.
3. **N1 fix (globbing):** the generic `*)` fallback now has `local -; set -f` immediately before `need "${tpl%% *}"; $tpl ${!fv:-} "$prompt" </dev/null ;;`, and a repair path re-adds it to copies made by the previous patch.

## dsh findings — resolution verified independently

**B1 (was blocking).** I generated a copy from the real `/usr/local/bin/agent-dispatch` and extracted its `run_template`/`run_agent`, then ran the production shape under `set -euo pipefail`: functions exported exactly as the patched `cmd_run` does, invoked as `bash -c 'run_agent "$@"' _ fooagent hi` with `A2M_RUN_FOOAGENT='echo *' FOOAGENT_FLAGS='--model m'` → prints `* --model m hi`, exit 0. The same scenario on a previous-patch copy (export reverted, `local -; set -f` removed) prints `run_template: command not found` then `die: unknown agent 'fooagent' …`, exit 1 — dsh's exact B1 symptom. Fixed.

**S1 (was should-fix).** I ran the committed child-shell test scenario against the **previous** patcher module (`git show a8fb620:src/dispatch-patch.mjs`) on the same FIXTURE: status 1, `.agent.log` = `run_template: command not found` + `unknown agent 'fooagent'`. The test therefore fails on the previous patch and passes on this one. It really reproduces `cmd_run`'s `bash -c` path (it invokes the copy through `cmd_run` itself).

**N1 (was note).** `local -; set -f` disables globbing for the template/flags expansion; after `run_agent` returns, `$-` no longer contains `f` (verified in the same shell: `parent-glob: restored`; also asserted in-test by `[[ $- != *f* ]]` under `set -euo pipefail`, which would abort the script if the restore regressed).

## Checks performed

- Generated a copy from the real dispatcher (`--agent generic --source /usr/local/bin/agent-dispatch --out <tmp>`); the diff vs the real file is **exactly four hunks**: the `run_template()` helper above the `# shellcheck disable=SC2086` line, the `run_agent()` `*)` fallback (now with `local -; set -f`), the `cmd_run()` whitelist `*)` fallback, and the `export -f … run_template` line. The explicit `codex|opencode|…|copilot` whitelist and every built-in branch are byte-identical.
- Copy passes `bash -n`. `--check` on the source exits 1 ("needs the generic run-template branch"); on the copy exits 0.
- `--out /usr/local/bin/agent-dispatch` refused with exit 2; md5 of the real dispatcher unchanged after all operations (no root write).
- `node --check src/dispatch-patch.mjs` and `node --check tools/patch-dispatcher.mjs` pass.
- `node --test test/dispatch-patch.test.mjs` = 12/12; with `test/security-dispatcher-allowlist.test.mjs` = 20/20; `npm test` = **1442 pass / 0 fail / 0 skipped** (the real-dispatcher test ran, not skipped — matches the implementer's 1442/1442 claim).
- Idempotency and repair: `patchGenericDispatcher(patched.text)` → `{ already: true }` (asserted in-test against the real dispatcher; re-verified via `--check`). Feeding a previous-patch copy of the real file to the current tool repairs it to a text **byte-identical** to a fresh patch of the real file (`diff` empty), `bash -n` clean.
- Anchor strictness: a mutated export line (`export -f run_agent need die other`) → throws `/export -f/`; missing `run_agent`, fallback, whitelist or export anchor → throws with a targeted message, nothing written.
- No-eval / set -e safety re-checked: `A2M_RUN_X='echo $(touch pwned)'` prints literally, no file created (test); `Bad;id` and a 1-char id → `unknown agent`; `run_template` always returns 0 so `set -e` never trips on `tpl=$(run_template …)`; `${!v:-}`/`${!fv:-}` are unset-safe under `-u`; the child `bash -c` runs without `-e`, and the test script runs `run_agent` in-shell under `set -euo pipefail`.

## Findings (all non-blocking)

### N1 — note — generic `--check` reports "already has" for a still-broken previous-version copy

**File:** `tools/patch-dispatcher.mjs:46`.

`--check` for `--agent generic` tests only `RUN_TEMPLATE_HEADER` (`run_template()` present). A copy generated by the rejected `a8fb620` tool has the helper but neither the `run_template` export nor `local -; set -f`, so `--check` exits 0 ("already has") although generic dispatch in that copy still dies with `run_template: command not found`. Re-running the tool with `--out` on such a copy repairs it (verified byte-identical to a fresh patch), so the only wrong answer is the check's. Reachable only for artifacts of the rejected branch, which was never merged or installed.

### N2 — note — repair path assumes the cmd_run whitelist fallback is already generic without re-checking it

**File:** `src/dispatch-patch.mjs:159`.

The `hadTemplate` repair branch fixes the export line and re-inserts `local -; set -f`, but does not verify the `cmd_run()` whitelist fallback is the generic `*) [[ -n $(run_template "$agent") ]] || die …;;` form. Unreachable in practice: both the previous and the current patcher replace all anchors atomically or throw, so every real previous-patch copy has the generic whitelist fallback (mine did — the repaired output was byte-identical to a fresh patch). A hand-assembled text could satisfy the repair path with a stale whitelist, in which case the parent would die "unknown agent" before reaching `run_agent`. Fail-visible, not silent data loss.

### N3 — note — `local -` needs a bash that supports it (bash 5.2 here, as the fix brief pins)

**File:** `src/dispatch-patch.mjs:128`.

`local -; set -f` relies on `local -` (restore of `$-` on return), which this machine's bash 5.2.21 supports and the fix brief mandates. On an older bash (e.g. macOS's 3.2), `local -` prints `local: -: invalid option` to the child's stderr and returns 1; because the child `bash -c` does not run under `set -e` and the commands are `;`-separated, `set -f` still applies, so the impact is a stderr line, not wrong behavior. The dispatcher targets this machine only. No action needed for T25a; worth remembering if the copy is ever shipped to hosts with older bash.

## Areas not verified

- A real end-to-end generic dispatch through an **installed** root dispatcher (never installed; all runs were on temp copies).
- T25b integration: the provenance and shape of the `A2M_RUN_<ID>` values `env.sh` will carry (T25b's scope); templates with glob metacharacters from sources other than the test.
- Behavior on bash versions other than 5.2.21 (see N3) and on non-Linux hosts.
- The `security-dispatcher-allowlist` test suite beyond its pass/fail result (out of this diff's scope; no dispatcher-allowlist code changed).
