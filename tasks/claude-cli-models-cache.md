# Task (orchestrator fix): cli-models cache - help headings are never model ids; a cache from another parse mode is ignored

Type: core

## Goal
Found live 2026-11-29: the pre-restart service line-parsed codebuddy --help and cached [Arguments:, Options:, Commands:] for 6 h; agent-project then refused codebuddy model hy3.

Files:
- src/scan.mjs
- test/codebuddy-settings.test.mjs

## How to verify
```bash
node --test test/codebuddy-settings.test.mjs
npm test
```
