# Task: independent review of T31 — env.sh supplies *_FLAGS as defaults so project lane pins win

Type: review

## Goal
`/usr/local/bin/agent-dispatch` sources `~/.config/agent2mind/env.sh` on every run (line 28), after `bin/agent-project` has put the
project's lane flags (docs/agents/fleet.json) into the environment. Plain `export X="value"` replaced those pins: copilot ran Auto
instead of mai-code-2, codex 6.1 instead of 6.2, agy Flash instead of Hydrogen (evidence: copilot session logs). The fix writes
`export X="${X:-value}"`. Two reviewers (config, fleet-wide behaviour change approved by the operator).

Files:
- tasks/reviews/T31-muse-review-2026-11-28.md
- tasks/reviews/T31-muse-review-2026-11-28.verdict.json

## Classification and review
- Base: c06c4f0 (main). Head: branch `agent/claude/T31-env-flags` at 214e484. Impact: high (which model runs for every project). Read-only.

## Scope
- Inspect `git diff c06c4f0 214e484` (src/strategy.mjs envFileContent, src/scan.mjs readEnvFlags, tests, docs).
- Shell correctness: values containing `}`, `$`, quotes, spaces, an empty value, values starting with `-` (`${X:---flag}`);
  POSIX sh vs bash; `set -u` in agent-dispatch (line 29 `set -euo pipefail` comes after the source).
- Every other consumer of env.sh or *_FLAGS in src/ (plan/drift comparison, lane validation, capacity, dashboard): does anything
  still expect the old form or now report false drift?
- Is there a path where an empty explicit value (`COPILOT_FLAGS=`) should win but now gets the default (`:-` treats empty as unset)?
- Out of scope - do NOT touch: any implementation file.

## Acceptance criteria
- [ ] Verdict + findings (blocking | should-fix | note) with file:line and a reproduced scenario; checks; unverified areas.
- [ ] Verdict file per docs/review-verdict.md, written from your own findings. Run `node --test test/env-default-flags.test.mjs` and `npm test`.

## How to verify
```bash
test -s tasks/reviews/T31-muse-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/T31-muse-review-2026-11-28.verdict.json"))'
```

## Constraints
- Read-only; do not edit ~/.config/agent2mind/env.sh or the dispatcher; no servers on 7317/7417. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

<!-- agent2mind: agent=muse branch=agent/muse/review-T31 base=214e484 -->
