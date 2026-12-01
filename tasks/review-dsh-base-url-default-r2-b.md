# Task: independent review b of DSH1b fix round (dsh default base URL, env.sh ownership)

Type: review

## Goal
Review branch `agent/opencode/dsh-base-url-default-fix-rc4e2ae1c31dbd3b3` (head 054ab1a, base 509c52d) against its brief(s) `tasks/dsh-base-url-default.md` and `tasks/dsh-base-url-default-fix.md` and AGENTS.md "Current direction"
(karpathy-guidelines). Verdict accept or reject. The review gate's own reviews were stranded (RG2 gap), so this
standalone review replaces one of them. Write your own findings; do NOT read any other review report for this revision
first. High impact.

Files:
- tasks/reviews/dsh-base-url-default-r2-review-b-2026-12-01.md
- tasks/reviews/dsh-base-url-default-r2-review-b-2026-12-01.verdict.json

## Scope
- Inspect `git diff 509c52d 054ab1a` and the surrounding code. Run the brief's "How to verify" and report the counts.
- Lead notes:
  1. This is a fix round. The previous revision (72e03e1) was reviewed in
     `tasks/reviews/dsh-base-url-default-review-{a,b}-2026-12-01.md`; you may read the review you wrote. Check that every
     blocking and should-fix finding there is resolved, and look for regressions.
  2. Ownership: `providerEnvOwnedNames` probes each binding with a placeholder endpoint. For an override-only kind
     (dsh, codebuddy/tencent) this makes the endpoint variable owned even when no endpoint is set. Can that drop an
     operator-added line that Apply never regenerates in a harmful way? Any binding where a secret line disappears?
  3. Secrets: the probe and key marker never reach env.sh, plan output, logs or tests; the key line keeps the
     `$(cat <keyFile>)` form.
  4. `sameEndpoint`: URL normalization for host case, default port and trailing slash; anything that now wrongly
     suppresses a real custom endpoint (e.g. a path like `/v1` on the default host)?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"dsh-base-url-default-r2","base":"509c52d","head":"054ab1a",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/dsh-base-url-default-r2-review-b-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/dsh-base-url-default-r2-review-b-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/` (assessments store, providers, env.sh)
  or `~/.dsh/`. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
