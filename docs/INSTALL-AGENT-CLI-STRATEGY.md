Install the binary system-wide and keep config per user

Both of your options run into the same wall: mlk and orca can't read each other's home directories.

| Install location | Result |
| --- | --- |
| Per-user under `mlk`'s home (`~/.local`, `~/.npm-global`, etc.) | Orca can't run it because it can't read `mlk`'s home. |
| Per-user under `orca`'s home | `mlk` can't run it, and the product depends on Orca being installed. |
| Shared binary in `/usr/local/bin` or `/opt`; config in each home | **Recommended.** Both accounts find the same binary on `PATH`; each keeps its own config and credentials. |

## Install by package type

```bash
# npm-based CLIs (codex, opencode, pi, …)
sudo npm install -g --prefix /usr/local <pkg>@<version>

# Python CLIs
sudo PIPX_HOME=/opt/pipx PIPX_BIN_DIR=/usr/local/bin pipx install <pkg>==<version>

# single binary / tarball
sudo install -m 755 ./<tool> /usr/local/bin/<tool>
```

## Log in separately for each account

Auth and config are not shared.

```bash
<tool> login                                          # as mlk
sudo -u orca -H bash -lc '<tool> login'               # as orca
# API keys for orca go in /home/orca/.profile (login shells), not .bashrc
grep '^export KEY=' ~/.bashrc | sudo -u orca -H bash -c 'umask 077; cat >> ~/.profile'
```

## Check both accounts see the same version

```bash
command -v <tool>; <tool> --version
sudo -u orca -H bash -lc 'command -v <tool>; <tool> --version'
```

Then run this command so agent2mind picks it up. Add a lane in `fleet.json` only if this project
should use it.

```bash
node src/cli.mjs scan
```

★ Insight ─────────────────────────────────────
- Code is shared, identity is not. The binary is the same for everyone, so it lives in a system location. Credentials, rate limits and history belong to an account, so they stay in each home. That split lets one tool serve Claude (as mlk), Orca (as orca), and a future customer install without changes.
- One upgrade covers both accounts. With per-home installs, mlk and orca slowly end up on different versions. Then a routing-log failure might come from version drift rather than the model, which corrupts the evidence that JEV and the ladder rely on.
- For agent2mind as a product, find tools through PATH (command -v), never through hardcoded paths like /home/orca/.... That way the scanner works on any machine and under any service account.
  ─────────────────────────────────────────────────