#!/usr/bin/env bash
# Print the SSH tunnel that reaches agent2mind from your desktop, plus the URL to open.
set -euo pipefail
host=$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["Self"]["DNSName"].rstrip("."))' 2>/dev/null || echo mlk-server)
user=${1:-mlk}
port=${PORT:-7317}
cat <<TXT
1) on your desktop:

   ssh -N -L ${port}:127.0.0.1:${port} ${user}@${host}

2) then open:

   http://localhost:${port}

Nothing binds beyond 127.0.0.1 on the server, so no token is needed this way.
TXT
