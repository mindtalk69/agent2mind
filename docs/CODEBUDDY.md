# CodeBuddy Code — on the roster, no dispatches yet

_Status 2026-10-30. Installed and authenticated on `mlk-server` as the Orca runtime user (2026-10-28),
and registered in `data/agents.json` + `data/strategy.json` on 2026-10-30 under the
`review & second opinion` lane. `enabled: true`; the strategy model stays empty until a model flag is
proven, so Apply writes only the dispatcher default. The Architecture diagram falls back to a `C`
badge — no vendor logo yet._

## What and where

| | |
|---|---|
| binary | `/home/orca/.local/bin/codebuddy` (also answers to `cbc`) |
| owner | `orca:orca` — same home as every other agent config |
| config + hooks | `/home/orca/.codebuddy` |
| Orca support | native agent (not custom); runtime is v1.4.243 |
| auth | done once, interactively, as orca — Tencent Cloud CN/Intl or the enterprise endpoint |

Context: the `orca-serve` AppImage was upgraded 1.4.235 → 1.4.243 on 2026-10-28 (checksum-verified
against `latest-linux.yml`); that restart is what re-probed the agent list.

## PATH and detection

`orca-serve.service` sets no `PATH`, so the runtime gets systemd's default and never sees
`/home/orca/.local/bin` directly. It does not need to: Orca's install-dir fallback
(`local-agent-install-dir-detection.ts`) probes `<runtime-home>/.local/bin`. The same probe resolves
`pi` at `/home/orca/.local/bin/pi`, so the directory is covered.

Do **not** add a `/usr/local/bin` symlink or an `Environment=PATH` drop-in unless a launch actually
fails with command-not-found. It works today without either.

CodeBuddy carries no `reportVersion` in Orca's registry (`src/shared/tui-agent-config.ts`:
`{ detectCmd: 'codebuddy', detectCmdAliases: ['cbc'] }`), so there is **no `[agent-cli-version]`
line for it in the journal**. Silence there is not evidence of a miss; only probes with a version
gate (`pi`, `opencode`) log.

## Use it

- Agent picker under **Settings → Agents**.
- Headless: `orca worktree create --agent codebuddy --prompt "<task>"`
- The first Orca launch installs its status hooks into `/home/orca/.codebuddy`, which is what gives
  working / waiting / done plus session history.

## Rules

- Install and update **as orca**: `sudo -u orca -H /home/orca/.local/bin/codebuddy update`.
- Not plain `sudo`/root: the binary auto-updates in place, and config would land in
  `/root/.codebuddy`; a root-owned copy under `/usr/local/bin` makes `codebuddy update` fail.
- Not as `mlk`: `/home/mlk/.local` is `700`, so the Orca user cannot execute from there.
- `sudo systemctl restart orca-serve` re-probes agents, but kills every live terminal. Idle only.

## If it joins the fleet

1. Done 2026-10-30: `data/agents.json` + `DEFAULT_AGENTS` in `src/agents.mjs`, by owner decision
   (it still has 0 dispatches).
2. Done 2026-10-30: `INACTIVE_AGENTS` in `public/app.js` keeps the dashed node for when it is disabled.
3. Logo: `AGENT_LOGO` in `public/app.js` is set; `public/logos.js` still falls back to the `C` badge.
4. Provider models: Tencent exposes no public catalog; leave the strategy model empty and show the
   active default.
5. Re-run `test/readable.test.mjs` — the service runs as orca and cannot read 600 files.

## Verify

```bash
sudo -u orca -H bash -lc 'command -v codebuddy && codebuddy --version'
systemctl is-active orca-serve
journalctl -u orca-serve -b --no-pager | grep -i codebuddy   # skills-scan lines only
```

## Open thread

The row has not been visually confirmed in Settings → Agents yet. If it is missing, suspect the
install path before adding PATH workarounds — the binary is expected at `/home/orca/.local/bin`.
