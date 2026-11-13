# agent2mind-monitor

Shows live Claude Code session activity on the agent2mind orchestration map.

Claude Code runs `scripts/hook.mjs` on session, prompt and tool events. The script posts the hook
payload to the dashboard (`POST /api/hooks/claude`), which keeps one small record per session and
pushes it to the map over the existing live stream.

## What is sent and what is kept

The script forwards the hook payload to the dashboard on the same machine by default. The dashboard
keeps only: event name, session id, project folder name, tool name, and a short target (a file's
basename, or the first word of a shell command). Prompt text, tool input, tool output and transcript
paths are discarded on arrival and never stored or shown. Sessions live in memory; a dashboard
restart forgets them, and the next event from a running session recreates its record.

If `A2M_URL` points at another machine, the full payload travels there before it is reduced — keep
it on loopback or a tunnel you trust.

## Install

Without the plugin system, from the agent2mind checkout:

```bash
node src/cli.mjs claude-hooks --project <dir>          # dry run
node src/cli.mjs claude-hooks --project <dir> --yes    # writes <dir>/.claude/settings.local.json
node src/cli.mjs claude-hooks --global --yes           # writes ~/.claude/settings.json
node src/cli.mjs claude-hooks --project <dir> --remove --yes
```

An existing settings file is backed up first, other hooks are kept, and re-running changes nothing.

As a plugin, this folder is the plugin root: `.claude-plugin/plugin.json` plus `hooks/hooks.json`,
which calls `${CLAUDE_PLUGIN_ROOT}/scripts/hook.mjs`. This layout has not yet been installed
through a marketplace; verify it with your Claude Code version before distributing.

## Configuration

| variable | default | meaning |
|---|---|---|
| `A2M_URL` | `http://127.0.0.1:7317` | dashboard origin |
| `A2M_TOKEN` | _(none)_ | bearer token, only when the dashboard was started with one |

The script has a 1.5 s timeout, prints nothing and always exits 0, so a stopped dashboard never
slows or fails a Claude Code session.

## States on the map

| state | meaning |
|---|---|
| working | a prompt was submitted or a tool is running |
| waiting | Claude Code sent a notification (permission or input needed) |
| idle | the turn finished |
| unknown | it claimed to be working but sent no event for 15 minutes |
| ended | the session ended (forgotten after 10 minutes) |
