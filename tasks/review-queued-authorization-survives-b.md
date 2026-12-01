# Task: independent review b of HQ1 (queued authorization survives; project capacity ignores per-task exclusions)

Type: review

## Goal
Review branch `agent/grok/queued-authorization-survives` (head 14522a2, base 2267a3b) against its brief
`tasks/queued-authorization-survives.md` and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or
reject. The review gate's own reviews were held by JEV (RG2 gap), so this standalone review replaces one of them. Write
your own findings; do NOT read any other review report for this revision first. High impact: the change decides when
an Orchestrator authorization is reused without a fresh JEV check, and how many jobs a project runs at once.

Files:
- tasks/reviews/queued-authorization-survives-review-b-2026-12-02.md
- tasks/reviews/queued-authorization-survives-review-b-2026-12-02.verdict.json

## Scope
- Inspect `git diff 2267a3b 14522a2` and the surrounding code in `src/assessment.mjs`. Run the brief's "How to verify"
  and report the counts (lead run: 56/56 focused, 1608/1608 `npm test`, gate-push accept).
- Lead questions:
  1. Carry scope: can a carried override ever apply when the proposal changed (different agent **or** model), when the
     reason is `fleet assignment changed` or an Orchestrator `reassess`/`retry`/`reassign`, or to a `via: 'policy'`
     job? `store.submit` builds a fresh job with `steps: {}`; confirm `pendingOverride` cannot leak into a later
     run that should ask JEV.
  2. Chained carries: an authorized job that is reassessed for availability several times in a row. Does each run keep
     `via: 'orchestrator-override'`, the original `overriddenBy`/`note`, and a correct `carriedFromRun`? Is
     `namedAgent`/`namedModel` correct for jobs authorized before this change (fallback to `steps.local.proposed`)?
  3. The queue path stages the carried `jev` step before returning `qualified`: is that needed, and is its `key`
     consistent with the key the dispatch path later compares (`job.steps.jev.key === key`)?
  4. Project capacity: `projectReadyLanes` now excludes lanes for `capacity exhausted`, `no model configured` and
     model availability as project facts, while recovery exclusion, routing policy and missing permissions are
     per-task. Is that split right? Can `maxConcurrent` now exceed what the project can really run (e.g. counting a
     lane no task type can use)?
  5. Do the four new tests in `test/assessment-supervisor.test.mjs` fail on 2267a3b for the right reason?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"queued-authorization-survives","base":"2267a3b","head":"14522a2",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/queued-authorization-survives-review-b-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/queued-authorization-survives-review-b-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/` (assessments store, providers, env.sh)
  or `~/.dsh/`. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
