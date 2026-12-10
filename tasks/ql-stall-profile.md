# Task: measure what blocks the service event loop (research, report only)

Type: research

## Goal
Both dashboard services are CPU-bound (2026-12-09: 7317 ~160% CPU / 2.3 GB RES, 7417 ~110% /
2.6 GB) and their event loop stalls long enough that `execFile` timeouts fired before stdout was
read (fixed by `src/exec-file.mjs`, but the stall source is unknown). State files under
`~/.config/agent2mind/` (2026-12-10): `assessments.jsonl` 107 MB (68.9 MB right after the
2026-12-09 compaction), `coordination.jsonl` 137 MB, `coordination-inbox.jsonl` 13 MB,
`jev-payloads.jsonl` 4 MB.

Find which code paths cost the CPU, **offline, against a copy of the state** — never against the
running services, and never by starting a server or supervisor (they dispatch workers and run
gates in real repos).

1. Copy the state dir to a scratch dir outside the repo (`cp -r ~/.config/agent2mind
   /tmp/a2m-stall-state`; do not modify the original). Point `AGENT2MIND_STATE` at the copy and set
   `AGENT2MIND_DISPATCH=/bin/false`.
2. Write throwaway scripts (outside the repo, e.g. `/tmp/a2m-stall/`) that import the modules the
   server calls on every poll/refresh and time them on the copy: the assessment store read/merge
   (`src/assessment.mjs`), coordination reads (`src/coordination.mjs`), the live-state snapshot the
   dashboard polls (`/api/live` / exec store builder — find it from `src/server.mjs` routes), and
   `scanAllAsync`. Use `node --cpu-prof` and `perf_hooks.monitorEventLoopDelay`; report wall time,
   CPU time, peak RSS and top 15 self-time functions per path, and how often the server calls each
   path (read the intervals and caches in `src/server.mjs`).
3. Estimate growth: lines/day appended to each jsonl (from timestamps), and what dominates
   `assessments.jsonl` (record types / step names by bytes).
4. Recommend at most 5 concrete fixes, ranked by expected CPU saved, each with the file/function
   to change and a measurable acceptance check. Do not implement them.

Deliverable: `tasks/reports/ql-stall-profile.md` (tables + recommendations; attach no profile
files to the repo; summarize them).

Files:
- tasks/reports/ql-stall-profile.md

## Classification and review
- Capabilities: research. Complexity: moderate. Incorrect-result impact: moderate (drives the next
  perf tasks).
- Review: independent reviewer through Hermes checks method and numbers. Base: main.

## Acceptance criteria
- [ ] Report has per-path wall/CPU/RSS numbers measured on the copy, the call frequency of each
      path with the source line, the jsonl growth and composition, and ranked recommendations.
- [ ] No file outside `Files:` changes; the original state dir and running services untouched.

## How to verify
```bash
test -s tasks/reports/ql-stall-profile.md && grep -c "|" tasks/reports/ql-stall-profile.md
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- Report only. Never start `src/server.mjs`, the supervisor or `agent-dispatch`. No secrets in the
  report (state files may contain tokens: summarize, never paste raw records).
