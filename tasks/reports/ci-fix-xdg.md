# Muse settings-path test

The home-fallback assertion in `test/mcp-register.test.mjs` now passes `xdgConfigHome: ''`. In `museSettingsPath`, the empty value bypasses the environment default and selects `path.join(home, '.config')`. All three assertions still cover the absolute path, relative path, and home fallback.

Two other tests allowed `planMcpRegistration` to copy the ambient `XDG_CONFIG_HOME` into the returned plan. Both now pass `xdgConfigHome: ''` alongside their temporary `home` fixture.

- `plan marks installed MCP clients and skips configured ones`
- `plan skips Hermes when config.yaml already lists jcodemunch`

Their assertions were already independent of that value because neither fixture includes Muse. The remaining Muse registration calls use an explicit settings file or a plan with both paths supplied. A search for these registration helpers across the test suite found their calls only in `test/mcp-register.test.mjs`.

## Verification

Local runtime was Node v22.23.3.

| Command | Result |
| --- | --- |
| `node --check test/mcp-register.test.mjs` | Passed |
| `node --test test/mcp-register.test.mjs` | Passed |
| `XDG_CONFIG_HOME=/home/runner/.config node --test test/mcp-register.test.mjs` | Before the edit, exited 1. The settings-path assertion returned `/home/runner/.config/muse/settings.json` and expected `/home/u/.config/muse/settings.json`. After the edit, exited 0. A direct run of the file confirmed 10 passed, 0 failed. |
| `XDG_CONFIG_HOME=/nonexistent/x HOME=/tmp/h node --test test/mcp-register.test.mjs` | Passed |
| `bash -lc 'npm test'` | Passed on retry with permission for subprocesses and localhost listeners. 2,784 passed, 0 failed, 0 skipped. |

The first full run reported 56 failed test files under sandbox restrictions. Direct checks reproduced `EPERM` for Git subprocesses and localhost listeners. The permitted retry completed with exit 0. The project has no lint script.
