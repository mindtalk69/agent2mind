# Task: T25a fix - export run_template to the child shell; test the real child-shell path; no globbing

Type: core

## Goal
dsh rejected your T25a branch (`tasks/reviews/t25a-generic-dispatch-dsh-review-2026-11-29.md`, on main):
- **B1 (blocking):** the dispatcher runs `run_agent` in a child `bash -c` and only exports
  `export -f run_agent need die` (real file line 170). `run_template` is not exported, so in production the
  generic fallback calls an undefined function. `patchGenericDispatcher` must also change that line to
  `export -f run_agent need die run_template` (anchor on the exact line; throw if missing; idempotent).
- **S1:** the behavior test defines `run_template` and calls `run_agent` in the same shell, so it hides B1. Add a
  test that reproduces the production path from the patched copy: export the functions with `export -f` and call
  `run_agent` inside a child `bash -c` (copy the exact way `cmd_run` invokes it in the real file), with
  `A2M_RUN_FOOAGENT="echo run"` → `run --model m hi`.
- **N1:** disable pathname expansion while expanding the template and flags: in the generic `*)` branch use
  `local -; set -f` before `$tpl ${!fv:-} ...` (bash 5.2 here; `local -` restores options on return). Test:
  `A2M_RUN_FOOAGENT='echo *'` in a dir with files prints a literal `*`.

Files:
- src/dispatch-patch.mjs
- test/dispatch-patch.test.mjs

## Acceptance criteria
- [ ] The patched copy of the real /usr/local/bin/agent-dispatch passes `bash -n` and its diff vs the original is
      only: the helper, the run_agent fallback, the cmd_run whitelist fallback, and the export -f line.
- [ ] New child-shell test fails on the previous patch and passes now (say so in the report).
- [ ] `npm test` green.

## How to verify
```bash
node --test test/dispatch-patch.test.mjs
npm test
```

## Constraints
Never write /usr/local/bin/agent-dispatch. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Reviewers: dsh + kimi.
