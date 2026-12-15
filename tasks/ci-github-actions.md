# Task: free GitHub Actions CI for agent2mind

Type: tail (config only) · Impact: routine · Review: independent review before merge (external-facing config)
Operator request 2026-12-15: the repo (`mindtalk69/agent2mind`, PRIVATE, so Actions draws on the account's monthly included minutes) needs CI that stays cheap. Context7 / GitHub docs: private-repo Actions use the account allowance, billable minutes round up per job, Linux is the cheapest runner.

Files: .github/workflows/ci.yml, tasks/reports/ci.md

## What to build
One workflow `.github/workflows/ci.yml`, name `CI`:
- Triggers: `push` to `main` and `pull_request` targeting `main`. Nothing else (no schedule, no `workflow_dispatch` loops).
- `permissions: contents: read` at workflow level. No secrets, no deploy, no artifact upload, no cache action (the repo has no dependencies).
- `concurrency: { group: ci-${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true }`.
- One job `test` on `ubuntu-latest`, `timeout-minutes: 15`, steps: `actions/checkout` (pin to a full major like `@v4`), `actions/setup-node` with `node-version: 22` (package.json engines is `>=20`), then `run: node --test`.
- Env for the test step: `CI: "true"`. Do NOT set HOME or XDG variables: a clean runner has no agent configs, and the suite was verified green in a clean checkout with an empty HOME (2773/2775, the two failures were artifacts of a git-archive copy without `.git` and of a manually set XDG_CONFIG_HOME; neither applies on a runner).
- `git` identity: if any test commits, set `GIT_AUTHOR_NAME/EMAIL` and `GIT_COMMITTER_NAME/EMAIL` as job env to a neutral value (`ci` / `ci@example.invalid`) instead of running `git config --global`. Check with grep whether tests need it; if none do, omit.

## Do not
- Do not change any source or test file. If a test is clearly environment-dependent, list it in the report instead.
- Do not add Windows or macOS runners, a matrix, or a second Node version (cost).
- Do not push, tag, or touch git remotes.

## Acceptance
1. The YAML parses (see verify) and contains exactly the triggers, permissions, concurrency, timeout, runner and steps above.
2. `node --test` passes locally (`bash -lc 'npm test'`).
3. `tasks/reports/ci.md` states the estimated cost: measured local wall time (about 89 s on a many-core machine, about 7 min CPU), an estimated 4 to 6 minutes on a 2-core runner, so roughly 400 runs a month if the Free allowance is 2,000 minutes (unverified; the operator reads the real figure under GitHub Settings, Billing), and what to change to cut cost further.

## How to verify
```
node -e "const y=require('node:fs').readFileSync('.github/workflows/ci.yml','utf8');console.log(y.length>0)"
python3 -c "import yaml,sys;d=yaml.safe_load(open('.github/workflows/ci.yml'));print(sorted(d['jobs']['test'].keys()), d.get(True) or d.get('on'))"
bash -lc 'npm test'
```
If `python3` has no `yaml` module, validate with any available YAML parser or by careful reading, and say which.
