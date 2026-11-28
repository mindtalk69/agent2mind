# T17d Round-2 Independent Security Review — Hardening follow-ups from T17a and T17b reviews (agy)

- **Date:** 2026-11-28
- **Reviewer:** `agy/gemini-3.8-flash-high`
- **Type:** Independent read-only security review under orchestration exception `T17d-security-followups` (two reviewers per T26 rule).
- **Constraints Observed:** Read-only review; no implementation files modified; no servers started on ports 7317 or 7417; no external network used; followed `.agents/skills/karpathy-guidelines/SKILL.md`.
- **Base:** `0b0272a` (main)
- **Head Reviewed:** `7dc2d23` (`agent/claude/T17d-security`, `fix(security): T17d round 2 — keep a content-addressed dispatcher copy (agy B1, S1)`)
- **Diff Inspected:** `git diff 0b0272a 7dc2d23` in full (`bin/agent-project`, `docs/prd/2026-11-27-autonomous-loop.md`, `src/assessment.mjs`, `src/lane.mjs`, `tasks/T17d-security-followups.task.json`, `test/security-hardening-2.test.mjs`).

---

## Verdict

**ACCEPT.**

In round 1 (`8518fa8`), a blocking regression (**Finding B1**) was identified: `bin/agent-project` invoked `copy.cleanup()` synchronously immediately after `spawnSync`, which prematurely deleted the private temporary dispatcher copy before detached background processes (`agent-dispatch --bg`, invoked by the supervisor and Hermes) could re-execute `"$(realpath "$0")"`. This caused all background dispatches using fleet dispatchers to fail silently (`realpath: /tmp/...: No such file or directory`). Additionally, **Finding S1** noted that storing executable copies in `os.tmpdir()` (`/tmp`) would fail on hardened systems with `noexec` mounts.

In round 2 (`7dc2d23`), the orchestrator fully resolved both issues:
1. **B1 Resolved:** `bin/agent-project` no longer executes a synchronous `copy.cleanup()`. Instead, `privateDispatcherCopy` stores copies in a content-addressed cache keyed by the SHA-256 hash of the binary in `path.join(P.STATE_DIR, 'dispatchers')`. Because the file is kept in place, the detached background execution of `agent-dispatch --bg` evaluates `"$(realpath "$0")"` successfully.
2. **S1 Resolved:** The copy destination is located in the user's state directory (`$STATE_DIR/dispatchers/` in `$AGENT2MIND_HOME/.agent2mind`), eliminating the failure risk associated with `noexec` mounts on `/tmp`.
3. **No Regressions:** Supervisor reassessment re-checks (Scope Item 1) remain sound and fail closed; operator dispatch paths (`--dispatcher` and `AGENT2MIND_DISPATCH`) are completely untouched; and the documented non-fixes are technically justified and sound.

---

## Detailed Analysis of Scope Items

### 1. Supervisor Reassessment Re-check (`src/assessment.mjs:1228-1237`)

**Status: Verified Sound and Fail-Closed; No Regressions.**

- **Code Under Review:**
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
  - An untrusted channel (`channel !== 'local'`, as defined by `isUntrusted` allowlist in `src/mcp-guard.mjs:23`) must pass `checkTaskPaths(job.task, { roots: deps.projectRoots })`.
  - If any path was tampered with (e.g. `projectRoot` or `brief` was moved outside `projectRoots`, deleted, or replaced with an out-of-bounds symlink), `paths.ok` evaluates to `false`.
  - If the path exists and is inside `projectRoots`, but the resolved canonical realpath differs from the path originally validated and stored on `job.task` (`paths.projectRoot !== job.task.projectRoot` or `paths.brief !== job.task.brief`), `changed` evaluates to `true`.
  - In either case (`!paths.ok || changed`), `block(job, ...)` transitions the job to `state: 'awaiting-orchestrator'`, attaching detailed reason diagnostics. Crucially, `continue` executes, bypassing `store.submit(...)`.
  - Verified by regression test `test/security-hardening-2.test.mjs:36` ("T17b r3 N2: the supervisor reassessment re-checks an untrusted job and holds it when its paths changed"): when an in-project `brief.md` is swapped for an out-of-tree symlink and reassessment triggers, the job is held in `awaiting-orchestrator` with `reassessment refused`.

- **Does a trusted job behave exactly as before?**
  **Yes.**
  - For operator jobs where `job.task.channel === 'local'`, `isUntrusted('local')` returns `false`.
  - The path-containment validation block is bypassed completely.
  - Local operator jobs that target external directories or custom non-standard locations proceed directly to `store.submit(job.task, { now, reassess: reason })` as before.

