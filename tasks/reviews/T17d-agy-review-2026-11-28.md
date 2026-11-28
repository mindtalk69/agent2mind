# T17d independent security review — Hardening follow-ups from T17a and T17b reviews (agy)

- Date: 2026-11-28
- Reviewer: agy/gemini-3.8-flash-high
- Type: independent read-only security review under orchestration exception `T17d-security-followups` (two reviewers per T26 rule). No implementation file was modified; no server was started on ports 7317/7417; no external network used.
- Base: `0b0272a` (main)
- Head reviewed: `8518fa8` (`agent/claude/T17d-security`, `fix(security): T17d — reassessment re-checks untrusted paths; dispatcher runs from a private copy`)
- Diff reviewed: `git diff 0b0272a 8518fa8` in full (`bin/agent-project`, `docs/prd/2026-11-27-autonomous-loop.md`, `src/assessment.mjs`, `src/lane.mjs`, `tasks/T17d-security-followups.task.json`, `test/security-hardening-2.test.mjs`). Traced callers and contracts: `src/assessment.mjs` (`defaultDispatch`, `tick`, `decide`, `submit`), `/usr/local/bin/agent-dispatch`, `src/provider-apply.mjs:apply`, `src/strategy.mjs:applyPlan`.

---

## Verdict

**REJECT.**

While Scope Item 1 (supervisor reassessment re-check) and Scope Item 3 (documented non-fix for `P.HOME` assertion at the shared writer) are completely sound, well-reasoned, and verified, Scope Item 2 (`privateDispatcherCopy` and its integration in `bin/agent-project`) introduces a **blocking regression (Finding B1)** that completely breaks background task execution (`--bg`) for any project configured with a project-chosen dispatcher (`runtime.dispatcher` in `fleet.json`).

Specifically:
- In `bin/agent-project:232-233`, `copy.cleanup()` is executed synchronously immediately upon return of `child_process.spawnSync(copy ? copy.path : dispatcher, args, ...)`.
- When `agent-project` is invoked with `--bg` (the standard execution mode invoked by `src/assessment.mjs:defaultDispatch` and Hermes), the system dispatcher `/usr/local/bin/agent-dispatch` handles `--bg` by launching a detached background process via `nohup "$(realpath "$0")" "${args[@]}" > "$dlog" 2>&1 < /dev/null &` and immediately exiting the parent process with status 0.
- Because the foreground process exits immediately with code 0, `spawnSync` returns `{ status: 0 }`.
- `bin/agent-project` then immediately calls `copy.cleanup()`, deleting the private temporary directory `/tmp/a2m-dispatch-XXXXXX` and the copied executable before the detached background job can re-execute it.
- In the background process, bash attempts to evaluate `"$(realpath "$0")"`. Because the file was deleted milliseconds earlier, `realpath` fails (`realpath: /tmp/a2m-dispatch-.../agent-dispatch: No such file or directory`) and `nohup` aborts (`nohup: failed to run command '': No such file or directory`). The background worker process never starts.
- `bin/agent-project` nevertheless exits with status 0, reports `started <agent> on '<branch>' in background`, and emits `dispatch.acknowledged`. The supervisor and Hermes record the task as dispatched and running, but no worker was ever created.
- This directly contradicts the assumption documented in the commit message of `8518fa8` that *"the dispatcher does not locate itself via $0/BASH_SOURCE"*.

---

## Analysis of Scope Items

### 1. Supervisor Reassessment Re-check (`src/assessment.mjs:1228-1237`)

**Status: Closed and Verified; No Regressions.**

