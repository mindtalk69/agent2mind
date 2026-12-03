# Task: second independent review of GW3 (A2A proposal approval)

Type: review

## Goal
The gate's codebuddy review of GW3 failed before starting (provider: model hy3 not found). Review the
GW3 implementation independently. Branch `agent/codex/a2a-proposal-approval`; diff `git diff 6c04c1bc547e38ec99bba6df47b4122436791dc8 be433b21a1b77f0253e6fa42a5e1c7d78e5fef3c`. Brief:
`tasks/a2a-proposal-approval.md`; contract `docs/a2a-gateway.md` §7; plan invariant 5 (caller text never
reaches a task package).

Files:
- tasks/reviews/a2a-proposal-approval-second-review-2026-12-03.md
- tasks/reviews/a2a-proposal-approval-second-review-2026-12-03.verdict.json

## Focus
- The package is built from the brief only; search for any path where proposal `request`/`notes` text
  can reach the package, the coordination event, CLI output without the "untrusted" label, or MCP output.
- Brief path checks (`checkTaskPaths`, symlinks, other project), state transitions (double approve,
  reject after approve), `by: hermes...` refusal in MCP, 40-hex merge commit rule.
- Every acceptance criterion in the brief has a test that fails without the change.

## Output
docs/review-verdict.md format. Finding headings `### <id> — <summary> (<severity>)`; same ids and
severities in the JSON. No findings → the line `No findings.` under the Findings heading.
verdict JSON: task=a2a-proposal-approval, reviewer=<agent>/<model>, base=6c04c1bc547e38ec99bba6df47b4122436791dc8, head=be433b21a1b77f0253e6fa42a5e1c7d78e5fef3c.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/a2a-proposal-approval-second-review-2026-12-03.verdict.json","utf8"))'
```

## Constraints
- Independent review; never edit implementation files. Do not merge or push.