---

### 2. `privateDispatcherCopy` (`src/lane.mjs:66-83`) & Integration in `bin/agent-project:220-234`

**Status: Verified Sound and Fixed; Round-1 B1 and S1 Successfully Resolved.**

- **Code Under Review:**
  In `src/lane.mjs`:
  ```javascript
  export function privateDispatcherCopy(file, { dir = path.join(P.STATE_DIR, 'dispatchers') } = {}) {
    try {
      const content = fs.readFileSync(file);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.chmodSync(dir, 0o700);
      const copy = path.join(dir, createHash('sha256').update(content).digest('hex'));
      let current = null;
      try { current = fs.readFileSync(copy); } catch { /* not there yet */ }
      if (!current || !current.equals(content)) {
        const tmp = `${copy}.tmp-${process.pid}-${Date.now()}`;
        fs.writeFileSync(tmp, content, { mode: 0o700 });
        fs.renameSync(tmp, copy);
      }
      fs.chmodSync(copy, 0o700);
      if (!fs.readFileSync(copy).equals(content)) return { ok: false, error: 'dispatcher copy does not match the checked file' };
      return { ok: true, path: copy };
    } catch (e) { return { ok: false, error: `cannot copy dispatcher: ${e.message}` }; }
  }
  ```

  In `bin/agent-project`:
  ```javascript
  if (projectChosen) {
    const again = checkProjectDispatcher(fromFleet);
    if (!again.ok || again.file !== dispatcher) { console.error(`agent-project: dispatcher changed after it was checked; refusing to run it`); return 2; }
  }
  let copy = null;
  if (projectChosen) {
    copy = privateDispatcherCopy(dispatcher);
    if (!copy.ok) { console.error(`agent-project: ${copy.error}; refusing to run it`); return 2; }
  }
  const run = spawnSync(copy ? copy.path : dispatcher, args, { stdio: 'inherit', env, cwd: project });
  ```

- **Analysis of Changes from Round 1:**
  1. **Persistence & Lifecycle:**
     - In round 1, `privateDispatcherCopy` created a temporary directory under `/tmp` and returned a `cleanup()` callback. `bin/agent-project` called `copy.cleanup()` synchronously immediately following `spawnSync`. This broke `agent-dispatch --bg`, which forks via `nohup "$(realpath "$0")" &` and exits the foreground process immediately with code 0.
     - In round 2, `copy.cleanup()` was removed from `bin/agent-project:233`. The copy is retained in `$STATE_DIR/dispatchers/` (`/home/orca/.config/agent2mind/dispatchers/`). When `agent-dispatch --bg` re-executes `$(realpath "$0")` in the detached child, the binary remains intact and valid.
     - Verified by test `test/security-hardening-2.test.mjs:73` ("T17d B1: a dispatcher that re-executes $(realpath $0) in the background still runs from the private copy") as well as live execution against `/usr/local/bin/agent-dispatch`.
  2. **Content-Addressing & Bounded Storage:**
     - The stored file name is `createHash('sha256').update(content).digest('hex')`.
     - Multiple dispatches of the same dispatcher binary do not duplicate files on disk; `current.equals(content)` short-circuits the write and reuses the existing copy.
     - Disk consumption is strictly bounded by the number of unique binary revisions of dispatchers used on the host (typically 1, ~12KB).
  3. **Location & Mount Protection (S1):**
     - By defaulting to `path.join(P.STATE_DIR, 'dispatchers')`, copies live on the user's home partition rather than `os.tmpdir()` (`/tmp`). This eliminates execution failures on production servers where `/tmp` is mounted with the `noexec` flag.
  4. **Permissions and Atomicity:**
     - The dispatchers directory is created/chmoded to mode `0o700`.
     - The copy is written to a private temporary file (`${copy}.tmp-${process.pid}-${Date.now()}`) with mode `0o700` and atomically renamed via `fs.renameSync(tmp, copy)`.
     - The final file mode is asserted as `0o700`.
     - Content verification reads the written file and compares buffers (`fs.readFileSync(copy).equals(content)`) before returning `{ ok: true, path: copy }`.
  5. **Operator Dispatch Behavior Preserved:**
     - `projectChosen` is defined at `bin/agent-project:85`:
       ```javascript
       const projectChosen = !opts.dispatcher && !process.env.AGENT2MIND_DISPATCH && !!fromFleet;
       ```
     - Whenever `--dispatcher <path>` or `AGENT2MIND_DISPATCH=<path>` is specified by an operator, `projectChosen` evaluates to `false`.
     - `copy` remains `null`, `privateDispatcherCopy` is not called, and `spawnSync` executes the operator-provided dispatcher path directly with zero behavioral alteration.

