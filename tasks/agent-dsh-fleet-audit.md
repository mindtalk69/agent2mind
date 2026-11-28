# Task: fleet audit report — pin vs live vs model actually used, external evidence (PRD T10a)

Type: core

## Goal
R9: a lane is routable only when its evidence is current. Today the 2026-11-27 fleet audit was done by hand, and on 2026-11-28
we learned that the pin can differ from what a dispatch actually ran (all 5 copilot tasks ran Copilot Auto = GPT-6-Luna /
GPT-6.1-Terra while the lane pinned mai-code-2; codex ran 6.1 while pinned 6.2; T31). Build a read-only audit that produces, per
lane of one project, the facts the orchestrator needs to decide re-pinning, and print it as Markdown or JSON.

Files:
- src/fleet-audit.mjs
- src/cli.mjs
- test/fleet-audit.test.mjs

## Building blocks (exist, reuse; do not change them)
- `readFleet(projectRoot)` (src/lane.mjs:89) - the project's lanes (pin `model`, `capabilities`, `ready`, `enabled`, `verifiedAt`,
  `staleReason`).
- `laneFreshness(lane, { liveModel, freshnessDays, now })` (src/capacity.mjs:318) - pin vs live + verification age. Reuse it.
- Live model per agent: `data/capabilities.json` → `agents[].currentModel` (written by the scan; read the file, do not rescan).
- External evidence: `createRegistryStore().current()` (src/capability-registry.mjs:248) → `snapshot.workers[]` (key
  `<project>/<agent>`, `modelKey`, `description.evidenceFreshness`, `description.limitations`) and `snapshot.models[modelKey]`
  (`sources[]` with `source`, `status` matched/unmatched/..., and `fields` with `fetchedAt`/`freshness`). Report "no external
  evidence" for unmatched, never a score.

## Scope
- In scope:
  1. `src/fleet-audit.mjs`
     - `dispatchRuns({ agent, home, worktreeRoot, since })` → `[{ agent, branch, cwd, at, selectedModel, modelsUsed: { <model>:
       requests|turns }, source }]` for runs whose session cwd is under `worktreeRoot` (default
       `<projects>/.worktrees/<project>`); branch = the worktree dir name. Two readers, read-only, async fs, newest first, bounded
       (default last 14 days, at most 200 files):
       - copilot: `~/.copilot/session-state/*/events.jsonl` - `session.start.data.{selectedModel, context.cwd, startTime}`, a
         `session.auto_mode_resolved` event if present (the model Auto resolved to), and
         `session.shutdown.data.accountingSnapshot.modelMetrics` keys with `requests.count` (the models that actually answered).
       - codex: `~/.codex/sessions/YYYY/MM/DD/*.jsonl` - `session_meta.payload.cwd` and `turn_context.payload.model` counts.
         Count only the session's main model: ignore auxiliary models such as `codex-auto-review` (put the ignore list in one
         exported const).
       Other agents: return `[]` (unknown, not "matches").
     - `auditFleet({ fleet, agents, snapshot, runs, project, now, freshnessDays })` (pure) → `{ project, generatedAt, lanes: [{
       agent, lane, pin, live, lastRuns: [up to 3 { branch, at, used }], external: { status: matched|none|unavailable, sources:
       [{ source, status, fetchedAt }] }, capabilities, ready, enabled, findings: [{ code, severity: block|warn|info, detail }],
       verdict: ok|stale|not-routable }], summary }`. Finding codes (one each, stable strings):
       `pin-live-drift` (pin ≠ live), `pin-used-drift` (the last run's used model ≠ pin; detail names the run branch and model),
       `live-unknown`, `verification-old` / `verification-missing` (from `laneFreshness`), `no-external-evidence`,
       `no-capabilities` (no `capabilities` and not `generalist: true`), `not-ready`, `disabled`.
       "Live" is the agent's own configured default (what runs without a flag; on 2026-11-28 the scan says codex=gpt-6.1-sol,
       copilot=fusion), and dispatch passes the lane flags. So `pin-live-drift` is `warn` when the lane's `flags` contain
       `--model <pin>` (or `-m <pin>`) - the flag enforces the pin - and `block` otherwise (e.g. dsh, which has no model flag).
       `pin-used-drift` is always `block`: it is direct evidence the pin did not run.
       Verdict: `not-routable` when not ready/disabled or the agent has no live model; `stale` when any `block` finding or a
       verification finding; else `ok`. Also report `agentsGeneratedAt` (capabilities.json `generatedAt`) in the summary.
     - `auditMarkdown(report)` - one table (Lane | Pin | Live | Last run used | External | Verdict) plus a findings list per lane.
  2. `src/cli.mjs`: `node src/cli.mjs audit <project> [--json] [--since <days>]`, resolving the project root the same way the
     `lane` command does; prints Markdown by default. Read-only: writes nothing.
- Out of scope - do NOT touch: `fleet.json` or any config write (re-pinning and stale marking stay with the orchestrator; routing
  already applies `laneFreshness`), provider credit/balance checks (T10b, orchestrator: needs keys), scheduling (T10c),
  `src/health.mjs`, `src/capability-registry.mjs`, `src/capacity.mjs`, server, UI, mcp/.

## Acceptance criteria
- [ ] Tests with fixture session files in a temp dir (copy the real shapes above; no real home): copilot run with selectedModel
      `mai-code-2` and modelMetrics `{ "mai-code-2": ... }` → used = mai-code-2; copilot Auto run (`selectedModel: "auto"` or
      absent, modelMetrics `{ "gpt-6.1-terra": ... }`) → `pin-used-drift` against pin mai-code-2; codex run with turn_context
      models `gpt-6.1-sol` + `codex-auto-review` → used = gpt-6.1-sol only; session outside `worktreeRoot` ignored; malformed
      line skipped; pin ≠ live with `--model <pin>` in flags → `pin-live-drift` warn, verdict ok (if nothing else); pin ≠ live
      without a model flag → block, verdict stale; no snapshot / unmatched → `no-external-evidence`
      (never a number); not ready → `not-routable`; Markdown contains one row per lane.
- [ ] A report section with the real output of `node src/cli.mjs audit agent2mind` on this machine (paste it).
- [ ] No synchronous child process; nothing written outside the test temp dir.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/fleet-audit.mjs && node --check src/cli.mjs
node --test test/fleet-audit.test.mjs
node src/cli.mjs audit agent2mind
npm test
```

## Constraints
No new dependencies. Never print secrets (session files can contain prompts: output only model names, counts, branch, time).
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: codebuddy (roles.json reviewer, mandatory) + muse.

<!-- agent2mind: agent=dsh branch=agent/dsh/fleet-audit base=dc51760 -->
