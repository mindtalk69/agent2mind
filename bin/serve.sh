#!/usr/bin/env bash
# agent2mind must read/write the agent configs, which live in the orca account's home
# (~/.pi, ~/.profile, ~/.bashrc) plus /usr/local/bin/agent-dispatch, so the server runs as orca.
#
#   ./bin/serve.sh                                   # loopback only  → http://127.0.0.1:7317
#   HOST=100.91.241.104 A2M_TOKEN=... ./bin/serve.sh # tailnet        → http://<tailscale-ip>:7317
#   HOST=0.0.0.0 A2M_TOKEN=... ./bin/serve.sh        # any interface  (needs a firewall you trust)
#
# Binding anything other than loopback *requires* A2M_TOKEN: this dashboard can rewrite agent configs.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
run() {
  PORT="${PORT:-7317}" HOST="${HOST:-127.0.0.1}" A2M_TOKEN="${A2M_TOKEN:-}" \
  AGENT2MIND_AGENT_HOME="${AGENT2MIND_AGENT_HOME:-}" \
  AGENT2MIND_STATE="${AGENT2MIND_STATE:-}" \
  AGENT2MIND_PROJECT_ROOTS="${AGENT2MIND_PROJECT_ROOTS:-}" \
  AGENT2MIND_DISPATCH="${AGENT2MIND_DISPATCH:-}" \
  AGENT2MIND_ASSIGNMENT_LOG="${AGENT2MIND_ASSIGNMENT_LOG:-}" \
  JEV_LOG="${JEV_LOG:-}" AGENT2MIND_CONTEXT="${AGENT2MIND_CONTEXT:-}" ORCA_PANE_KEY="${ORCA_PANE_KEY:-}" \
  exec node "$here/src/server.mjs"
}
if [ "$(id -un)" = "orca" ]; then run; fi
exec sudo -u orca env PORT="${PORT:-7317}" HOST="${HOST:-127.0.0.1}" A2M_TOKEN="${A2M_TOKEN:-}" \
  AGENT2MIND_AGENT_HOME="${AGENT2MIND_AGENT_HOME:-}" \
  AGENT2MIND_STATE="${AGENT2MIND_STATE:-}" \
  AGENT2MIND_PROJECT_ROOTS="${AGENT2MIND_PROJECT_ROOTS:-}" \
  AGENT2MIND_DISPATCH="${AGENT2MIND_DISPATCH:-}" \
  AGENT2MIND_ASSIGNMENT_LOG="${AGENT2MIND_ASSIGNMENT_LOG:-}" \
  JEV_LOG="${JEV_LOG:-}" AGENT2MIND_CONTEXT="${AGENT2MIND_CONTEXT:-}" ORCA_PANE_KEY="${ORCA_PANE_KEY:-}" node "$here/src/server.mjs"
