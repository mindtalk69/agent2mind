# Task: R1 — completion through the runtime adapter + artifact→worktree bridge

Type: core

## Goal
A2 (merged) routed *dispatch* through `getAdapter(lane)` but left completion hard-wired to
`readRunStatus` (git worktree + `.agent-status`). An A2A worker has no worktree: it finishes with
artifacts. Route completion through the adapter, and when a runtime finishes with artifacts instead
of commits, write the allowed artifact files into a fresh worktree on the task's branch and commit
them, so the existing review gate, `readVerdicts`, gate-push and merge flow work unchanged.
agent-dispatch behavior must not change.

Files:
- src/assessment.mjs
- src/artifact-commit.mjs
- test/artifact-commit.test.mjs
- test/assessment-runtime-completion.test.mjs

## Classification and review
- Incorrect-result impact: high — the live completion path for every task, and it writes files from a remote agent.
- Review depth: high-impact; independent reviewer from a different model family than the implementer + security checklist.
- Base: main (contains A2 `src/runtime-adapter.mjs`).

## Spec
Dispatch step (in `src/assessment.mjs`, where `deps.dispatch` result is recorded):
- Record `runtime: (lane.runtime || 'agent-dispatch')` and `ref: result.ref ?? null` in `steps.dispatch`
  next to the existing `branch`. If the result has no `branch` (A2A), store
  `dispatchBranch(task, lane.agent, job.run)` so every downstream key stays branch-based.

Completion polling (the `tick` loop that calls `deps.readRunStatus`):
- Default `deps.readRunStatus` stays for agent-dispatch. New default dep
  `deps.readStatus(job)`: if `steps.dispatch.runtime` is missing or `'agent-dispatch'`, call
  `deps.readRunStatus(projectRoot, branch)` exactly as today (an `overrides.readRunStatus` still wins,
  so existing tests are untouched). Otherwise call
  `getAdapter({ runtime }).status({ task, ref, branch })` and normalize:
  `running|question → not terminal`, `done → 'done'`, `failed → 'failed'`, `cancelled → 'failed'`,
  `unknown → not terminal`.
- Terminal success for a non-agent-dispatch runtime = state `done` with `artifacts` (array). Before
  the existing success branch, call `materializeArtifacts(...)` (below); on success treat it like a
  worker that finished with `commits: <n>`, exit 0. On any materialize error → existing failure path
  with a classified task failure (not infra), detail = the error code.
- `question` state: emit one coordinator notice (existing `inbox`/`emit` helpers) with the question
  text; never forward it to another agent.

`src/artifact-commit.mjs`:
```js
export async function materializeArtifacts({ projectRoot, base, branch, allowedFiles, artifacts, author, exec })
// -> { ok: true, worktree, commits: 1, files: [...] } | { ok: false, error, detail }
```
- `artifacts`: `[{ path, text }]` (text only; anything else → `artifact_not_text`).
- Accept an artifact only if `path` is exactly one of `allowedFiles` (the task's `Files:` list),
  relative, no `..`, no absolute, no NUL. Anything else → `artifact_path_not_allowed` (whole call fails, nothing written).
- Caps: ≤ 32 files, ≤ 1 MiB per file, ≤ 4 MiB total → `artifact_too_large`.
- Create the worktree with `git worktree add -b <branch> <worktreeBase>/<slug> <base>` using the same
  worktree location rule as `worktreeBase` in `src/runs.mjs` (import it). Refuse if the branch exists.
- Write files (mkdir -p parents inside the worktree; refuse if any parent resolves outside it via
  realpath), `git add` exactly those paths, commit with message `agent(<author>): <branch>` and
  `--author "<author> <author@agent2mind.local>"`. Write `.agent-status` with
  `state=done agent=<author> base=<base> finished=<iso> exit=0 commits=1` so dashboards see it.
- Never run hooks from the artifact content; use `-c core.hooksPath=/dev/null` for the commit.

## Acceptance criteria
- [ ] agent-dispatch path unchanged: existing tests pass without edits.
- [ ] Test (fake adapter registered as `fake-a2a`): dispatch records runtime/ref/branch; status `running` → stays dispatched;
      `done` + artifacts → worktree committed, job reaches `verifying`; `failed` → failure path; `question` → one inbox notice.
- [ ] artifact-commit tests: allowed file written and committed; disallowed path, `..`, absolute, oversize, existing branch,
      symlinked parent → refused with the error code and nothing written (use a temp git repo).
- [ ] `npm test` green; no new dependency.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/artifact-commit.mjs
node --test test/artifact-commit.test.mjs test/assessment-runtime-completion.test.mjs
npm test
```

## Recovery
- Budget: project default. High impact: task failures return to the Orchestrator.

## Constraints
- No new dependencies. Do not change `src/runtime-adapter.mjs`, `src/runtimes/*`, `src/review-gate.mjs` or `src/completion.mjs`.
- Match existing style; no unrelated refactors.
