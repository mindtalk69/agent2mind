# Task: independent review a of DSH1b fix round 3 (env.sh ownership: own only written names)

Type: review

## Goal
Review branch `agent/opencode/dsh-base-url-default-fix3-rb5d9cbbd50f3f870` (head 1ba66a0, base 7118156) against its
brief `tasks/dsh-base-url-default-fix3.md` (earlier rounds: `tasks/dsh-base-url-default-fix2.md`, `-fix2b.md`), plus AGENTS.md
"Current direction" (karpathy-guidelines). Verdict accept or reject. Secrets/config
work: high impact. Write your own findings; do NOT read the other reviewer's report for this revision first.

Files:
- tasks/reviews/dsh-base-url-default-r4-review-a-2026-12-02.md
- tasks/reviews/dsh-base-url-default-r4-review-a-2026-12-02.verdict.json

## Scope
- Inspect `git diff 7118156 1ba66a0` and the surrounding code. Run the brief's "How to verify" and report the counts
  (lead run: 59/59 focused, 1600/1600 `npm test` on the branch, 1623/1623 merged with current main, gate-push accept; the three new apply tests fail on 7118156).
- The previous revision (7118156) was reviewed in `tasks/reviews/dsh-base-url-default-r3-review-{a,b}-2026-12-02.md` on
  branches `agent/kimi/review-dsh-base-url-default-r3-a` (reject) and `agent/muse/review-dsh-base-url-default-r3-b`
  (accept), plus the gate review `agent/codebuddy/review-b029b3da212a11ec-codebuddy` (accept); read them with
  `git show <branch>:<path>` only after writing your own findings. Check every finding there is resolved (kimi B1
  rejected CR/LF value still owned; probe failure after render; muse N1 empty default; codebuddy N1 query test).
- Lead questions:
  1. Invariant: Apply removes a preserved `export` line only when this render writes that variable, or when the line is
     the stale kind-default endpoint (`defaultOnly`). Find any binding/env.sh combination that still drops an operator
     line with no replacement (rejected values, two bindings sharing a name where one is rejected, a fallback provider,
     Tencent/codebuddy with no endpoint, azure-cli, qwen `SUMOPOD_*`).
  2. Per-binding commit: lines, owned names and `defaultOnly` merge only after the binding's render and probe succeed.
     Any path where a binding contributes partially, or where the new `probeEnv` option changes production behavior?
  3. Secrets: the probe URL and key marker never reach env.sh, plan output, logs or tests; the key line keeps the
     `$(cat <keyFile>)` form.
  4. Do the new tests fail on 7118156 for the right reason?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"dsh-base-url-default-r4","base":"7118156","head":"1ba66a0",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/dsh-base-url-default-r4-review-a-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/dsh-base-url-default-r4-review-a-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/` (assessments store, providers, env.sh)
  or `~/.dsh/`. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
