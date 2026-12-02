# Task: independent review a of DSH1c (Apply reports skipped provider bindings)

Type: review

## Goal
Review branch `agent/opencode/provider-env-skipped-bindings` (head f8d752b, base 69ed6ac) against its brief
`tasks/provider-env-skipped-bindings.md` and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or
reject. Secrets/config: the new `skipped` errors and plan `warnings` are user-visible text derived from provider
errors. Write your own findings; do NOT read any other review report for this revision first.

Files:
- tasks/reviews/provider-env-skipped-bindings-review-a-2026-12-02.md
- tasks/reviews/provider-env-skipped-bindings-review-a-2026-12-02.verdict.json

## Scope
- Inspect `git diff 69ed6ac f8d752b` and the surrounding code (`providerEnvExportInfo`, `envFileContent`, `buildPlan`, and
  every consumer of the plan: CLI `plan`/`apply`, server routes, dashboard). Run the brief's "How to verify" and report
  the counts (lead run: 62/62 focused, 1626/1626 `npm test`, gate-push accept).
- Lead questions:
  1. Secrets: can `skipped[].error` or `warnings` ever carry a key, the key marker, key file contents, a vault path
     that reveals more than the existing plan already shows, or the probe URL? Consider errors thrown by
     `providerById`, `keyRef`, `providerEnv`, `probeEnv`, and errors whose message is not a string.
  2. One render: env.sh and the warnings now come from the same `providerEnvExportInfo` result. Is `envFileContent`
     unchanged for every other caller, and is the outer try/catch fallback in `buildPlan` safe?
  3. Does any plan consumer break or mis-render on the new optional `warnings` key (e.g. code that iterates plan keys or
     compares plans)? Is it shown anywhere, or only present in the JSON?
  4. Do the new tests fail on 69ed6ac for the right reason?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"provider-env-skipped-bindings","base":"69ed6ac","head":"f8d752b",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/provider-env-skipped-bindings-review-a-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/provider-env-skipped-bindings-review-a-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/` (providers, env.sh, vault) or
  `~/.dsh/`. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
