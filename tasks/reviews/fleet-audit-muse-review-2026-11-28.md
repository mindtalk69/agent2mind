# Review: fleet-audit (agent/dsh/fleet-audit @ 682cf6b vs base 2e3c66c)

**Verdict: ACCEPT** — no blocking findings. Brief-exact behavior, all checks green.
**Reviewer:** muse/spark · **Task:** fleet-audit · **Base:** 2e3c66c · **Head:** 682cf6b
**Brief:** `tasks/agent-dsh-fleet-audit.md` (committed on main)

## Scope kept

`git diff 2e3c66c 682cf6b --stat` touches exactly the three brief-listed files:
`src/fleet-audit.mjs` (new, 375 lines), `src/cli.mjs` (+33, one `audit` block plus
two import lines), `test/fleet-audit.test.mjs` (new, 363 lines). No implementation
file outside the brief's Files list is touched. Surgical per karpathy rule 3; the
extra `cutoffMs` input shapes (N2) are the only speculative surface.

## What passes (verified by running, not by reading)

- `node --check src/fleet-audit.mjs && node --check src/cli.mjs` — clean.
- `node --test test/fleet-audit.test.mjs` — **18/18 pass**, 0 skipped.
- `npm test` — **1251/1251 pass**, 0 fail, 0 skipped, 0 todo.
- `node src/cli.mjs audit agent2mind` and `--json` — exit 0, real output pasted below.
- Every brief acceptance bullet maps to a committed test: copilot selected+metrics
  → used; Auto run → `pin-used-drift` block naming branch+model; codex main vs
  `codex-auto-review` separation plus aux-only exclusion; outside-root ignored;
  malformed line skipped; 14-day default newest-first + `since: 60` widening;
  pin≠live warn-with-flag vs block-without; null/unmatched snapshot →
  `no-external-evidence` with no score; not-ready/disabled → `not-routable`;
  missing/old verification from `laneFreshness`; one Markdown row per lane.

## Lead notes checked (all confirmed)

- **Gate `test_skipped` escalation is a false positive.** The only "skipped" string
  in the diff is the test *title* `test/fleet-audit.test.mjs:166`
  ('malformed session lines are skipped'). `grep` for `.skip`/`.todo`/`.only`
  across both new files is empty, and both runners report `# skipped 0`.
- **Session readers bounded, never print prompt text.** `dispatchRuns` streams via
  `readline`, filters by mtime cutoff, and reads content of at most 200 files
  (`MAX_FILES`); only `selectedModel`/`cwd`/`startTime`/`chosenModel`/per-model
  request counts are retained. `auditMarkdown`/JSON emit only lane, pin, live,
  used model + branch, external status/sources, verdict, and finding details —
  no prompt, no `selectionReason`, no token counts. Verified against real
  `~/.copilot/session-state` files (which do contain prompts and scores).
- **Codex auxiliary-model ignore works on real data.** The 09:40Z codex dispatch
  exists as two thread files: `...-46da...jsonl` (7× `gpt-6.1-sol` in
  `turn_context`) and `...-4739...jsonl` (18× `codex-auto-review` only). The
  reader counts the first toward `gpt-6.1-sol` and drops the second as
  "auxiliary-only, not a lane dispatch" — exactly the designed behavior, and the
  ignore list lives in one exported const (`CODEX_AUXILIARY_MODELS`).
- **Auto-mode copilot run handled.** Real shape confirmed live:
  `selectedModel: "auto"` + `session.auto_mode_resolved` with `data.chosenModel`
  (e.g. `gpt-6-luna`), plus per-model `modelMetrics[].requests.count`. The
  reader prefers `chosenModel` and derives `used` from the metrics, so an Auto
  run that answered in another model still yields `pin-used-drift`.
- **Stale-run caveat is real but safe-direction (N1).** The newest codex run
  (09:40:43Z, `gpt-6.1-sol`) predates the current pin (`gpt-6.2-sol`, flag-fixed
  per T31 at ~10:37Z), yet `pin-used-drift` fires `block`/`stale` on it. That is
  exactly what the brief specifies ("the last run's used model ≠ pin"), and the
  verdict errs toward re-verification rather than false confidence — note-level.