- **Implementation:**
  In `tick()` step 2 (reassessing qualified-but-undispatched jobs whose inputs changed or expired):
  ```javascript
  if (isUntrusted(job.task.channel)) {
    const paths = checkTaskPaths(job.task, { roots: deps.projectRoots });
    const changed = paths.ok && (paths.projectRoot !== job.task.projectRoot || (job.task.brief && paths.brief !== job.task.brief));
    if (!paths.ok || changed) {
      block(job, `reassessment refused: task paths changed or no longer valid (${paths.ok ? 'canonical path differs from the checked one' : paths.errors.join('; ')})`, ['orchestrator-decision'], 'awaiting-orchestrator', { paths });
      continue;
    }
  }
  const r = store.submit(job.task, { now, reassess: reason });
  if (!r.duplicate) triggered.push({ id: r.job.id, reason });
  ```
- **Can an untrusted job still be resubmitted with changed paths?**
  **No.**
  - If `paths.ok` is false (e.g. `brief` or `projectRoot` was deleted, moved outside `projectRoots`, or contains traversal segments): `!paths.ok` evaluates to true.
  - If `paths.ok` is true, but either `paths.projectRoot !== job.task.projectRoot` or `paths.brief !== job.task.brief` (e.g. an in-tree symlink target was modified or repointed): `changed` evaluates to true.
  - In either case, the job is transitioned directly to `state: 'awaiting-orchestrator'` with an explanatory refusal message. `store.submit` is skipped via `continue`, and the job is never resubmitted.
  - Combined with the checks already present in `api.submit` (`src/assessment.mjs:889`), `decide('authorize')` (`:1020`), `decide('reassess')` (`:1030`), `decide('retry'/'reassign')` (`:1048`), `tick` step 0 (`:1198`), `tick` step 1 (`:1212`), and `runJob` dispatch (`:816`), every entrypoint, reassessment route, and dispatch gate now enforces the untrusted-channel path containment rule.
- **Does a trusted job behave exactly as before?**
  **Yes.**
  - For operator jobs where `job.task.channel === 'local'`, `isUntrusted('local')` evaluates to `false`.
  - The `if (isUntrusted(job.task.channel))` block is skipped entirely.
  - Local operator jobs (which legitimately may target arbitrary repositories or paths outside `projectRoots`) continue to pass to `store.submit(job.task, { now, reassess: reason })` without modification or refusal.

---

### 2. `privateDispatcherCopy` (`src/lane.mjs:63-74`) and its use in `bin/agent-project:227-234`

**Status: Regressed (Blocking Finding B1).**

- **Implementation Details:**
  `privateDispatcherCopy(file, { tmp = os.tmpdir() } = {})`:
  - Creates a dedicated temp directory via `fs.mkdtempSync(path.join(tmp, 'a2m-dispatch-'))`.
  - Enforces `0o700` permissions on both the parent directory and the copied executable via `fs.chmodSync`.
  - Copies the binary via `fs.copyFileSync`.
  - Compares the source and copied buffers using `fs.readFileSync(file).equals(fs.readFileSync(copy))` to ensure the file was not modified during copy.
  - Returns `{ ok: true, path: copy, cleanup }` where `cleanup = () => fs.rmSync(dir, { recursive: true, force: true })`.
  - If an error occurs, catches the exception, runs `cleanup()`, and returns `{ ok: false, error: ... }`.
- **Operator Invocations Preserved:**
  - `projectChosen` is defined at `bin/agent-project:85`:
    ```javascript
    const projectChosen = !opts.dispatcher && !process.env.AGENT2MIND_DISPATCH && !!fromFleet;
    ```
  - When `--dispatcher <path>` or `AGENT2MIND_DISPATCH=<path>` is supplied by an operator, `projectChosen` is false.
  - `copy` remains null, and `spawnSync(copy ? copy.path : dispatcher, ...)` executes the operator's dispatcher directly without making a copy.
