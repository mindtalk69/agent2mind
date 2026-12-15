# Task: make the muse settings-path test independent of the environment (first CI failure)

Type: tail (test only) · Impact: low · Base: main
The first real GitHub Actions run (run 49580710007, `node --test`, Node 22, ubuntu-latest) passed 2772 of 2775 tests with 2 skipped and exactly one failure:
`not ok 1496 - muse settings path follows an absolute XDG_CONFIG_HOME` (`test/mcp-register.test.mjs:193`).
Cause: the third assertion calls `museSettingsPath({ home: '/home/u' })` without `xdgConfigHome`, so the function's default `process.env.XDG_CONFIG_HOME` is used. The runner sets it (actual `/home/runner/.config/muse/settings.json`, expected `/home/u/.config/muse/settings.json`). On any developer machine with `XDG_CONFIG_HOME` set the test fails the same way, so this is a real test bug, not a CI quirk. `src/mcp-register.mjs` is correct (`museSettingsPath`, line 85).

Files: test/mcp-register.test.mjs
Do NOT touch `src/`, any other test, `.github/`, `data/`.

## What to change
In the test at line 193, make the "no xdgConfigHome" case explicit and hermetic: pass `xdgConfigHome: ''` (or `null`) instead of omitting it, so the default from `process.env` is never read, and keep the other two assertions. Do not delete or weaken any assertion. Check first, by reading `museSettingsPath` (src/mcp-register.mjs:85-90), that `''` / `null` takes the home fallback; use whichever value does.
Also scan the other tests in this file for the same pattern (a `museSettingsPath`, `planMcpRegistration` or `registerMcp...` call that omits `xdgConfigHome` or `home` and would read `process.env`); fix only real cases in this file and list them in the report.

## How to verify
```
node --check test/mcp-register.test.mjs
node --test test/mcp-register.test.mjs
XDG_CONFIG_HOME=/home/runner/.config node --test test/mcp-register.test.mjs
XDG_CONFIG_HOME=/nonexistent/x HOME=/tmp/h node --test test/mcp-register.test.mjs
bash -lc 'npm test'
```
All three targeted runs must pass (the second and third fail on current main). Report in `tasks/reports/ci-fix-xdg.md`: the change, the before/after of the second command, and any other env-dependent test found (do not fix those outside this file). Do not merge; do not push.
