# Task: T32b follow-up - the live test must run like a dispatch (env.sh), and the probe must read help from stderr

Type: core

## Goal
Found 2026-11-29 on the live server after the operator installed the generic dispatcher (kilocode):

1. **Live test environment.** `src/verify.mjs` default `runLive` runs `kilocode run --auto ...` directly with the
   service's environment. A real dispatch runs inside `agent-dispatch`, which sources
   `~/.config/agent2mind/env.sh` first (line 28). kilo's azure provider needs `AZURE_OPENAI_ENDPOINT` etc. from that
   file, so the live test failed ("Azure resource name or endpoint is missing") although
   `bash -c '. env.sh; exec kilocode run --auto "Reply with exactly: OK"'` prints OK. Change the default `runLive`
   to run the template the same way: `execFileSync('bash', ['-c', '[ -f "$1" ] && . "$1"; shift; exec "$@"',
   'a2m-live', P.ENV_FILE, ...argv], { cwd: <fresh mkdtemp>, timeout: 120000, stdio: ['ignore','pipe','pipe'],
   encoding: 'utf8' })` - argv passed as positional parameters, never interpolated into the script string. Keep the
   pass rule (exit 0 AND stdout contains OK); note in a comment that kilo exits 0 on provider errors, which is why
   the OK check matters.
2. **Help on stderr.** `src/scan.mjs` `probeBin` uses `execFileSync` and keeps only stdout on success.
   `kilocode run --help` (kilo 7.8.40) prints its help to **stderr** and exits 0, so `help` is '' and Verify reports
   "subcommand help is missing --auto". Capture both streams (`spawnSync` with the same timeout/args, help =
   stdout + stderr) on success and on failure.

Files:
- src/verify.mjs
- src/scan.mjs
- test/run-template.test.mjs

## Acceptance criteria
- [ ] Test: default runLive builds a `bash -c` call whose script is the fixed string and whose argv follows as
      separate arguments (inject execFileSync or test with a fake bin + a temp env.sh that exports a variable the
      fake bin prints: OK only when env.sh was sourced). A template token like `$(touch x)` is passed literally.
- [ ] Test: probeBin on a fake bin that prints help only to stderr and exits 0 returns that help.
- [ ] `npm test` green; no live model calls in tests.

## How to verify
```bash
node --test test/run-template.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + opencode.
