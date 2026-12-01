# Task: second independent review of DSH1 (dsh provider binding)

Type: review

## Goal
Review branch `agent/opencode/dsh-provider-binding` (head 92babc3, base 1cf1f9d) against its brief
`tasks/dsh-provider-binding.md` and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject.
The gate's second review was held by JEV, so this review replaces it. Write your own findings; do NOT read any other
review report for this branch first. This is secrets/config code: high impact.

Files:
- tasks/reviews/dsh-provider-binding-second-review-2026-12-01.md
- tasks/reviews/dsh-provider-binding-second-review-2026-12-01.verdict.json

## Scope
- Inspect `git diff 1cf1f9d 92babc3` and the surrounding code in `src/provider-adapters.mjs` (`providerEnv`, `canBind`,
  the adapter render loop) and whatever renders `env.sh` from `providerEnv`. Run the brief's "How to verify" and
  report the counts.
- Lead notes:
  1. Secrets: can the dsh branch of `providerEnv` put a key value (not a `$(cat <keyFile>)` reference) into env.sh,
     plan output, logs or a test snapshot on the Apply path? Compare with how the other env-only adapters
     (codebuddy, qwen) handle `keyValue` vs `keyFile`. Is the key-file path quoted safely?
  2. Binding: is dsh limited to `native` and `deepseek`? The change also edits `test/providers-six.test.mjs`
     (outside the brief's Files list) to allow `dsh/deepseek`; is that edit the minimum needed and does the guard
     still refuse every other new pair?
  3. `managed = false` for dsh: does Apply skip file rendering for dsh and still write the env lines? Does
     `DEEPSEEK_BASE_URL` appear only when the provider sets an endpoint?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"dsh-provider-binding",
  "base":"1cf1f9d","head":"92babc3","findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>",
  "line":<n|null>,"summary":"..."}],"checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding;
  an accept has none. Every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/dsh-provider-binding-second-review-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/dsh-provider-binding-second-review-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/providers/`, `env.sh` or `~/.dsh/`.
  No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
