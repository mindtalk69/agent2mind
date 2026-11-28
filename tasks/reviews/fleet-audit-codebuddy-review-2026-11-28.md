# Independent review — dsh fleet audit (base 2e3c66c, head 682cf6b)

- Task: `tasks/agent-dsh-fleet-audit.md` (T10a); AGENTS.md rule 10 (karpathy-guidelines) and `Worker protocol`.
- Reviewer: `codebuddy/hy3`. Read-only: only this report and its `.verdict.json` were written; no implementation file was touched.
- Diff: `git diff 2e3c66c 682cf6b` — 3 files, +771 lines (`src/fleet-audit.mjs` new 375, `test/fleet-audit.test.mjs` new 363, `src/cli.mjs` +33). File list matches the brief's `Files:` allowlist exactly; no config, server, registry, capacity or `fleet.json` write.

## Verdict

**Accept.** No blocking or should-fix findings. The implementation is a faithful, minimal reading of the brief, the four karpathy rules are respected (no speculative options, no adjacent refactor, tests define success and were run), and every executable verify command is green. Two notes below record semantic caveats that do not change accept.

## Checks performed

1. `node --check src/fleet-audit.mjs` → OK; `node --check src/cli.mjs` → OK.
2. `node --test test/fleet-audit.test.mjs` → **18 tests, 18 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**.
   - Lead's `test_skipped` gate escalation **confirmed false positive**: the test titled `malformed session lines are skipped` (test/fleet-audit.test.mjs:157) contains the word "skipped" only in its title; there is no `.skip`/`.todo`/`{ skip: true }` anywhere in the file, and the runner reports `# skipped 0`.
