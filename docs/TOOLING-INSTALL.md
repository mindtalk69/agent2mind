# Installing the tooling defaults on a clean machine

`tooling` detects RTK, jCodeMunch, and TokenEconomizer and **refuses to fake an apply** when a
required tool is missing. It prints the install command instead. Nothing is installed silently.

## One command

```bash
./bin/install-tooling.sh          # dry run: prints every command
./bin/install-tooling.sh --yes --accept-third-party    # installs for the current account
node src/cli.mjs tooling --all --yes --accept-third-party
```

RTK, jCodeMunch, TokenEconomizer and uv are **third-party** projects. The bootstrap and the
dashboard show their credits, source links and licences before any write; `--yes` alone is refused.
Review [`THIRD-PARTY.md`](THIRD-PARTY.md) — jCodeMunch is free for non-commercial use only and
commercial use needs a paid licence.

Run it as the account that owns the agents:

- `mlk` for Claude Code in the TUI.
- `orca` for the Orca runtime. Use the Orca checkout (`/home/orca/projects/agent2mind`) so its
  `src/cli.mjs` is the current one.

The dashboard **Tooling → Apply** performs the same project + MCP setup for the service account
(`orca`); it cannot install missing host binaries, so run the bootstrap once per account first.

## Manual install

### RTK — command-output compression

Source: <https://github.com/rtk-ai/rtk>

```bash
# macOS / Linux
brew install rtk
# or
curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh

# Windows
winget install rtk-ai.rtk
```

Verify the right package (another “rtk” exists):

```bash
rtk --version
rtk gain          # must show the savings dashboard
```

`tooling` writes the project `.codex/hooks.json`; for other agents RTK has its own global init:

```bash
rtk init -g                 # Claude Code / Copilot
rtk init -g --codex         # Codex
rtk init -g --opencode
rtk init -g --agent pi
rtk init --agent hermes
```

### jCodeMunch MCP — code context

Source: <https://github.com/jgravelle/jcodemunch-mcp>. Requires Python 3.10+ and
[`uv`](https://docs.astral.sh/uv/).

```bash
# if uv is missing
curl -LsSf https://astral.sh/uv/install.sh | sh

uv tool install jcodemunch-mcp
jcodemunch-mcp --version
```

`tooling --yes` then registers the MCP server with `claude`, `codex`, `agy`, `pi`, `grok`,
`opencode`, and `hermes` for that account. The official `jcodemunch-mcp install` command only
targets Claude/Cursor/Windsurf/Continue, so the per-agent step is deliberate.

### TokenEconomizer — per-agent experience plugin

Source: <https://github.com/microsoft/TokenEconomizer>. Requires Python 3.10+.

```bash
git clone https://github.com/microsoft/TokenEconomizer.git ~/TokenEconomizer
```

`tooling --yes` runs the plugin registration for Claude, Codex, Pi, OpenCode and Hermes. Agents
without a plugin (Agy, Grok, Muse, Kimi, DSH, CodeBuddy, Goose, Cline) still get RTK and jCodeMunch
where they support them.

## What the preflight prints

```text
  tools:  rtk=MISSING jcm=MISSING te=MISSING
  install missing tools first:
    rtk: curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh
    jcodemunch-mcp: uv tool install jcodemunch-mcp
    TokenEconomizer: git clone https://github.com/microsoft/TokenEconomizer.git ~/TokenEconomizer
  refused: missing tool
```

That is intentional: a project apply never claims success while a required binary is absent.

## Team checklist

1. Clone the repo on the machine.
2. As `mlk`: `./bin/install-tooling.sh --yes --accept-third-party`, then
   `node src/cli.mjs tooling --all --yes --accept-third-party`.
3. As `orca`: repeat from the Orca checkout, so Orca’s own MCP registry and project copies are set.
4. Commit the generated project files (`AGENTS.md`, `CLAUDE.md`, `RTK.md`, `.codex/hooks.json`,
   fleet/docs files) in each project.
5. Start a new agent session so hooks, MCP servers and `AGENTS.md` load.
6. Verify in the session: `jcodemunch_guide` (or `mcp__jcodemunch__*`) is present; `rtk gain` works;
   the Task/Tooling modal shows RTK + jCM + MCP + TokenEconomizer flags.

## Notes

- The script uses the vendors’ official installers only with `--yes`; without it, it is a dry run.
- It never uses `sudo` and never installs into `/usr/local`.
- `uv tool install` puts the binary in `~/.local/bin`; new shells need that directory on `PATH`.
- If `jcodemunch-mcp` is missing but `uvx` exists, project init can fall back to `uvx`, but MCP
  registration still needs the installed `jcodemunch-mcp` command — install it rather than relying
  on the fallback for a team setup.
