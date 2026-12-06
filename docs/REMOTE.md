# Reaching the dashboard from outside the server

Default: `127.0.0.1:7317`, no auth. Pick one path — they compose.

## 1. SSH tunnel — nothing listens, nothing to secure (safest)

Server: `./bin/serve.sh`   (loopback only, no token)

Desktop:

```bash
ssh -N -L 7317:127.0.0.1:7317 mlk@mlk-server
# open http://localhost:7317
```

`./bin/tunnel.sh` prints this with your tailnet name.

## 2. Tailscale Serve — a real HTTPS URL, still loopback-only (best UX)

The app stays on `127.0.0.1`; Tailscale terminates TLS and only your tailnet can reach it.
No token to carry around, no port exposed on the LAN.

This shape needs a **loopback-bound instance** (`./bin/serve.sh`). The systemd unit in §4 binds the
tailnet IP instead; its Serve target must be that same address, not `127.0.0.1`.

```bash
cd ~/projects/agent2mind && A2M_ALLOWED_HOSTS=mlk-server.tailabef2d.ts.net ./bin/serve.sh &
sudo tailscale serve --bg --https=8444 http://127.0.0.1:7317
# open https://mlk-server.tailabef2d.ts.net:8444/
```

For Tailscale Serve or another reverse proxy in front of a no-token instance, set
`A2M_ALLOWED_HOSTS` at startup to the comma-separated hostnames the proxy forwards in `Host`.
Use hostnames without ports. The comparison ignores case and surrounding whitespace in the list.
For HTTPS requests, preserve the public `Host` including any non-default port, and forward
`X-Forwarded-Proto: https` so the dashboard can match the browser's `Origin`.

Port 8444 because 443 and 8443 are already used by the Caddy / ruang-koreksi stack.
Undo with `sudo tailscale serve reset`. Check with `tailscale serve status`.

## 3. Direct tailnet bind + token

```bash
A2M_TOKEN=$(openssl rand -hex 24) HOST=100.91.241.104 ./bin/serve.sh
# open http://100.91.241.104:7317/?token=<it>
```

The first hit sets an HttpOnly cookie and redirects to a clean URL. A non-loopback bind **without**
`A2M_TOKEN` is refused at startup — this dashboard can rewrite agent configs, so it fails closed.

## 4. As a service (survives logout and reboot)

```bash
sudo install -m 644 deploy/agent2mind.service /etc/systemd/system/agent2mind.service
sudo sh -c 'umask 077; printf "A2M_TOKEN=%s\n" "$(openssl rand -hex 24)" > /etc/agent2mind.env'
sudo systemctl daemon-reload && sudo systemctl enable --now agent2mind
sudo journalctl -u agent2mind -f
```

The unit binds `HOST=100.91.241.104` and requires the token, so front it with the same address:

```bash
sudo tailscale serve --bg --https=8444 http://100.91.241.104:7317
```

If you prefer Serve → `127.0.0.1`, change the unit to `HOST=127.0.0.1` and leave `A2M_TOKEN` set.
A token-set server still requires the token from loopback, so the Serve URL is not open.
The token lives in `/etc/agent2mind.env` (600, root + systemd only), never in shell history.

## 5. From a home Mac (current setup — nothing to run locally)

The live shape: `agent2mind.service` runs on `mlk-server` as `orca`, bound to
`100.91.241.104:7317`, and Tailscale Serve fronts it at
`https://mlk-server.tailabef2d.ts.net:8444` (tailnet only). The dashboard is a web app, so the Mac
needs a browser and Tailscale — not a local checkout or a local server.

1. On the server, read the token (root-only file):

   ```bash
   sudo sed -n 's/^A2M_TOKEN=//p' /etc/agent2mind.env
   ```

2. On the Mac, with Tailscale connected, open:

   ```
   https://mlk-server.tailabef2d.ts.net:8444/
   ```

   Paste the token into the **access token** field. The server sets an HttpOnly `a2m` cookie and
   redirects to the clean URL; bookmark that. In Safari, *Share → Add to Dock* gives an app-like
   window.

Check or restart it from a server shell:

```bash
sudo systemctl status agent2mind
sudo journalctl -u agent2mind -f
sudo systemctl restart agent2mind
```

To update: as `mlk`, `cd /home/mlk/projects/agent2mind && git pull`, then restart the unit.

**Do not run `node src/server.mjs` on the Mac.** The dashboard reads and writes agent configs in
orca's home (`~/.pi`, `~/.profile`, `~/.bashrc`) and `/usr/local/bin/agent-dispatch`; on macOS every
agent would read "not on PATH" and Apply would change nothing on this server.

Fallback if Serve is unavailable — target the tailnet address, because that is what the unit binds:

```bash
ssh -N -L 7317:100.91.241.104:7317 mlk@mlk-server
# open http://127.0.0.1:7317/ and paste the token
```

## Auth model

| situation | result |
|---|---|
| `HOST=127.0.0.1`, no token | requires a loopback peer and checks `Host` against `127.0.0.1`, `localhost`, `[::1]`, and `A2M_ALLOWED_HOSTS` |
| `HOST` not loopback, no token | **refuses to start**, exit 2 |
| token set, peer not loopback | needs `?token=`, `Authorization: Bearer`, or the `a2m` cookie — else 401 |
| token set, peer loopback | still needs the token — the token check runs before the peer check |

When the HTTP parser accepts a request without `Host`, the dashboard defaults to `localhost`.

In both modes, methods other than `GET`, `HEAD`, and `OPTIONS` require a matching `Origin` when
that header is present. With no `Origin`, `Sec-Fetch-Site: cross-site` or `same-site` is refused.
Clients such as curl and the CLI can send requests without either header.

Responses carry `cache-control: no-store`, `x-frame-options: SAMEORIGIN`, `referrer-policy: no-referrer`.

## Notes

- Must run as `orca`: agent configs live in orca's home. As `mlk` it renders but every agent reads "not on PATH".
- If you front it with Caddy anyway, keep `A2M_TOKEN` too: this is a config-mutation surface.