- **Flag/verdict rules match the brief.** `pin-live-drift` is `warn` iff flags
  match `--model <pin>`/`-m <pin>` (regex handles `=`/quotes), else `block`;
  `pin-used-drift` always `block`; `not-routable` iff not ready/disabled/no
  live; `stale` iff any `block` or any verification finding; else `ok`.
  `config-unverified` counting as `matched` follows the codebase's own convention
  (`src/capability-registry.mjs:64,81`, `src/model-evidence.mjs`).
- **CLI writes nothing.** The `audit` block only reads (`readFleet`,
  `registry.current()` which is read-only per `src/capability-registry.mjs:259`,
  one `readFileSync` of `capabilities.json`) and prints. `git status` is clean
  after running both output modes. No `child_process` in the new module; the
  `spawnSync`/`writeFileSync` hits in `src/cli.mjs` belong to other commands.
- **Real output in report** — pasted below.

## Findings

### N1 (note) — `pin-used-drift` detail omits the run timestamp
**File:** `src/fleet-audit.mjs:254-259`

`detail` names branch + model, but the run's `at` (present in
`lastRuns[0].at`) appears neither in the detail nor in the Markdown
table/findings. Against a fast-moving pin (codex 09:40Z run vs current
`gpt-6.2-sol` pin), the orchestrator must drop to `--json` to see the run
predates the pin. Suggest appending the timestamp to the detail string.

Concrete scenario: real `audit agent2mind` output below flags
`agent-codex-review-gate-fix2 used gpt-6.1-sol, not the pinned gpt-6.2-sol`
(block/stale) on a 09:40:43Z run while the lane flags now enforce the pin —
true per the brief's definition, but unreadable as current-drift vs history
without the time.

### N2 (note) — `cutoffMs` accepts shapes nothing calls with, untested
**File:** `src/fleet-audit.mjs:19-33`

Epoch-ms/epoch-seconds/date-string/`Date` branches go beyond the brief
(`--since <days>`) and the committed tests (default + numeric days). Harmless
defensive parsing, but per karpathy rule 2 it is unrequested flexibility; if
kept, one test per branch would pin it.

### N3 (note) — `verifiedAt` invalid/future collapses into `verification-missing`
**File:** `src/fleet-audit.mjs:272-274`

`laneFreshness` distinguishes 'verifiedAt is missing' from 'verifiedAt is
invalid or in the future' (`src/capacity.mjs:325-328`); the audit maps both to
`verification-missing` via `startsWith('verifiedAt is invalid')`, and matches
the other reason by substring. Same severity (`warn`) and same verdict
(`stale`) either way, so behavior is correct — but the mapping is coupled to
another module's wording and mislabels the invalid case. Consider importing
constants or matching the exact strings.

## Karpathy-guidelines (AGENTS.md rule 10) read

1. Think before coding — unknown agents → `[]` (unknown is not evidence),
   aux-only codex sessions excluded rather than misattributed, Auto resolved
   via `chosenModel` with metrics fallback. 2. Simplicity — proportionate to
   nine finding codes plus two readers, except N2's extra input shapes.
3. Surgical — three brief-listed files only, existing `lane` resolution and
   `laneFreshness` reused untouched. 4. Goals — one test per acceptance bullet,
   plus the real-output run. Nothing here warrants rejection.

## Real output (`node src/cli.mjs audit agent2mind`, this machine)

Live models resolve to unknown here (`data/capabilities.json` absent in this
worktree; the committed scan snapshot lives at
`/home/orca/projects/agent2mind/data/capabilities.json` with
`generatedAt 2026-11-28T12:08:51Z`, codex=`gpt-6.1-sol`, copilot=`fusion`),
hence `live-unknown` across lanes. With live data, codex would additionally
show `pin-live-drift` warn (flags enforce the pin) and keep `stale` via N1's
`pin-used-drift` block.