- **The Defect (Finding B1):**
  - When `projectChosen` is true, `agent-project` executes `copy = privateDispatcherCopy(dispatcher)`.
  - `spawnSync(copy.path, args, { stdio: 'inherit', env, cwd: project })` is invoked.
  - Immediately following `spawnSync`:
    ```javascript
    if (copy) copy.cleanup();
    ```
  - For synchronous, foreground dispatcher runs, this succeeds because `spawnSync` blocks until the dispatcher completes.
  - However, when `opts.bg` is passed (which is passed on **all** supervisor automated dispatches via `src/assessment.mjs:513` `defaultDispatch` and by Hermes), `/usr/local/bin/agent-dispatch` handles `--bg` as follows (`/usr/local/bin/agent-dispatch:135-144`):
    ```bash
    if (( bg )); then
      local args=(run "$agent" "$branch" "$task" --base "$base" --timeout "$tmo")
      (( setup )) || args+=(--no-setup)
      local dlog; dlog="$(wt_root)/$(slug "$branch").dispatch.log"
      nohup "$(realpath "$0")" "${args[@]}" > "$dlog" 2>&1 < /dev/null &
      echo "started $agent on '$branch' in background (pid $!)"
      echo "worktree: $wt"
      echo "check:    agent-dispatch list | agent-dispatch log $branch"
      return 0
    fi
    ```
  - The foreground process exits with status 0 immediately after launching `nohup`.
  - `spawnSync` in `agent-project` returns `{ status: 0 }`.
  - `agent-project` calls `copy.cleanup()`, which instantly deletes the temporary directory `/tmp/a2m-dispatch-XXXXXX`.
  - The background bash process forked by `nohup` attempts to resolve `$(realpath "$0")`. Because `/tmp/a2m-dispatch-XXXXXX/agent-dispatch` has already been deleted, `realpath` fails with:
    `realpath: /tmp/a2m-dispatch-.../agent-dispatch: No such file or directory`
    and `nohup` fails with:
    `nohup: failed to run command '': No such file or directory`
  - The background agent worker is never created or executed.
  - Because `spawnSync` returned status 0, `bin/agent-project` prints acknowledgment, exits with status 0, and records `dispatch.acknowledged`. The supervisor and dashboard falsely report the agent as running.
- **Secondary Risks (Finding S1):**
  - `privateDispatcherCopy` defaults to `os.tmpdir()` (`/tmp`). On hardened production systems where `/tmp` is mounted with the `noexec` mount option, executing the copied script will fail with `EACCES` (`Permission denied`).
  - If a custom dispatcher relies on companion scripts or shared modules located relative to its directory (e.g. `$(dirname "$0")/../lib`), copying only the single executable file into an isolated temporary folder causes imports/sourcing to fail.

---

### 3. Documented Non-Fix: `P.HOME` Assertion at the Shared Writer

**Status: Honest, Sound, and Justified.**

- In `docs/prd/2026-11-27-autonomous-loop.md:111`:
  > *Not fixed, by decision: an unconditional P.HOME assertion at the provider write point, because the same apply() also writes strategy changes (env.sh, project docs) and temp-home targets legitimately; a real fix splits the provider writer from the strategy writer (refactor, no route today)*
- **Analysis:**
  - The low-level writer `apply()` in `src/provider-apply.mjs:68-96` is called from two different upstream modules:
    1. `provider-apply.mjs:apply` (for provider configuration files, e.g. `~/.codex/config.toml`, `~/.claude/settings.json`).
    2. `strategy.mjs:applyPlan` (lines 638-645), which writes strategy plans containing dotfiles, project `docs/agents/fleet.json`, and project documentation files (`CLAUDE.md`, `AGENTS.md`) across configured projects.
  - Projects legitimately reside outside `/home/orca` (e.g. worktrees in `/home/orca/projects/...`, alternative workspaces, or temporary directories in unit tests).
  - Changes generated by `strategy.mjs:buildPlan` for project files intentionally do not set `change.homeBound`.
  - If `apply()` were to assert `insideDir(P.HOME, change.file)` unconditionally, any `applyPlan` invocation on a project outside `P.HOME` would be rejected or throw, breaking legitimate project updates and breaking unit test suites executing against temporary directories (`os.tmpdir()`).
  - Upstream containment is already strictly enforced:
    1. Provider changes rendered by `plan()` (`src/provider-apply.mjs:53-58`) canonicalize `target.home` via `realPathOf` and tag every rendered change with `homeBound: home`.
    2. `apply()` verifies `if (change.homeBound && !insideDir(change.homeBound, change.file))` (`:77-80`).
    3. `src/strategy.mjs:targetErrors` (`:110`) rejects any target with `appliesItself: true` unless `sameRealDir(t.home, P.HOME)`.
    4. The HTTP endpoint `/api/providers/apply` constructs its plan server-side using `PA.plan()` rather than accepting unverified client-supplied file write previews.
  - The non-fix reasoning is technically correct and preserves essential system functionality without creating an exploitable vulnerability.

