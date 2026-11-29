# Independent review: T25b run templates + fix

- Reviewer: `kimi/unknown` (the exact model identifier is not exposed to this session)
- Base: `408318a`
- Original T25b head: `b14b6f3`
- Reviewed head: `cddc525`
- Briefs: `tasks/agent-codex-t25b-run-templates.md`, `tasks/agent-codex-t25b-run-templates-fix.md`
- **Verdict: ACCEPT**

## Findings

No blocking, should-fix, or note findings. The changes stay within the two briefs' file scopes, are surgical, and include focused regression coverage consistent with AGENTS.md rule 10.

## Contract checks

- **Registration and persistence:** `src/agents.mjs:82-95` requires a non-array object for `headless`, validates 1-8 safe argv strings, and enforces `run[0] === bin`. Concrete rejected cases covered at `test/run-template.test.mjs:32-49` include `$(x)`, `run;`, a mismatched executable, non-string tokens, and too many tokens. `src/agents.mjs:23-37` backs up the registry before writing, and the test confirms the neighboring backup is mode 0600. `recordHeadlessTest` at `src/agents.mjs:121-127` also uses that write path and truncates output to 200 characters.
- **Environment contract:** `src/agents.mjs:64-72` derives `A2M_RUN_<ID>` from `envVar`; for allowed agent IDs this matches T25a's `tr 'a-z-' 'A-Z_'` in `src/dispatch-patch.mjs` at T25a head `7bee026`. `src/strategy.mjs:287-325` emits managed defaults only for enabled agents without a built-in branch, omits built-in/disabled agents, drops stale `A2M_RUN_*` lines, and applies `shellUnsafe` before writing a sourceable line. The kilocode/codex/unsafe-template scenarios are exercised at `test/run-template.test.mjs:96-110`.
- **Dispatcher detection and honest dispatchability:** `src/scan.mjs:181-188` prefers the `cmd_run` whitelist, limits fallback parsing to `run_agent`, and detects `run_template()`. At `src/scan.mjs:527-541`, a readable dispatcher yields `branch` only for a built-in branch and `template` only for generic + template + `test.ok === true`; registry-disabled agents remain false. With missing or empty dispatcher content, both enabled and disabled registry values are preserved and `dispatchVia` is `unknown`, as tested at `test/run-template.test.mjs:70-86`. `src/verify.mjs:207-232` warns rather than fails when the dispatcher file cannot be read, and its generic-fallback instructions match the brief.
- **Live execution:** `src/verify.mjs:118-137` defaults to `execFileSync`, passes argv without a shell, uses a fresh temporary cwd, removes it on both success and failure, sets `timeout: 120000`, and requires both exit 0 and stdout containing `OK`. A nonzero exit is a failure even when stdout contains `OK`; these cases are covered at `test/run-template.test.mjs:149-175`. The server moves the synchronous call into a worker at `src/server.mjs:214-229`.
- **API recording:** `src/server.mjs:1211-1240` calls `recordHeadlessTest` only on the explicit `{ live: true }` path and invalidates the scan cache afterward. The route test at `test/run-template.test.mjs:177-251` confirms static verification records nothing, live success enables template dispatch, and a later live failure records `ok: false` and disables it. Tests use injected runners and a local fixture executable, not live model calls.
- **Documentation and diff hygiene:** README.md and GUIDE.md describe registration, the one-time generic patch, and live Verify. `git diff --check 408318a cddc525` passed. No implementation files were modified by this review.

## Checks performed

- `node --check` on all six changed JavaScript source files: **6/6 passed**.
- `node --test test/run-template.test.mjs test/env-default-flags.test.mjs`: **13 passed, 0 failed**.
- `node --test test/lane-reverify.test.mjs test/run-template.test.mjs`: **15 passed, 0 failed**.
- First `npm test`: **1445 passed, 1 failed**. The failure was `test/notices.test.mjs:261` (`404` instead of `401`) in the unrelated notices route test.
- `node --test test/notices.test.mjs`: **11 passed, 0 failed**; the failure did not reproduce in isolation.
- Second `npm test`: **1446 passed, 0 failed, 0 skipped**. The implementer's full-suite count is therefore confirmed on the final run; the first failure was non-reproducing and outside the T25b diff surface.
- `git status --short data/`: empty after the targeted verification.

## Areas not verified

- No real Kilocode or other model-backed live request was made; verification used only injected runners and the local test fixture.
- No T25a generic dispatcher was installed and no end-to-end dispatch through the root-owned `/usr/local/bin/agent-dispatch` was attempted. Compatibility with its naming rule was checked against T25a source at `7bee026`.
- No dashboard server was started on ports 7317 or 7417, and no external network access was used.