```text
# Fleet audit — agent2mind

Generated 2026-11-28T12:08:37.029Z · agent evidence unavailable

Summary: 10 lanes · 0 ok · 0 stale · 10 not routable

| Lane | Pin | Live | Last run used | External | Verdict |
| --- | --- | --- | --- | --- | --- |
| codex / core implementation | gpt-6.2-sol | — | gpt-6.1-sol (agent-codex-review-gate-fix2) | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| muse / UI & frontend | muse-spark-1.3 | — | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| agy / UI & frontend | gemini-4-hydrogen-high | — | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| dsh / review & second opinion | deepseek-v4-pro | — | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| kimi / review | kimi-code/k3.1-pro | — | — | none (artificial-analysis, openrouter, modelgrep) | not-routable |
| grok / review | grok-4.7 | — | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| opencode / review | opencode-go/glm-5.3-flash | — | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| qwen / core implementation | Qwen3.8-Flash | — | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| codebuddy / review & second opinion | hy3 | — | — | matched (artificial-analysis, openrouter, modelgrep) | not-routable |
| copilot / core implementation | mai-code-2 | — | mai-code-2 (agent-copilot-store-cache-fix) | none (artificial-analysis, openrouter, modelgrep) | not-routable |

## codex / core implementation — not-routable
- **pin-used-drift** (block): last run agent-codex-review-gate-fix2 used gpt-6.1-sol, not the pinned gpt-6.2-sol
- **live-unknown** (block): no live model is known for agent codex

## muse / UI & frontend — not-routable
- **live-unknown** (block): no live model is known for agent muse

## agy / UI & frontend — not-routable
- **live-unknown** (block): no live model is known for agent agy

## dsh / review & second opinion — not-routable
- **live-unknown** (block): no live model is known for agent dsh

## kimi / review — not-routable
- **live-unknown** (block): no live model is known for agent kimi
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for kimi-code/k3.1-pro: catalog has no matching entry
- **not-ready** (block): lane is not ready

## grok / review — not-routable
- **live-unknown** (block): no live model is known for agent grok
- **verification-missing** (warn): verifiedAt is missing
- **not-ready** (block): lane is not ready

## opencode / review — not-routable
- **live-unknown** (block): no live model is known for agent opencode
- **verification-missing** (warn): verifiedAt is missing
- **not-ready** (block): lane is not ready

## qwen / core implementation — not-routable
- **live-unknown** (block): no live model is known for agent qwen

## codebuddy / review & second opinion — not-routable
- **live-unknown** (block): no live model is known for agent codebuddy
- **verification-missing** (warn): verifiedAt is missing

## copilot / core implementation — not-routable
- **live-unknown** (block): no live model is known for agent copilot
- **verification-missing** (warn): verifiedAt is missing
- **no-external-evidence** (info): no external evidence matched for mai-code-2: catalog has no matching entry
```

## Checks performed

- `node --check src/fleet-audit.mjs` + `node --check src/cli.mjs` (pass)
- `node --test test/fleet-audit.test.mjs` (18 pass / 0 fail / 0 skipped)
- `npm test` (1251 pass / 0 fail / 0 skipped)
- `node src/cli.mjs audit agent2mind` and `--json` (exit 0; outputs above)
- `grep` for `.skip`/`.todo`/`.only`, `execSync`/`spawnSync`, write APIs in the
  new module (all clear for the audit path)
- Real session-file cross-checks: codex dual-thread 09:40Z pair (aux exclusion),
  copilot `session.start`/`auto_mode_resolved`/`shutdown.modelMetrics` shapes,
  fleet pins/flags via `docs/agents/fleet.json`
- `git diff --stat` scope check (3 files, all in brief's Files list);
  `git status` clean after CLI runs (no writes)

## Not verified

- `--since` with a live scan present (no `capabilities.json` in this worktree,
  so `live` stayed unknown; flag-rule paths are covered by unit tests instead).
- `codex-auto-review`-style future auxiliary names beyond the one exported entry
  (by design a one-line list change).
- Ports 7317/7417 untouched; no network used.