---

### 4. Judgment of Documented Non-Fixes (`owned-target P.HOME` assertion and `fd-exec`)

- **`owned-target P.HOME` assertion:**
  Judged **honest and sound** (see detailed analysis in Item 3 above).
- **`fd-exec`:**
  In T17c, `fd-exec` was documented as a non-fix because Node.js lacks core `fexecve(2)` support and copying executables to temporary scratch spaces introduces secondary risks.
  The attempt in T17d to implement the temporary file copy pattern (`privateDispatcherCopy`) directly demonstrates why T17c's original caution was warranted: the temporary copy broke asynchronous/background execution (`--bg`) due to eager cleanup.
  Between an unexploitable microsecond race window on an operator-allowlisted system path (which already requires root or operator write permissions on `/usr/local/bin` to exploit) versus broken background dispatch and `noexec` failures, the double-check verification pattern (`checkProjectDispatcher` called at validation and again immediately before `spawnSync`) is significantly safer.

---

## Findings

### Blocking

#### B1 — Synchronous `copy.cleanup()` deletes `privateDispatcherCopy` before background dispatcher can re-exec
- **File:** `bin/agent-project`
- **Line:** 233
- **Severity:** `blocking`
- **Summary:** Synchronous copy.cleanup() deletes the privateDispatcherCopy before agent-dispatch background process (--bg) can execute nohup realpath $0.
- **Reproduced Scenario:**
  1. Configure a project `docs/agents/fleet.json` with an allowed dispatcher:
     ```json
     {
       "project": "demo",
       "runtime": { "dispatcher": "/usr/local/bin/agent-dispatch" },
       "lanes": [{ "agent": "codex", "lane": "core", "model": "gpt-6.2-sol", "capabilities": ["core"] }]
     }
     ```
  2. Dispatch a task using `agent-project` with `--bg`:
     ```bash
     bin/agent-project --project /path/to/demo --agent codex --brief brief.md --bg
     ```
  3. `agent-project` copies `/usr/local/bin/agent-dispatch` to `/tmp/a2m-dispatch-XXXXXX/agent-dispatch` and runs `spawnSync`.
  4. `/usr/local/bin/agent-dispatch` handles `--bg` by running:
     `nohup "$(realpath "$0")" "${args[@]}" > "$dlog" 2>&1 < /dev/null &`
     and exits status 0.
  5. `spawnSync` returns status 0. `bin/agent-project:233` immediately runs `copy.cleanup()`, deleting `/tmp/a2m-dispatch-XXXXXX/agent-dispatch`.
  6. The background process evaluates `"$(realpath "$0")"`. The file is gone.
  7. Log in `.worktrees/<repo>/<branch>.dispatch.log`:
     ```
     realpath: /tmp/a2m-dispatch-XXXXXX/agent-dispatch: No such file or directory
     nohup: failed to run command '': No such file or directory
     ```
  8. `agent-project` reports exit code 0 (`started codex on ... in background`), but the background worker was never launched.
- **Remediation:**
  Revert `privateDispatcherCopy` from `bin/agent-project` and retain the pre-spawn double check (`checkProjectDispatcher(fromFleet)` at lines 221-224), which was already accepted in T17a r2; OR, if private copies must be used, avoid cleaning up synchronously when `--bg` is passed, or modify `agent-dispatch` so it does not rely on re-executing `realpath "$0"`.

