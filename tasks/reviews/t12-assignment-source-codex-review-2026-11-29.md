# T12 assignment source independent review

**Verdict — reject.** Apply preserves the ten existing lanes in the reported regression. A completed removal can still delete a restored lane, and Projects → Rescan docs can reintroduce the original table drift.

Reviewed `bac6d5a..caf5585` on `agent/claude/t12-assignment-source` against `tasks/T12-assignment-source.task.json`, PRD T12, and AGENTS.md Current direction rule 10. Reviewer `codex/gpt-6.2-sol`.

## Findings

### B1 — blocking — A completed removal deletes a restored lane on the next Apply

`src/strategy.mjs:90` filters completed removals only in the returned strategy. Projects → Remove saves the removal before writing the fleet (`src/server.mjs:773` and `:785`). The successful fleet write leaves the removal in the persisted strategy.

In a temporary fixture, I removed an unlisted `codex` lane and wrote the exact fleet output from the removal plan. A reload with the empty fleet omitted `removed` in memory, and the saved strategy still contained `removed: ["codex"]`. I restored the lane directly in `fleet.json` and reloaded. The old removal became pending again, and the next plan dropped the restored lane. Assign through Projects cleared the removal as intended.

Consume a removal durably once its fleet write succeeds. Keep it pending when the write fails, so a retry can still apply the operator's request.

### B2 — blocking — Rescan docs can restore one-row tables for a ten-lane fleet

`src/scaffold.mjs:311` renders the strategy list even though the same rescan merges and keeps the existing fleet at `:272`. The Projects → Rescan docs action uses this path and writes its generated documents (`src/server.mjs:1062` and `:1065`).

I seeded a temporary project with the ten-lane fleet and both ten-row tables from the T12 Apply plan. With the checked-in strategy listing only `opencode`, the subsequent docs-only rescan kept ten fleet lanes and proposed replacing both tables with a single `opencode` row. The CLI `policy` writer also builds project tables from the strategy at `src/cli.mjs:850`. Use the final fleet for the project lane tables in these paths.

### S1 — should-fix — Keeping an unlisted legacy lane erases its usage history

`src/strategy.mjs:424` runs the legacy-field cleanup on every retained lane. For an unlisted lane with `dispatches: true` and no `usedHere`, the merge drops `dispatches` and emits no `usedHere`. I reproduced this with a retained `codex` lane. The capability reader accepts either field today (`src/capabilities.mjs:62`), so the next read loses the fact that the project used the lane. Preserve the legacy field on retained lanes or carry its value into `usedHere`.

### N1 — note — Listed lanes still receive strategy settings

`src/strategy.mjs:389` overlays generated settings on listed lanes. In the checked-in fixture, `opencode` changes from lane `review` to `API & integration` and gains provider `opencode-go`. The resulting `opencode` row is identical to the row produced by `bac6d5a` with the same inputs. The T12 brief promises preservation for unlisted lanes, so changing precedence for listed lanes would expand this patch's scope.

## Checks performed

- Inspected the seven changed files and the Apply, Projects, rescan, policy, and capability-reader callers. All changed paths were within the implementation brief's allowlist. `git diff --check bac6d5a caf5585` and `node --check` on all three changed runtime files passed. The package has no lint script.
- Ran the brief's focused test command at `caf5585`. **27 passed, 0 failed.** Ran `npm test`. **1,345 passed, 0 failed or skipped.** The first full run hit an isolated state path outside the test home and the previously documented scan timing flake. The passing rerun put state under the temporary agent home and limited CPU affinity to four cores.
- Ran `node src/cli.mjs plan`. Exit 0, with three proposed non-project changes and one privileged item. The archive emitted Git metadata diagnostics, and the checked-in `agent2mind.apply` is false. A separate in-memory plan set it to true and used the committed fleet readiness values. It kept ten fleet lanes, produced ten matching rows in each project document, and recomputed `maxConcurrent` from 3 to 7.
- Compared all nine unlisted lane objects with the committed fleet. They matched with the committed readiness inputs. A fixture confirmed that `ready` and `dispatchable` refresh from the scan. Model pins, flags, role data, and verification fields remain fleet-owned for retained lanes. Legacy usage history is the exception in S1.
- Traced Projects Remove through the request, strategy save, fleet plan, and reload. Exercised the corresponding functions with fixture files. Confirmed that removal drops the target and that Assign clears the removal. B1 covers the subsequent restore.
- Ran the real `renderProjects` function with a stub DOM. A partial strategy showed the saved fleet without a pending badge. Additions and outstanding removals showed a pending badge, and a consumed removal cleared it. An empty saved fleet still falls back to separately labelled dispatch history.
- Compared the global `laneBlock(s)` output byte for byte with the base using automatic and numeric limits. Compared the empty-project fallback as well. Both checks matched.
- Ran the passing suite and CLI plan in a commit archive under `/tmp`, with filesystem writes confined to the temporary directory and a loopback network guard that blocked binds on 7317 and 7417. The archive and worktree fleet files match the pinned Git blob. Review worktree writes were limited to the two report files.

## Areas unverified

- Live dashboard rendering and clicks. I traced the handlers and checked rendering with a stub DOM.
- Production Apply, provider calls, and dispatch through installed or project-private dispatchers. The checks used planned output and isolated fixtures.
