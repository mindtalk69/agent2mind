# Task (orchestrator exception, security): env.sh shell-metacharacter guard

Type: core

## Goal
env.sh is sourced by /usr/local/bin/agent-dispatch on every run; agent flags/models are written into it inside
double quotes (`export X="${X-value}"`) with no escaping, so `$`, a backtick, `"` or `\` in a flag or model (set
from the dashboard) ran or broke shell code. Reject them in `validateStrategy` (save path) and leave such a line out
of `envFileContent` with a comment (hand-edited strategy.json).

Files:
- src/strategy.mjs
- test/env-default-flags.test.mjs

## How to verify
```bash
node --check src/strategy.mjs
node --test test/env-default-flags.test.mjs
npm test
```
