#!/usr/bin/env bash
# agent2mind runs as the account that owns the agents it should manage. By default that is
# the current account (standalone); set A2M_RUN_AS=orca to manage Orca's agents instead.
#
#   ./bin/serve.sh                                   # current account, loopback :7317
#   A2M_RUN_AS=orca ./bin/serve.sh                   # Orca account (uses sudo)
#   HOST=100.91.241.104 A2M_TOKEN=... ./bin/serve.sh # tailnet → http://<tailscale-ip>:7317
#   HOST=0.0.0.0 A2M_TOKEN=... ./bin/serve.sh        # any interface (needs a firewall you trust)
#
# Binding anything other than loopback *requires* A2M_TOKEN: this dashboard can rewrite agent configs.
# For a second instance alongside the Orca service use a different PORT and AGENT2MIND_STATE.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
run() {
  PORT="${PORT:-7317}" HOST="${HOST:-127.0.0.1}" A2M_TOKEN="${A2M_TOKEN:-}" \
  AGENT2MIND_AGENT_HOME="${AGENT2MIND_AGENT_HOME:-}" \
  AGENT2MIND_STATE="${AGENT2MIND_STATE:-}" \
  AGENT2MIND_PROJECT_ROOTS="${AGENT2MIND_PROJECT_ROOTS:-}" \
  AGENT2MIND_DISPATCH="${AGENT2MIND_DISPATCH:-}" \
  AGENT2MIND_DISPATCH_ALLOW="${AGENT2MIND_DISPATCH_ALLOW:-}" \
  AGENT2MIND_ASSIGNMENT_LOG="${AGENT2MIND_ASSIGNMENT_LOG:-}" \
  AGENT2MIND_FLEETGEO_DIR="${AGENT2MIND_FLEETGEO_DIR:-}" \
  JEV_LOG="${JEV_LOG:-}" AGENT2MIND_CONTEXT="${AGENT2MIND_CONTEXT:-}" ORCA_PANE_KEY="${ORCA_PANE_KEY:-}" \
  exec node "$here/src/server.mjs"
}
target="${A2M_RUN_AS:-$(id -un)}"
if [ "$target" = "$(id -un)" ]; then run; fi
exec sudo -u "$target" env PORT="${PORT:-7317}" HOST="${HOST:-127.0.0.1}" A2M_TOKEN="${A2M_TOKEN:-}" \
  AGENT2MIND_AGENT_HOME="${AGENT2MIND_AGENT_HOME:-}" \
  AGENT2MIND_STATE="${AGENT2MIND_STATE:-}" \
  AGENT2MIND_PROJECT_ROOTS="${AGENT2MIND_PROJECT_ROOTS:-}" \
  AGENT2MIND_DISPATCH="${AGENT2MIND_DISPATCH:-}" \
  AGENT2MIND_DISPATCH_ALLOW="${AGENT2MIND_DISPATCH_ALLOW:-}" \
  AGENT2MIND_ASSIGNMENT_LOG="${AGENT2MIND_ASSIGNMENT_LOG:-}" \
  AGENT2MIND_FLEETGEO_DIR="${AGENT2MIND_FLEETGEO_DIR:-}" \
  JEV_LOG="${JEV_LOG:-}" AGENT2MIND_CONTEXT="${AGENT2MIND_CONTEXT:-}" ORCA_PANE_KEY="${ORCA_PANE_KEY:-}" node "$here/src/server.mjs"
