# Task: CP1b — name the real branch for orphaned runs and match dispatchers on it

Type: core

## Goal
CP1 (`agent/codex/capacity-orphaned-runs`, 5d2b459) passed its gate (opencode and muse accept). Opencode's report is
`tasks/reviews/*d95f3c*` on branch `agent/opencode/review-d95f3c3333ed3310-opencode`. Two of its points come
from my brief:

- **S1 (should-fix):** the orphan reason says `agent-dispatch clean <branch-dir>`. `cmd_clean` takes the
  **branch name** (`agent-dispatch clean <branch> [--force]`; it derives the directory itself). Given the directory
  name, it removes no worktree and deletes no branch, so the hint is wrong.
- **N1 (note):** the dispatcher is matched by `slug(branch) === dir`. Branches that differ only in where the `/`
  sits (`agent/codex/x`, `agent-codex/x`) collide.

Both go away if each worktree's real branch is known.

Files:
- src/capacity.mjs
- test/capacity.test.mjs

## Scope
1. **Read the branch without spawning git.** For each `state=running` worktree, read `<worktree>/.git`, which is
   a file of the form `gitdir: <path>`. Then read `<gitdir>/HEAD`, of the form `ref: refs/heads/<branch>`. The
   branch is the part after `refs/heads/`. Treat any read or parse failure (`.git` is a directory, HEAD is detached,
   a file is missing) as "branch unknown".
2. **Match on the branch.** A dispatcher line keeps the worktree alive when its agent equals `agent=` and its
   branch argument equals the real branch. When the branch is unknown, fall back to today's
   `slug(branch) === dir` match.
3. **Reason text.** With a known branch: `orphaned run: dispatcher not running (agent-dispatch clean <branch>)`,
   and one reason per orphan, or one line listing several. With an unknown branch:
   `orphaned run in <dir>: dispatcher not running (branch unknown; see agent-dispatch list)`. Add `branch`
   (string or null) to each `orphanedRuns` entry.
4. Keep everything else from CP1: fail-safe when `ps` is unavailable, one process read per call, no writes.
   N2 (one live run counts twice) stays out of scope.

## Acceptance criteria (each a test)
- [ ] An orphaned worktree with `.git` → gitdir → `HEAD` = `ref: refs/heads/agent/codex/x` gets the reason
      `agent-dispatch clean agent/codex/x` and `branch: 'agent/codex/x'`.
- [ ] Collision: worktree dir `agent-codex-x` on branch `agent-codex/x`, with a live dispatcher for `agent/codex/x`
      → the worktree is orphaned (the dispatcher does not keep it alive).
- [ ] Unknown branch (no `.git` file) → the slug fallback still matches a live dispatcher; when orphaned, the
      reason says "branch unknown" and `branch: null`.
- [ ] Every CP1 test still passes; `npm test` green.

## How to verify
```bash
node --check src/capacity.mjs
node --test test/capacity.test.mjs
npm test
```

## Constraints
- Base: `agent/codex/capacity-orphaned-runs`. No changes outside Files. No new dependencies. Do not spawn `git`.

## Recovery
- Budget: maxAttempts 1.
