# Task: independent review a of DSH1b (dsh default base URL)

Type: review

## Goal
Review branch `agent/opencode/dsh-base-url-default` (head 72e03e1, base 509c52d) against its brief
`tasks/dsh-base-url-default.md` and AGENTS.md "Current direction" (karpathy-guidelines). Verdict accept or reject.
The gate's reviews were held (RG2 gap), so this standalone review replaces one of them. Write your own findings; do NOT
read any other review report for this branch first. This is secrets/config code: high impact.

Files:
- tasks/reviews/dsh-base-url-default-review-a-2026-12-01.md
- tasks/reviews/dsh-base-url-default-review-a-2026-12-01.verdict.json

## Scope
- Inspect `git diff 509c52d 72e03e1` and the surrounding code: `providerEnv` (dsh branch) in
  `src/provider-adapters.mjs`, `envFileContent` in `src/strategy.mjs`, `providerEnvExports` in
  `src/provider-registry.mjs`, `canonicalEndpoint`/`kindMeta` in `src/provider-kinds.mjs`. Run the brief's
  "How to verify" and report the counts.
- Lead notes:
  1. Ownership: `envFileContent` now marks every bound provider's `envKey`/`endpointKey` as managed, so a preserved
     line with that name is dropped. Is there a binding where `providerEnv` does NOT regenerate that name (for
     example `auth.mode: 'azure-cli'` with no key file, an adapter that writes a config file instead of env, a
     disabled agent, a fallback provider) so that an operator-added export would silently disappear? Give a concrete
     binding if so. The brief limited this to "variables the bound adapter owns".
  2. Default detection: `canonicalEndpoint` vs the raw `endpointDefault` with trailing slashes stripped. Do
     `https://api.deepseek.com`, `https://api.deepseek.com/` and a custom proxy behave as the brief says? Any case
     (e.g. `/v1` suffix, upper-case host) where the comparison is wrong in a harmful direction?
  3. Secrets: no key value in env.sh text, plan output or test snapshots; the key line is still the
     `$(cat <keyFile>)` form.
  4. The `try { ... } catch {}` around the new loop: can it hide a failure that leaves env.sh wrong?
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"dsh-base-url-default",
  "base":"509c52d","head":"72e03e1","findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>",
  "line":<n|null>,"summary":"..."}],"checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding;
  an accept has none. Every finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: any implementation or test file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete scenario, the checks performed, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/dsh-base-url-default-review-a-2026-12-01.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/dsh-base-url-default-review-a-2026-12-01.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. Do not read `~/.config/agent2mind/providers/`, `env.sh` or `~/.dsh/`.
  No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