---

### Should-Fix

#### S1 — `privateDispatcherCopy` fails on `noexec` temp mounts and isolates single executables
- **File:** `src/lane.mjs`
- **Line:** 63
- **Severity:** `should-fix`
- **Summary:** privateDispatcherCopy copies only the single executable file into os.tmpdir(), failing if tmp is mounted noexec or if dispatcher references sibling files relative to $0.
- **Detail:**
  Creating temporary executable files under `os.tmpdir()` (`/tmp`) will fail with `EACCES` on security-hardened hosts where `/tmp` is mounted with the `noexec` flag. Furthermore, copying only the primary dispatcher executable breaks any dispatcher implementation that resolves auxiliary scripts or configuration files relative to `$(dirname "$0")`.

---

### Notes

#### N1 — Soundness of documented non-fix for `P.HOME` assertion at shared `apply()` writer
- **File:** `docs/prd/2026-11-27-autonomous-loop.md`
- **Line:** 111
- **Severity:** `note`
- **Summary:** Documented non-fix for P.HOME assertion at shared apply() writer is sound; splitting provider and strategy writers remains an architectural refactor for the future.
- **Detail:**
  `apply()` is shared between provider credential files and `strategy.mjs:applyPlan`. Enforcing an unconditional `insideDir(P.HOME, change.file)` in `apply()` would prevent writing project docs and fleet files to projects located outside HOME. An architectural separation of provider configuration writes from project/strategy file writes is the appropriate long-term cleanup.

---

## Checks Performed

1. Inspected full `git diff 0b0272a 8518fa8` across `bin/agent-project`, `src/assessment.mjs`, `src/lane.mjs`, `docs/prd/2026-11-27-autonomous-loop.md`, `tasks/T17d-security-followups.task.json`, and `test/security-hardening-2.test.mjs`.
2. Traced all submission, reassessment, and dispatch call sites in `src/assessment.mjs` (`api.submit`, `tick` step 0, `tick` step 1, `tick` step 2, `decide('authorize')`, `decide('reassess')`, `decide('retry')`, `decide('reassign')`, and `runJob`).
3. Verified fail-closed path containment in `tick` step 2: untrusted jobs with tampered symlinks or invalid paths transition to `awaiting-orchestrator` and are not resubmitted.
4. Verified that trusted operator jobs (`channel: 'local'`) skip path containment checks in `tick` step 2 and resubmit normally.
5. Replayed `bin/agent-project` with `--bg` and `runtime.dispatcher = '/usr/local/bin/agent-dispatch'`: reproduced the silent background failure (`nohup: failed to run command '': No such file or directory`) caused by premature `copy.cleanup()`.
6. Verified operator invocations (`--dispatcher` and `AGENT2MIND_DISPATCH`) preserve existing behavior without invoking `privateDispatcherCopy`.
7. Analyzed `apply()` callers in `src/provider-apply.mjs` and `src/strategy.mjs:applyPlan` confirming that an unconditional `P.HOME` assertion in `apply()` would break strategy writes to external project repositories.
8. Ran unit test suite:
   ```bash
   node --test test/security-hardening-2.test.mjs
   ```
   **Output:** 3 tests, 3 pass, 0 fail (duration ~179ms).
9. Ran full regression test suite:
   ```bash
   npm test
   ```
   **Output:** 1222 tests, 1222 pass, 0 fail, 0 skipped, 0 cancelled (duration ~43.4s).
10. Validated `tasks/reviews/T17d-agy-review-2026-11-28.verdict.json` using `src/review-verdict.mjs:parseVerdict`: **Passed with zero errors.**

---

## Areas Not Verified

- Windows path semantics and drive-letter resolution.
- Multi-account environments where `AGENT2MIND_AGENT_HOME` points to distinct Linux users.
- Live external network / LLM provider API connectivity (offline test harness used).
