# Task: DSH1c — Apply removes a stale default-endpoint block from .profile and .bashrc

Type: core

## Goal
DSH1b (2026-12-02) made Apply drop a stale `DEEPSEEK_BASE_URL="https://api.deepseek.com"` line from **env.sh**: when
the dsh binding uses the kind default endpoint, no override is exported (`providerEnvExportInfo(...).defaultOnly`).
Apply also writes provider exports into the login files `.profile` and `.bashrc` (src/strategy.mjs `buildPlan`,
~724-736, `queueDot` → `replaceOrAppend` ~406). That path only adds or updates blocks; it never removes one.

On 2026-12-05 the old block was still in both files:
```
# >>> agent2mind DEEPSEEK_BASE_URL >>>
export DEEPSEEK_BASE_URL="https://api.deepseek.com"
# <<< agent2mind DEEPSEEK_BASE_URL <<<
```
Every worker started from a login shell inherited it, and `dsh --profile headless` answered HTTP_404 on every prompt.
Removing the block fixed it. (The Orchestrator removed it by hand, with backups.)

Change in `buildPlan`: for each `[name, defaultValue]` in `providerInfo.defaultOnly` (the render buildPlan already
computes), if this render does **not** export `name` to the login files, remove from `P.PROFILE` and `P.BASHRC` the
**agent2mind-marked block** for `name`. A block is exactly the three lines `# >>> agent2mind NAME >>>`,
`export NAME="<value>"` and `# <<< agent2mind NAME <<<` (plus the blank line `replaceOrAppend` puts before it). Remove it
only when `<value>` equals `defaultValue` by `sameEndpoint` (src/provider-adapters.mjs). Compose the removal into the
same per-file `dotWrites` entry, so one change per file is planned and the existing backup path applies.

Never touch:
- an `export NAME=` line outside an agent2mind block (operator line);
- a block whose value differs from the default (operator override);
- a name the render exports.

Files:
- src/strategy.mjs
- test/provider-apply.test.mjs

## Classification and review
- Incorrect-result impact: high. It writes the operator's login files. Two reviewers.
- Base: main.

## Acceptance criteria (each a test in test/provider-apply.test.mjs; temp HOME, no real dotfiles)
- [ ] .profile and .bashrc contain the stale block with `https://api.deepseek.com`, and the dsh binding uses the
      default endpoint → `buildPlan` plans dotfile changes whose `after` has no `DEEPSEEK_BASE_URL` and keeps every other
      line byte-for-byte.
- [ ] The same block with `https://API.DEEPSEEK.COM:443/` (equal by `sameEndpoint`) → removed.
- [ ] The block with a non-default value (`https://proxy.example/deepseek`) → kept.
- [ ] A bare `export DEEPSEEK_BASE_URL="https://api.deepseek.com"` outside a marked block → kept.
- [ ] The binding sets a non-default endpoint (the render exports the name) → the block is updated, not removed (regression).
- [ ] Files without the block → no dotfile change planned for them (no-op).
- [ ] The DSH1b env.sh tests keep their assertions; `npm test` green.

## How to verify
```bash
node --check src/strategy.mjs
node --test test/provider-apply.test.mjs
npm test
```

## Out of scope
- Other stale provider names, env.sh (DSH1b), the dsh profile, `agent-dispatch`.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Tests use a temp HOME and never touch the real dotfiles or vault.