---

### 3. Judgment of Documented Non-Fixes

#### A. Documented Non-Fix: `P.HOME` assertion at shared `apply()` writer
- **PRD Citation:** `docs/prd/2026-11-27-autonomous-loop.md:111`:
  > *"Not fixed, by decision: an unconditional `P.HOME` assertion at the provider write point, because the same `apply()` also writes strategy changes (env.sh, project docs) and temp-home targets legitimately; a real fix splits the provider writer from the strategy writer (refactor, no route today)"*
- **Assessment:** **Sound, Honest, and Pragmatic.**
  - `src/provider-apply.mjs:apply` is invoked by both provider credential configuration and `src/strategy.mjs:applyPlan`.
  - While provider credential changes are strictly bound to target homes via `change.homeBound` (enforced at `src/provider-apply.mjs:77-80`: `if (change.homeBound && !insideDir(change.homeBound, change.file)) { result.refused.push(...); continue; }`), `applyPlan` writes strategy documentation and configuration into project repositories (such as `docs/agents/fleet.json` or `CLAUDE.md`).
  - Project repositories may reside outside `P.HOME` (e.g. in `/opt`, `/var`, `/srv`, or ephemeral test roots). Furthermore, test suites use mock targets with temporary directories outside `P.HOME`.
  - Unconditionally enforcing `insideDir(P.HOME, change.file)` in `apply()` would immediately break project strategy planning and multi-target deployments.
  - As documented, the appropriate architectural resolution is to decouple the provider credential writer from the generic file strategy writer in a future refactor. Leaving this unmerged while enforcing `homeBound` at the provider layer is the correct engineering decision.

#### B. Documented Non-Fix: Execution by File Descriptor (`fexecve`) vs. Private Copy
- **Source Citation:** `docs/prd/2026-11-27-autonomous-loop.md:112` (T17c review S3) & `src/lane.mjs:62-66`.
- **Assessment:** **Sound and Architecturally Consistent.**
  - Executing via file descriptor (`fexecve(2)`) directly closes TOCTOU races in native C applications by ensuring that the exact open file descriptor checked by `fstat` is passed to the kernel for execution.
  - However, Node.js `child_process.spawn` and `spawnSync` on Linux do not expose `fexecve`. Executing an open fd in Node would either require native C/C++ addons or shelling out through external helper utilities.
  - Agent2mind is deliberately designed as a zero-dependency, pure Node ESM codebase.
  - Making a private, content-addressed copy with mode `0o700` in a user-owned state directory before execution closes the replace-after-check window without requiring native binaries or compromising cross-platform Node portability.

---

## Findings

No blocking or should-fix findings were identified in round 2. Four informational notes are recorded below.

### Notes

#### N1 — Soundness of documented non-fix for `P.HOME` assertion at shared `apply()` writer
- **File:** `docs/prd/2026-11-27-autonomous-loop.md`
- **Line:** 111
- **Severity:** `note`
- **Summary:** Documented non-fix for P.HOME assertion at shared apply() writer is sound; splitting provider and strategy writers remains an architectural refactor for the future.
- **Detail:**
  `apply()` is shared between provider credential files and `strategy.mjs:applyPlan`. Enforcing an unconditional `insideDir(P.HOME, change.file)` in `apply()` would break legitimate strategy writes to project repositories located outside `P.HOME` as well as alternate targets. Provider writes remain guarded by `homeBound`.

#### N2 — Soundness of documented non-fix for `fd-exec` (`fexecve`)
- **File:** `src/lane.mjs`
- **Line:** 62
- **Severity:** `note`
- **Summary:** Documented non-fix for fd-exec (fexecve) is sound; private 0700 copy closes TOCTOU without requiring native C bindings in pure Node ESM.
- **Detail:**
  Node.js does not expose `fexecve(2)` in `child_process.spawn`. Employing a private, content-addressed, user-owned `0o700` executable copy in `P.STATE_DIR/dispatchers/` closes the TOCTOU file-swap window while preserving agent2mind's zero-dependency pure ESM architecture.

