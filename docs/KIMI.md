# Kimi Code CLI (`kimi`)

Status on `mlk-server`, 2026-11-10. Kimi is **dispatchable now**: the shared dispatcher has a
`kimi)` branch and the roster says so. This file records what changed, the per-account login, and how
to regenerate the branch. It is not an assignment by itself; `sapa-bnn` carries the first lane.

| fact | value | source |
|---|---|---|
| binary | `/home/mlk/.kimi-code/bin/kimi`, 2.4.1; shared `.agents/bin/kimi → .agents/kimi-code/bin/kimi` | `which kimi`, `kimi --version` |
| roster | `data/agents.json`, lane *review & second opinion*, `dispatchable: true` (2026-11-10) | roster |
| headless | `kimi -p "$prompt"` (`-p/--prompt`: “run one prompt non-interactively”); `--auto`, `-m/--model`, `--output-format` | `kimi --help`, `src/headless.mjs` |
| dispatcher | shared `/usr/local/bin/agent-dispatch` has the `kimi)` branch and whitelist entry (installed 2026-11-10) | `grep -n 'kimi)' /usr/local/bin/agent-dispatch` |
| branch flags | `kimi ${KIMI_FLAGS:---auto} -p "$prompt" </dev/null` | installed branch |
| auth (`orca`) | operator configured a default model on 2026-11-10; login lives in `/home/orca/.kimi-code` | operator report; the `mlk` shell cannot read it |
| auth (`mlk`) | `~/.kimi-code/config.toml` is comment-only (no `default_model`); `kimi -p` exits **1**: *No model configured* | live 2026-11-10 |
| model display | `src/scan.mjs` reads `default_model` from the running account's config; the orca snapshot reports `kimi-code/k3.1-pro`; an explicit `KIMI_FLAGS --model` wins | `test/kimi-config.test.mjs` |
| Orca | still **no agent id**, so **Deploy** skips it; `agent-dispatch`/`agent-project` are the dispatch path | `src/verify.mjs` |
| evidence | 0 routing rows, score `—` | `node src/cli.mjs scan` |

## What changed (2026-11-10)

1. `/usr/local/bin/agent-dispatch` gained the kimi branch, installed from the validated private copy
   `.agents/bin/agent-dispatch-kimi` (the installer backed up the old file as
   `/usr/local/bin/agent-dispatch.bak.*`). `bash -n` is clean and
   `agent-dispatch run kimi …` now fails on the missing task file, not `unknown agent`.
2. `data/agents.json` flipped `dispatchable` to `true` for kimi (backup: 600, alongside the file).
3. The installed shared file is a **snapshot** with every previous branch plus kimi and a PATH
   prepend for `.agents/bin`. Regenerate and reinstall it whenever the root dispatcher changes.

The Architecture panel’s amber **Waiting — “Dispatcher has no branch for this agent”** comes from
this same flag pair (`public/arch-model.js` uses `agent.dispatchable`). It clears after the
`agent2mind` service restarts, because the roster is loaded at process start.

A **generated** `fleet.json` lane still carries the `dispatchable` value from when it was written.
After the roster flips, re-run Preview/Apply for every project that lists kimi so the lane records
`dispatchable: true`; until then `fleet_capabilities`/Hermes read the lane as false even though the
machine supports it. `sapa-bnn` is the first such project.

## Per-account login (still true)

`kimi` reads `~/.kimi-code/config.toml` of the account running it. **Dispatch as `orca`**, the account
configured on 2026-11-10. From an `mlk` shell the same command fails with *No model configured*.

```bash
# as orca
kimi -p "Reply with exactly: OK"     # exit 0 proves the model
bin/agent-project <project> --lane "review & second opinion" --brief tasks/review.md --dry-run
```

A lane model may be empty (the headless config owns provider/model); if it names one, it must be in
that account’s `advertised` list — the scan adds the `default_model` it reads. `sapa-bnn`’s lane uses
`kimi-code/k3.1-pro`.

## Regenerate the branch

```bash
node tools/patch-dispatcher.mjs \
  --source /usr/local/bin/agent-dispatch \
  --out .agents/bin/agent-dispatch-kimi \
  --path /home/mlk/projects/agent2mind/.agents/bin
bash -n .agents/bin/agent-dispatch-kimi
```

If the shared file already has the branch, `--check` exits 0 and `--out` only refreshes the PATH line.
To publish the regenerated copy as root (never edit the root file in place):

```bash
sudo cp -p /usr/local/bin/agent-dispatch /usr/local/bin/agent-dispatch.bak.$(date +%Y%m%d-%H%M%S)
sudo install -m 755 .agents/bin/agent-dispatch-kimi /usr/local/bin/agent-dispatch
sudo bash -n /usr/local/bin/agent-dispatch
```

## Verify

```bash
grep -n 'kimi)' /usr/local/bin/agent-dispatch            # branch + whitelist
agent-dispatch run kimi probe/branch /nonexistent.md     # → task file not found (not unknown agent)
sudo -u orca bash -lc 'kimi -p "Reply with exactly: OK"' # → exit 0
node src/cli.mjs scan | grep kimi                        # ready, model for that account
```

A real dispatch still needs a `Files:` allowlist and a `## How to verify` command in the brief.
