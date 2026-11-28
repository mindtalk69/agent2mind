# T17c independent security review — Hardening from T17a and T17b reviews (agy)

- Date: 2026-11-28
- Reviewer: agy/gemini-3.8-flash-high
- Type: independent read-only security review under orchestration exception `T17c-security-hardening` (two reviewers per T26 rule). No implementation file was modified; no server was started on ports 7317/7417; no external network used.
- Base: `91df8b8` (main)
- Head reviewed: `54a621d` (`agent/claude/T17c-security`, `fix(security): T17c hardening from the T17a/T17b reviews`)
- Diff reviewed: `git diff 91df8b8 54a621d` in full (`bin/agent-project`, `src/assessment.mjs`, `src/mcp-guard.mjs`, `src/provider-apply.mjs`, `tasks/T17c-security-hardening.task.json`, `test/security-hardening.test.mjs`). Callers and related contracts traced: `mcp/capabilities.mjs`, `src/hermes-cli.mjs`, `src/strategy.mjs`, `src/lane.mjs`, `src/server.mjs`.

## Verdict

**ACCEPT.** All four hardening items identified in previous reviews (T17a round 2, T17b rounds 2 and 3) are securely and cleanly closed. No legitimate operator workflows or valid inputs are broken, and the documented non-fixes are judged honest and technically justified.
- `isUntrusted` is converted to an explicit allowlist (`TRUSTED_CHANNELS = ['local']`), guaranteeing fail-closed behavior for all unknown, missing, legacy, or attacker-crafted channel strings.
- Base ref and timeout arguments are validated against strict safe charsets (`REF_RE` and `DURATION_RE`) both at package normalization and immediately before argv construction in `defaultDispatch`, eliminating option injection (`--attack-ref`), command separator injection, directory traversal (`..`), and unbounded inputs, while safely admitting legitimate Git commit SHAs, remote tracking refs, and branch paths.
- Provider planning resolves the target home to its canonical realpath upfront, rendering paths from and tagging `homeBound` with that canonical path, preventing symlink swap races between validation and apply while preserving correct writes for normal directories.
- `bin/agent-project` explicitly refuses relative paths for `--dispatcher` or `AGENT2MIND_DISPATCH` with exit code 2, preventing execution against `cwd: project`.
- All tests pass: `node --test test/security-hardening.test.mjs` (6/6 pass) and `npm test` (1132/1132 pass).

No blocking or should-fix findings were identified; three notes are recorded below for completeness.

---

## Analysis of Scope Items

### 1. `isUntrusted` allowlist (`src/mcp-guard.mjs:20-23`)

**Status: Closed; No Regressions.**

- **Implementation:**
  ```javascript
  export const TRUSTED_CHANNELS = Object.freeze(['local']);
  export function isUntrusted(channel) { return !TRUSTED_CHANNELS.includes(channel); }
  ```
- **Fail-Closed Verification:**
  Tested across inputs `[undefined, null, '', 'legacy', 'foo', 'mcp', 'coordination', 'Local', 'operator', 'trusted']`: all return `isUntrusted(c) === true`. Only the exact string `'local'` evaluates to `false`.
- **Operator Workflow Integrity:**
  - `src/hermes-cli.mjs:45` explicitly passes `{ channel: 'local' }`.
  - In-process callers without an explicit channel default to `'local'` (`src/assessment.mjs:828`).
  - Resubmits on `reassess` and `retry`/`reassign` maintain `job.task.channel || 'legacy'`, preserving `'local'` for legitimate operator jobs while keeping legacy or missing channels untrusted.
  - No operator route stores a channel other than `'local'`.
- **Channel Spoofing Resistance:**
  - In MCP `assessment_submit` (`mcp/capabilities.mjs:329`), `{ channel: 'mcp' }` is passed as an option, which unconditionally overrides any `channel: 'local'` inside `args.task` (`src/assessment.mjs:828`).
  - In coordination `objective.submitted` events (`src/assessment.mjs:1010`), `fromCoordination: true` forces `task.channel = 'coordination'` regardless of any `channel: 'local'` in the event package.
  - Proved that untrusted channels cannot obtain or downgrade to `'local'`.

