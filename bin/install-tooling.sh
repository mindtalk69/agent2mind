#!/usr/bin/env bash
# Install the three tooling defaults for the account that runs this script:
#   RTK (command-output compression), jCodeMunch MCP (code context),
#   TokenEconomizer (per-agent plugin; cloned, registered by `tooling`).
#
# Dry run by default: prints the exact official commands and changes nothing.
#   ./bin/install-tooling.sh                             # show the plan + licences
#   ./bin/install-tooling.sh --yes --accept-third-party  # run the official installers
#
# These are third-party projects (credits, sources and licences are printed).
# Review docs/THIRD-PARTY.md first; --yes alone is refused.
#
# Run as the account that owns the agents: `mlk` for the TUI, `orca` for Orca.
# Never sudo this script; RTK/uv/jCodeMunch install into the current user's home.
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
apply=0
accepted=0
for arg in "$@"; do
  case "$arg" in
    --yes) apply=1 ;;
    --accept-third-party) accepted=1 ;;
    -h|--help)
      sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }
run() { printf '  $ %s\n' "$*"; if [ "$apply" = 1 ]; then "$@"; fi; }
shell() { printf '  $ %s\n' "$1"; if [ "$apply" = 1 ]; then bash -c "$1"; fi; }

if [ "$apply" = 1 ] && [ "$accepted" = 0 ]; then
  if have node; then
    (cd "$here" && node --input-type=module -e 'import { thirdPartyText } from "./src/third-party.mjs"; console.log(thirdPartyText());')
  else
    sed -n '1,80p' "$here/docs/THIRD-PARTY.md"
  fi
  echo "" >&2
  echo "Refusing to install without --accept-third-party. Review the terms above and rerun:" >&2
  echo "  ./bin/install-tooling.sh --yes --accept-third-party" >&2
  exit 2
fi

# uv installs into ~/.local/bin; make the rest of this script see it.
export PATH="$HOME/.local/bin:$PATH"

say "tooling bootstrap for $(id -un)@$(hostname 2>/dev/null || echo host)"
say "mode: $([ "$apply" = 1 ] && echo APPLY || echo 'dry run (add --yes to execute)')"
say ""
say "third-party: RTK, jCodeMunch (non-commercial free; commercial use needs a paid licence),"
say "             TokenEconomizer, uv. Credits/sources/licences: docs/THIRD-PARTY.md."
say "             --yes requires --accept-third-party."

say ""
say "== prerequisites"
if have git; then say "  git: $(git --version)"; else say "  git: MISSING (required for TokenEconomizer)"; fi
if have python3; then say "  python3: $(python3 --version 2>&1)"; else say "  python3: MISSING (TokenEconomizer needs 3.10+)"; fi
if have curl; then say "  curl: yes"; else say "  curl: no (needed by the RTK/uv installers)"; fi

say ""
say "== RTK"
if have rtk; then
  say "  rtk: $(rtk --version 2>&1 | head -1)"
else
  if have brew; then
    run brew install rtk
  elif have curl; then
    shell 'curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh'
  else
    say "  install RTK manually: https://github.com/rtk-ai/rtk"
  fi
fi

say ""
say "== jCodeMunch MCP"
if have uv; then
  say "  uv: $(uv --version 2>&1 | head -1)"
else
  shell 'curl -LsSf https://astral.sh/uv/install.sh | sh'
fi
if have jcodemunch-mcp; then
  say "  jcodemunch-mcp: $(jcodemunch-mcp --version 2>&1 | head -1)"
else
  run uv tool install jcodemunch-mcp
fi

say ""
say "== TokenEconomizer"
if [ -x "$HOME/TokenEconomizer/plugin/scripts/te" ]; then
  say "  clone: $HOME/TokenEconomizer"
else
  run git clone https://github.com/microsoft/TokenEconomizer.git "$HOME/TokenEconomizer"
fi

if [ "$apply" = 1 ]; then
  say ""
  say "== verify"
  have rtk && rtk --version
  have rtk && rtk gain >/dev/null && say "  rtk gain: ok"
  have jcodemunch-mcp && jcodemunch-mcp --version
  [ -x "$HOME/TokenEconomizer/plugin/scripts/te" ] && say "  TokenEconomizer: ok"
fi

say ""
say "next (as the same account):"
say "  cd $here && node src/cli.mjs tooling --all --yes --accept-third-party"
say "then start a new agent session so the hooks and MCP server load."