#### N3 — Lifecycle and retention of cached dispatcher copies in `P.STATE_DIR/dispatchers/`
- **File:** `src/lane.mjs`
- **Line:** 66
- **Severity:** `note`
- **Summary:** privateDispatcherCopy caches content-addressed copies indefinitely in STATE_DIR; disk usage is bounded by unique binary versions but could have an eventual prune utility.
- **Detail:**
  Copies are keyed by `sha256(content)` and retained so that long-running or detached background dispatcher tasks can re-execute reliably. Because dispatchers change infrequently and are small (~12KB), disk usage is minimal. An administrative maintenance command or age-based pruning could be added in the future if dispatchers are ever upgraded at high frequency.

#### N4 — Single-file copy semantics for multi-file dispatchers
- **File:** `src/lane.mjs`
- **Line:** 71
- **Severity:** `note`
- **Summary:** privateDispatcherCopy copies only the primary executable file; standalone dispatchers succeed, but multi-file dispatchers resolving auxiliary scripts relative to dirname $0 would need bundle staging.
- **Detail:**
  `privateDispatcherCopy` isolates and copies only the primary dispatcher executable. For the primary supported system dispatcher (`/usr/local/bin/agent-dispatch`), this is fully compatible because all dependencies are resolved from standard PATH or Git commands. If a custom project dispatcher ever relied on companion files located at `$(dirname "$0")/helper.sh`, it would not find them in `$STATE_DIR/dispatchers/`.

---

## Checks Performed

1. **Diff Inspection:**
   Inspected full `git diff 0b0272a 7dc2d23` across all 6 modified files (`bin/agent-project`, `src/assessment.mjs`, `src/lane.mjs`, `test/security-hardening-2.test.mjs`, `docs/prd/2026-11-27-autonomous-loop.md`, `tasks/T17d-security-followups.task.json`).
2. **Supervisor Reassessment Re-check:**
   Verified in `src/assessment.mjs:1228-1237` that untrusted-channel jobs (`isUntrusted(job.task.channel)`) are re-validated with `checkTaskPaths` before reassessment submit; jobs with modified symlinks or invalid paths transition to `awaiting-orchestrator` and bypass `store.submit`.
3. **Trusted Operator Exemption:**
   Verified that operator jobs (`channel: 'local'`) skip `checkTaskPaths` in `tick()` step 2 and resubmit normally without path restrictions.
4. **Resolution of Round-1 Finding B1:**
   Verified that `copy.cleanup()` was removed from `bin/agent-project:233`. Verified that `privateDispatcherCopy` stores content-addressed copies in `$STATE_DIR/dispatchers/<sha256>`. Verified via unit test and live invocation that detached background executions using `nohup "$(realpath "$0")"` re-execute successfully without file deletion errors.
5. **Resolution of Round-1 Finding S1:**
   Verified that `privateDispatcherCopy` defaults to `path.join(P.STATE_DIR, 'dispatchers')` rather than `os.tmpdir()`, avoiding execution denial on `noexec` `/tmp` partitions.
6. **Permissions and Atomicity:**
   Verified that `mkdirSync` and `chmodSync` enforce `0o700` on both the directory and the copied file, and that writes use private temporary files with atomic rename.
7. **Operator Invocations Preserved:**
   Verified that `--dispatcher` and `AGENT2MIND_DISPATCH` set `projectChosen = false`, completely bypassing `privateDispatcherCopy` and running the specified binary directly.
8. **Documented Non-Fix Analysis:**
   Evaluated the architectural necessity of sharing `apply()` between provider configuration and strategy file writing; verified that an unconditional `P.HOME` assertion would break legitimate strategy writes.
9. **Unit Test Suite:**
   Ran targeted security test suite:
   ```bash
   node --test test/security-hardening-2.test.mjs
   ```
   **Result:** 4 tests, 4 pass, 0 fail (duration ~592ms).
10. **Full Regression Test Suite:**
    Ran complete project test suite:
    ```bash
    npm test
    ```
    **Result:** 1223 tests, 1223 pass, 0 fail, 0 skipped, 0 cancelled (duration ~43.4s).
11. **Verdict File Validation:**
    Validated `tasks/reviews/T17d-r2-agy-review-2026-11-28.verdict.json` using `src/review-verdict.mjs:parseVerdict`: **Passed with zero errors.**

---

## Areas Not Verified

- Windows filesystem semantics (NTFS alternate data streams, drive letters, non-POSIX file permissions).
- Multi-account host environments where `AGENT2MIND_AGENT_HOME` points to distinct Linux user UIDs.
- Live external network and remote LLM provider APIs (all tests executed against local offline fixtures).