### 2. Base and Timeout Validation (`src/mcp-guard.mjs:25-34`, `src/assessment.mjs:130,469-473`)

**Status: Closed; Valid Inputs Preserved.**

- **Implementation:**
  ```javascript
  const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/@-]{0,199}$/;
  const DURATION_RE = /^[1-9][0-9]{0,4}[smh]$/;
  export function dispatchArgErrors({ base = null, timeout = null } = {}) {
    const errors = [];
    if (base != null && base !== '' && (!REF_RE.test(String(base)) || String(base).includes('..'))) errors.push(`base "${base}" is not a plain git ref`);
    if (timeout != null && timeout !== '' && !DURATION_RE.test(String(timeout))) errors.push(`timeout "${timeout}" is not a duration like 45m`);
    return errors;
  }
  ```
- **Two-Tier Enforcement:**
  1. `normalizeTaskPackage` pushes any errors from `dispatchArgErrors` into `missing`. Packages containing invalid base or timeout values are placed into `needs-clarification` and never qualify for dispatch.
  2. `defaultDispatch` re-runs `dispatchArgErrors` immediately prior to assembling argv for `bin/agent-project`. If invalid args are detected, it returns `{ ok: false, error: 'invalid_dispatch_args' }` without invoking `spawnSync`.
- **Bypass Resistance:**
  - Option injection: strings starting with `-` (`--attack-ref`, `-x`) fail `^[A-Za-z0-9]`.
  - Shell / command injection: characters like `;`, `&`, `|`, `$`, `` ` ``, space, newline, or NUL fail the charset.
  - Directory traversal / ranges: strings containing `..` (`main..evil`, `../../etc/passwd`, literal `refs/...`) are explicitly rejected by `.includes('..')`.
  - Length overflow: strings longer than 200 characters fail `{0,199}`.
  - Unicode: non-ASCII characters (e.g. `café`) fail `REF_RE`.
  - Git revision expressions: syntax like `@{-1}`, `HEAD@{1}`, `HEAD~1`, and `HEAD^` fail because they either do not start with `[A-Za-z0-9]` or contain disallowed characters (`{`, `}`, `~`, `^`). This adheres to the requirement that `base` must be a plain ref or SHA, not a stateful git reflog query.
- **Legitimate Values Verified:**
  - Full 40-char commit SHAs: `34fdd2937cd07fa682fed97f3db64bfe0d9aad95` (pass).
  - Short 7-char commit SHAs: `91df8b8`, `54a621d` (pass).
  - Standard branch names: `main`, `master`, `HEAD` (pass).
  - Remote tracking branches: `origin/main` (pass).
  - Namespaced agent branches: `agent/x/y`, `agent/codex/async-scan` (pass).
  - Valid ref prefixes: `refs/heads/main`, `refs/tags/v1.0.0` (pass).
  - Valid durations: `10s`, `45m`, `2h`, `99999m` (pass).
  - Invalid durations rejected: `0m`, `45`, `45 m`, `1d`, `--help` (rejected).

### 3. Canonical Home in Provider Plan (`src/provider-apply.mjs:53-58`)

**Status: Closed; No Regressions.**

- **Implementation:**
  ```javascript
  const home = realPathOf(target.home);
  const changes = adapter.render({ provider, model, target: { ...target, home } });
  if (changes.reason) entry.skipped.push({ agent: id, reason: changes.reason });
  for (const change of changes) {
    if (change.before !== change.after) entry.changes.push({ ...change, agent: id, homeBound: home });
  }
  ```
- **Symlinked Home Race Elimination:**
  Resolving `realPathOf(target.home)` once during `plan()` ensures that all change file targets are rendered from the canonical realpath, and each change is tagged with `homeBound: home`. If an attacker swaps or alters a symlink pointing to the target home after validation, the rendered paths and boundary check (`insideDir(change.homeBound, change.file)`) remain locked to the canonical realpath established at plan time.
- **Normal Homes:**
  For standard non-symlinked paths, `realPathOf(target.home)` equals `target.home`. Existing directory structures and write operations remain completely unaffected.

### 4. Relative Dispatcher Refusal (`bin/agent-project:88-90`)

**Status: Closed; No Regressions.**

- **Implementation:**
  ```javascript
  if ((opts.dispatcher || process.env.AGENT2MIND_DISPATCH) && !path.isAbsolute(dispatcher)) {
    console.error(`agent-project: dispatcher ${dispatcher} must be an absolute path`); return 2;
  }
  ```
- **Enforcement:**
  Any relative path supplied via `--dispatcher` (e.g. `./dispatch`) or via the `AGENT2MIND_DISPATCH` environment variable is rejected immediately with an informative error on stderr and exit code 2. This prevents `child_process.spawnSync(dispatcher, ...)` from resolving relative executables against the project directory (`cwd: project`).
- This complements the check in `src/lane.mjs:47`, which already rejects relative dispatcher paths specified in a project's `fleet.json`.

---

## Honest Judgment of Documented Non-Fixes

### 1. Owned-Target `P.HOME` Assertion at the Write Point (`src/provider-apply.mjs`)
- **Review Finding (T17a r2 S1):** Recommended asserting `insideDir(P.HOME, change.file)` unconditionally at the low-level `apply()` write point.
- **Orchestrator Position:** Not implemented; documented as intentional because it would break legitimate test fixtures, temp-home test targets, and multi-account configurations where target homes legitimately reside outside `/home/orca`.
- **Judgment:** **Honest and justified.**
  An unconditional assertion against `P.HOME` inside `src/provider-apply.mjs:apply` would render the provider engine untestable in temporary directory fixtures (`os.tmpdir()`) and prevent alternative environment/account profiles.
  More importantly, the threat is already mitigated upstream:
  1. `src/strategy.mjs:110` (`targetErrors`) enforces `if (t.appliesItself && !sameRealDir(t.home, P.HOME)) errors.push(...)`, meaning any strategy target that applies itself must resolve to `P.HOME`.
  2. The server route `/api/providers/apply` (`src/server.mjs:1145-1153`) constructs the plan server-side using `PA.plan()` rather than accepting arbitrary client-supplied previews.
  3. Every rendered provider change is bound to `homeBound = realPathOf(target.home)` and validated by `insideDir(change.homeBound, change.file)` in `apply()`.
  The non-fix does not create an exploitable vulnerability.

### 2. `fd-exec` / `fexecve` of the Dispatcher (`bin/agent-project`)
- **Review Finding (T17a r2 S3):** Recommended using file descriptor execution (`fexecve`) or private binary copying to eliminate the minute TOCTOU window between dispatcher allowlist validation and `child_process.spawnSync`.
- **Orchestrator Position:** Not implemented; documented as intentional due to Node.js platform constraints and threat model boundaries.
- **Judgment:** **Honest and justified.**
  Node.js core standard library does not expose an `fexecve(2)` API in `child_process`. Implementing fd-exec would require either introducing native C++ binary addons (violating zero-dependency principles) or copying executables into temporary scratch spaces (which creates secondary security risks around permissions, `noexec` tmp mounts, and suid/capabilities).
  Furthermore, exploiting this window requires write access to the parent directory of an operator-approved dispatcher (e.g. `/usr/local/bin`). An adversary with write permissions to system executable directories already possesses root or operator-level control. `bin/agent-project:222-224` already performs a second stat and realpath check immediately prior to spawn. Documenting this limitation rather than over-engineering an unneeded mechanism is sound engineering judgment.

---

## Findings

### Blocking
None.

### Should-Fix
None.

### Notes

- **N1 — `dispatchArgErrors` `REF_RE` excludes `+` in Git ref names.**
  - File: `src/mcp-guard.mjs:27`
  - Observation: `REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/@-]{0,199}$/` excludes `+`. Under Git ref conventions (`git check-ref-format`), `+` is permitted in ref names (e.g. SemVer build metadata in release tags like `v1.2.3+20261128` or branch names like `fix/c++`).
  - Impact: Minimal / benign under current repository branch naming practices (`agent/<agent>/<slug>`, `main`), but if tags or branches containing `+` are ever used as task bases, they will be rejected by normalization.

- **N2 — `bin/agent-project` CLI does not independently validate `--base` or `--timeout`.**
  - File: `bin/agent-project:57`
  - Observation: When invoked manually by an operator directly from the command line, `bin/agent-project` passes `--base` and `--timeout` to the dispatcher without running `dispatchArgErrors`.
  - Impact: Non-blocking. Autonomous task dispatch via `src/assessment.mjs` is fully guarded at normalization and in `defaultDispatch`. For operator CLI invocations, this remains within the trusted operator trust boundary.

- **N3 — Unused `UNTRUSTED_CHANNELS` export in `src/mcp-guard.mjs`.**
  - File: `src/mcp-guard.mjs:19`
  - Observation: `export const UNTRUSTED_CHANNELS = Object.freeze(['mcp', 'coordination', 'legacy']);` is retained as an export, but `isUntrusted` now checks `!TRUSTED_CHANNELS.includes(channel)`.
  - Impact: Harmless; preserved for backward compatibility and documentation.

---

## Checks Performed

1. Inspected `git diff 91df8b8 54a621d` in full across all modified files and tests.
2. Verified fail-closed behavior of `isUntrusted` on all non-local channel strings and confirmed operator channels maintain `'local'`.
3. Executed extensive boundary probes on `dispatchArgErrors`:
   - Rejection confirmed for `--attack-ref`, `-x`, `main..evil`, `refs/...`, `../../../etc/passwd`, `café`, `@{-1}`, `HEAD~1`, `0m`, `45`, `1d`, and strings >200 chars.
   - Acceptance confirmed for `main`, `master`, `origin/main`, `agent/x/y`, `refs/heads/main`, `refs/tags/v1.0.0`, short SHA `91df8b8`, full SHA `34fdd2937cd07fa682fed97f3db64bfe0d9aad95`, `45m`, and `2h`.
4. Verified `normalizeTaskPackage` pushes invalid args to `missing`, routing tasks to `needs-clarification`.
5. Verified `defaultDispatch` aborts and returns `{ ok: false, error: 'invalid_dispatch_args' }` without spawning when invalid arguments are provided.
6. Verified `provider-apply.mjs` renders and tags canonical realpaths, protecting against post-planning symlink modification.
7. Verified `bin/agent-project` exits with status 2 when passed relative `--dispatcher` or relative `AGENT2MIND_DISPATCH`.
8. Ran unit test suite:
   ```bash
   node --test test/security-hardening.test.mjs
   ```
   **Output: 6 tests, 6 pass, 0 fail (duration ~414ms).**
9. Ran full regression test suite:
   ```bash
   npm test
   ```
   **Output: 1132 tests, 1132 pass, 0 fail, 0 skipped, 0 cancelled (duration ~44.1s).**
10. Validated `tasks/reviews/T17c-agy-review-2026-11-28.verdict.json` using `src/review-verdict.mjs:parseVerdict`: **Passed with zero errors.**

---

## Areas Not Verified

- No live external dispatcher process (e.g. `/usr/local/bin/agent-dispatch`) was spawned; verified using mock harnesses and unit test fixtures.
- No live network calls or external LLM API requests were made; verified in local read-only sandbox.
- Non-standard multi-account home setups (`AGENT2MIND_AGENT_HOME` pointing to distinct accounts) and Windows drive-letter path handling were not exercised.
