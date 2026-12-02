# Task: independent review b of DSH1b fix round 2 (env.sh ownership, default endpoint)

Type: review

## Goal
Review branch `agent/opencode/dsh-base-url-default-fix2b-r4ab2f4d9aee16e06` (head 7118156, base 054ab1a) against its
briefs `tasks/dsh-base-url-default-fix2.md` (spec) and `tasks/dsh-base-url-default-fix2b.md` (continuation of a run killed
by a service restart), plus AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject. Secrets/config
work: high impact. Write your own findings; do NOT read the other reviewer's report for this revision first.

Files:
- tasks/reviews/dsh-base-url-default-r3-review-b-2026-12-02.md
- tasks/reviews/dsh-base-url-default-r3-review-b-2026-12-02.verdict.json

## Scope
- Inspect `git diff 054ab1a 7118156` and the surrounding code. Run the brief's "How to verify" and report the counts
  (lead run: 21/21 focused, 1597/1597 `npm test` on the branch, 1620/1620 merged with current main, gate-push accept).
- The previous revision's reviews are `tasks/reviews/dsh-base-url-default-r2-review-{a,b}-2026-12-01.md` on branches
  `agent/kimi/review-dsh-base-url-default-r2-a` and `agent/muse/review-dsh-base-url-default-r2-b`
  (`git show <branch>:<path>`). You may read the one on `agent/muse/review-dsh-base-url-default-r2-b` (your lane's). Check every blocking and should-fix
  finding there is resolved (kimi B1 placeholder ownership, B2 blanket catch, B3 / muse B1 query in `sameEndpoint`).
- Lead questions:
  1. Invariant: Apply removes a preserved `export` line only when this render writes that variable, or when the line is
     the stale kind-default endpoint (`defaultOnly`). Find any binding/env.sh combination that still drops an operator
     line with no replacement (Tencent/codebuddy with no endpoint, azure-cli, qwen `SUMOPOD_*`, two bindings sharing a
     name, a fallback provider).
  2. Failure isolation: `providerEnvExportInfo` wraps each binding; `envFileContent` still has an outer `try {} catch {}`.
     If either path throws, can a valid key line be lost, or can a partially rendered binding own names it did not write?
  3. `defaultOnly` comparison: quoting (`stripSurroundingQuotes`), case, default port, trailing slash and query; can an
     operator's real custom endpoint be classed as the default and dropped?
  4. Secrets: the probe URL and key marker never reach env.sh, plan output, logs or tests; the key line keeps the
     `$(cat <keyFile>)` form.
  5. Do the new tests fail on 054ab1a for the right reason?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"dsh-base-url-default-r3","base":"054ab1a","head":"7118156",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/dsh-base-url-default-r3-review-b-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/dsh-base-url-default-r3-review-b-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/` (assessments store, providers, env.sh)
  or `~/.dsh/`. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