3. `node src/cli.mjs audit agent2mind` → exit 0, real output pasted below. A first run at 12:08:15Z raced a concurrent regeneration of `data/capabilities.json` (its `generatedAt` is 12:08:22Z) and showed `agent evidence unavailable` / live `—` for all lanes; the stable re-run at 12:09:39Z is the output below. The CLI safely degrades to `unavailable` instead of inventing a live model when the snapshot is mid-write — no code change indicated.
4. `node src/cli.mjs audit agent2mind --json` → inspected per-lane `lastRuns`, including run timestamps used in note N1.
5. `npm test` → **1251 tests, 1251 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (~44.5 s).
6. Read the reused building blocks to confirm the contract: `laneFreshness` (src/capacity.mjs:318, reason strings `verifiedAt is missing` / `verification is older than N days` matched at src/fleet-audit.mjs:289-292), `readFleet` and the `lane` command's project resolution (src/cli.mjs:137-141 vs 186-190 — identical name-or-path rule), `createRegistryStore().current()` source statuses, `src/paths.mjs` `dataFile`/`PROJECT_ROOTS`, and the real `data/capabilities.json` shape (`agents[].currentModel`).
7. Session readers: bounded to the last 14 days by default (mtime prefilter plus start-time check) and to `MAX_FILES = 200` after sort (src/fleet-audit.mjs:160-166); line-by-line async reads with `rl.close()`/`stream.destroy()`; JSON.parse failures skipped. Emitted fields are only `agent`, `branch`, `cwd`, `at`, `selectedModel`, `modelsUsed`, `source`; `auditFleet`/`auditMarkdown` expose branch/at/used/pin/live only — no prompt or event text is parsed into output. Confirmed against real session files: `session.start.data.startTime` is an ISO string, so `isoOrNull` works.
8. Codex auxiliary ignore: one exported frozen const `CODEX_AUXILIARY_MODELS` (src/fleet-audit.mjs:9), applied in `readCodex`; an auxiliary-only session is dropped, and the test at test/fleet-audit.test.mjs:105 proves `['gpt-6.1-sol','codex-auto-review','gpt-6.1-sol']` → `{ 'gpt-6.1-sol': 2 }`.
9. Auto-mode copilot: `selectedModel: 'auto'` resolves to `session.auto_mode_resolved.data.chosenModel` when present, and `modelsUsed` comes from `shutdown.accountingSnapshot.modelMetrics.requests.count`; the test at test/fleet-audit.test.mjs:83 produces a `block` `pin-used-drift` naming branch and model.
10. Flag/verdict rules vs brief: `flagsEnforcePin` accepts `--model <pin>`, `--model=<pin>`, `-m <pin>` (src/fleet-audit.mjs:193-196) → warn; otherwise block; `pin-used-drift` always block; `not-routable` for not-ready/disabled/no-live; `stale` for any block or verification finding; else `ok`. All match the brief. `agentsGeneratedAt` is in the summary. Markdown has one row per lane plus per-lane findings.
11. External evidence: `none` for unmatched, `unavailable` for no snapshot/worker/sources, `matched` for matched or `config-unverified` (the registry's own semantics: `src/capability-registry.mjs:64,81`). No score is emitted. Tested for null/unmatched/matched.
12. New-code write/sync-process check: `grep` over `src/fleet-audit.mjs` finds no `write*`/`mkdir`/`spawn*`/`exec*`; the `audit` branch in `src/cli.mjs:184-215` only calls `readFleet`, `createRegistryStore().current()`, `fs.readFileSync`, `dispatchRuns`, and `console.log`. `git status --short` stayed empty after repeated audit runs.

## Findings

### N1 (note) — `pin-used-drift` block can describe a run that predates the current pin

- File: `src/fleet-audit.mjs:278` (finding), `src/fleet-audit.mjs:361` (Markdown row omits the run time).
- Scenario: the real report flags codex `pin-used-drift` (block) from `agent-codex-review-gate-fix2` at `2026-11-28T09:40:43.365Z`, used `gpt-6.1-sol` against pin `gpt-6.2-sol`. T31 fixed the flag/pin at ~10:37Z, i.e. **after** that run. The block therefore reads as current drift ("direct evidence the pin did not run") when the stale run predates the fix. The JSON output carries `lastRuns[].at`, but the Markdown table and the finding detail show only branch and model, so a Markdown reader cannot tell the run is historic.
- Assessment: not a defect against the brief, which explicitly requires "the last run's used model ≠ pin" → `pin-used-drift`, always block, detail naming branch and model. Recorded as a note for the lead: if the audit is to drive re-pinning, consider printing `last.at` in the Markdown/detail or comparing against the pin/flag change time in a future brief revision. No change requested in this review.

### N2 (note) — "CLI writes nothing / no sync child process" holds for the new code, not for the whole CLI process

- File: `src/cli.mjs:41` (pre-existing `const scan = scanAll();`), relevant pre-existing callee `src/scan.mjs:104-117` (`cliModels` → `execFileSync` + cache write).
- Scenario: `node src/cli.mjs audit agent2mind` loads the whole CLI, so the module-level `scanAll()` may run synchronous child processes and write `~/.config/agent2mind/cli-models.json` on a cache miss before the `audit` branch executes. This is inherited by every CLI command, predates this diff, and is outside the brief's `Files:` allowlist. The audit branch itself adds no writes or child processes (check 12), so this is not attributed to dsh's work.

## Unverified

- The brief's acceptance item "a report section with the real output of `node src/cli.mjs audit agent2mind` ... (paste it)" has no committed artifact in the 3-file diff and the `Files:` allowlist names no report file. It likely lived in dsh's handoff message, which is not in this checkout. The real output is pasted in this review instead; the criterion could not be verified against a committed file.
- No live re-dispatch was run after T31 (read-only review). That flags now enforce the pin is inferred from lane flags and `flagsEnforcePin`, not from a new observed run.
- Session-reader edge cases not exercised: numeric-epoch timestamps (`isoOrNull` uses `Date.parse`, which returns NaN for a number; real files use ISO strings), more than 200 candidate session files, multiple `session.shutdown`/`session_meta` events in one file, and non-UTF8/truncated JSONL beyond the covered malformed line.
- External-evidence source freshness thresholds and registry cache staleness were read, not independently validated against Artificial Analysis/modelgrep (no external network per constraints).

## Real output — `node src/cli.mjs audit agent2mind` (2026-11-28T12:09:39.161Z)

```text
# Fleet audit — agent2mind

Generated 2026-11-28T12:09:39.161Z · agent evidence 2026-11-28T12:08:22.865Z

Summary: 10 lanes · 4 ok · 3 stale · 3 not routable

| Lane | Pin | Live | Last run used | External | Verdict |
| --- | --- | --- | --- | --- | --- |
| codex / core implementation | gpt-6.2-sol | gpt-6.1-sol | gpt-6.1-sol (agent-codex-review-gate-fix2) | matched (artificial-analysis, openrouter, modelgrep) | stale |
| muse / UI & frontend | muse-spark-1.3 | muse-spark-1.3 | — | matched (artificial-analysis, openrouter, modelgrep) | ok |
| agy / UI & frontend | gemini-4-hydrogen-high | gemini-3.8-flash-high | — | matched (artificial-analysis, openrouter, modelgrep) | ok |
| dsh / review & second opinion | deepseek-v4-pro | deepseek-v4-pro | — | matched (artificial-analysis, openrouter, modelgrep) | ok |
| kimi / review | kimi-code/k3.1-pro | kimi-code/k3.1-pro | — | none (artificial-analysis, openrouter, modelgrep) | not-routable |
| grok / review | grok-4.7 | grok-4.7 | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| opencode / review | opencode-go/glm-5.3-flash | opencode-go/glm-5.3-flash | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| qwen / core implementation | Qwen3.8-Flash | qwen3.8-flash | — | matched (artificial-analysis, openrouter, modelgrep) | ok |
| codebuddy / review & second opinion | hy3 | hy3 | — | matched (artificial-analysis, openrouter, modelgrep) | stale |
| copilot / core implementation | mai-code-2 | fusion | mai-code-2 (agent-copilot-store-cache-fix) | none (artificial-analysis, openrouter, modelgrep) | stale |

## codex / core implementation — stale
- **pin-live-drift** (warn): pinned gpt-6.2-sol differs from live gpt-6.1-sol; lane flags pass a model flag for gpt-6.2-sol, so the pin is enforced
- **pin-used-drift** (block): last run agent-codex-review-gate-fix2 used gpt-6.1-sol, not the pinned gpt-6.2-sol

## muse / UI & frontend — ok
- no findings

## agy / UI & frontend — ok
- **pin-live-drift** (warn): pinned gemini-4-hydrogen-high differs from live gemini-3.8-flash-high; lane flags pass a model flag for gemini-4-hydrogen-high, so the pin is enforced

## dsh / review & second opinion — ok
- no findings

## kimi / review — not-routable
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for kimi-code/k3.1-pro: catalog has no matching entry
- **not-ready** (block): lane is not ready

## grok / review — not-routable
- **verification-missing** (warn): verifiedAt is missing
- **not-ready** (block): lane is not ready

## opencode / review — not-routable
- **verification-missing** (warn): verifiedAt is missing
- **not-ready** (block): lane is not ready

## qwen / core implementation — ok
- **pin-live-drift** (warn): pinned Qwen3.8-Flash differs from live qwen3.8-flash; lane flags pass a model flag for Qwen3.8-Flash, so the pin is enforced

## codebuddy / review & second opinion — stale
- **verification-missing** (warn): verifiedAt is missing

## copilot / core implementation — stale
- **pin-live-drift** (warn): pinned mai-code-2 differs from live fusion; lane flags pass a model flag for mai-code-2, so the pin is enforced
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for mai-code-2: catalog has no matching entry
```
