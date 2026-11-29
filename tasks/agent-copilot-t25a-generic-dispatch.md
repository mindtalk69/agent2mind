# Task: T25a - one generic run-template branch for the dispatcher copy (no more per-agent root edits)

Type: core

## Goal
Every new CLI today needs a hand-written branch in the root-owned `/usr/local/bin/agent-dispatch`. Decision
2026-11-29 (operator): the dispatcher gets ONE generic fallback, once. An agent without its own branch runs the
argv template agent2mind writes into env.sh as `A2M_RUN_<ID>` (T25b writes it; this task only patches the
dispatcher text). `src/dispatch-patch.mjs` already transforms a COPY of the dispatcher (kimi, cline);
`tools/patch-dispatcher.mjs` writes that copy and refuses to write the root file. Add a `generic` patch.

Exact shell to insert (this is the interface; do not change names or behavior):

1. A helper right before `run_agent() {` (keep the line `# shellcheck disable=SC2086 ...` directly above
   `run_agent`, so insert the helper above that comment):
```bash
# agent2mind: an agent without its own branch runs the argv template A2M_RUN_<ID> from env.sh
# (written by agent2mind; word-split, never eval'd). Always returns 0 so set -e never trips on it.
run_template() {
  local id v
  [[ $1 =~ ^[a-z][a-z0-9_-]{1,24}$ ]] || return 0
  id=$(printf %s "$1" | tr 'a-z-' 'A-Z_'); v="A2M_RUN_$id"
  printf %s "${!v:-}"; return 0
}
```
2. Replace the `run_agent()` fallback line `*) die "unknown agent '$agent' (...)" ;;` with:
```bash
    *) local tpl fv; tpl=$(run_template "$agent")
       [[ -n $tpl ]] || die "unknown agent '$agent' (no $agent) branch and no A2M_RUN_ template in env.sh)"
       fv="$(printf %s "$agent" | tr 'a-z-' 'A-Z_')_FLAGS"
       need "${tpl%% *}"; $tpl ${!fv:-} "$prompt" </dev/null ;;
```
3. Replace the `cmd_run()` whitelist fallback `*) die "unknown agent '$agent'";;` (in the
   `case $agent in codex|opencode|...) ;; *) die ...;; esac` line) with
   `*) [[ -n $(run_template "$agent") ]] || die "unknown agent '$agent'";;` - keep the explicit list as it is.

Implement `export function patchGenericDispatcher(text)` in `src/dispatch-patch.mjs`: same style as
`patchKimiDispatcher` (anchor on the real lines, throw a clear Error and change nothing if an anchor is missing,
return `{ text, already: true }` when `run_template()` already exists, else `{ text, already: false }`).
Export the inserted snippets as constants. `tools/patch-dispatcher.mjs`: accept `--agent generic` (also in
`--check`: "has the generic run-template branch" = `run_template()` present); usage text updated. It must still
never write `/usr/local/bin/agent-dispatch`.

Files:
- src/dispatch-patch.mjs
- tools/patch-dispatcher.mjs
- test/dispatch-patch.test.mjs

## Scope
- Out of scope - do NOT touch: /usr/local/bin/agent-dispatch (never write it), env.sh, src/strategy.mjs,
  src/scan.mjs, any other file.

## Acceptance criteria
- [ ] Tests in test/dispatch-patch.test.mjs, run against a temp copy of the REAL dispatcher
      (`fs.readFileSync('/usr/local/bin/agent-dispatch')` when it exists, else skip that test with a reason):
      patched text passes `bash -n`; patching twice is a no-op (`already: true`); a dispatcher without the
      anchors throws and returns nothing.
- [ ] Behavior test (bash, temp dir, no network): source only the `run_template` function plus the patched
      `run_agent` (extract them from the patched text, or run the patched copy's `run_agent` via
      `bash -c 'set -euo pipefail; die(){ echo "die: $*" >&2; exit 1; }; need(){ command -v "$1" >/dev/null || die "need $1"; }; <functions>; run_agent fooagent "hi"'`)
      with `A2M_RUN_FOOAGENT="echo run"` and `FOOAGENT_FLAGS="--model m"` → prints `run --model m hi`;
      without `A2M_RUN_FOOAGENT` → exits non-zero with `unknown agent`; `A2M_RUN_X='echo $(touch <tmp>/pwned)'`
      → prints the literal text and `<tmp>/pwned` does NOT exist (no eval); an agent id `Bad;id` → unknown agent.
      A built-in branch (e.g. `codex`) is unchanged by the patch (diff the line).
- [ ] `node tools/patch-dispatcher.mjs --agent generic --source <copy> --out <tmp>` writes a copy; `--check` exits 1
      before and 0 after; `--out /usr/local/bin/agent-dispatch` is refused.
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/dispatch-patch.mjs && node --check tools/patch-dispatcher.mjs
node --test test/dispatch-patch.test.mjs test/security-dispatcher-allowlist.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: dsh + codebuddy (shell executed for every dispatch).
