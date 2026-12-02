# Task: pin the dsh lane to deepseek-flash (DeepSeek-V4.1-Flash) in this project (DSH2)

Type: docs

## Goal
Operator decision 2026-12-02: dsh runs DeepSeek-V4.1-Flash (provider model id `deepseek-flash`) because it is faster,
cheaper and of the same quality as `deepseek-v4-pro`. The provider registry already lists the model
(`deepseek-flash`, label `DeepSeek-V4.1-Flash`) and the dsh binding uses it. This project's lane assignment still pins
`deepseek-v4-pro`, so Hermes routes and estimates dsh as the Pro model.

Files:
- docs/agents/fleet.json

## Spec
1. In `docs/agents/fleet.json`, the lane with `"agent": "dsh"`: set `"model": "deepseek-flash"`. Keep `catalogModel`
   (`deepseek/deepseek-v4.1-flash-1017`), flags, capabilities and every other field. Update the first caveat only if it
   contradicts the new pin (it already says dsh sends the `deepseek-flash` alias; leave it if consistent).
2. Write the file with the same 2-space JSON formatting and a trailing newline. Change no other lane.
3. Do not run `--reverify` and do not edit `~/.dsh` or `~/.config/agent2mind/`; the lead re-verifies after merge.

## Acceptance criteria
- [ ] `node -e 'const f=require("./docs/agents/fleet.json");const l=f.lanes.find(l=>l.agent==="dsh");if(l.model!=="deepseek-flash")process.exit(1)'` exits 0.
- [ ] `git diff --stat` shows only `docs/agents/fleet.json`, and the diff changes only the dsh lane's `model` (plus a caveat line if needed).
- [ ] `npm test` green.

## How to verify
```bash
node -e 'const f=require("./docs/agents/fleet.json");const l=f.lanes.find(l=>l.agent==="dsh");if(l.model!=="deepseek-flash")process.exit(1);console.log("ok",l.model)' && npm test
```

## Constraints
- Only the file above. No code change.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
