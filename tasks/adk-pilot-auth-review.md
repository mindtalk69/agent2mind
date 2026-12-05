# Task: SR1 — independent security review of the ADK pilot reviewer's bearer auth

Type: review

## Goal
The Orchestrator added bearer-token auth in front of the A2A pilot reviewer (Google ADK on 127.0.0.1:8702) under the
§5 exception (auth is never delegated). The operator asked for an independent security review. The code is machine
setup, outside this repo:

- `/home/orca/adk-pilot/review_agent.py`: class `BearerAuth` (ASGI wrapper) and the last three lines that build `a2a_app`.
- `/home/orca/adk-pilot/run-review-agent.sh`: reads the token from the agent2mind vault (`readProviderKey("adk-pilot")`,
  file `~/.config/agent2mind/providers/adk-pilot.key`, mode 600) into `ADK_PILOT_TOKEN`.

Read both files. **Do not print, copy or log the token or the Gemini key, and do not read the `.key` files.**
Do not edit anything under `/home/orca/adk-pilot`. Do not start the server.

Design intent to check against:
- Every HTTP request, the agent card included, needs exactly one `Authorization: Bearer <token>` header. The
  comparison runs in constant time (`hmac.compare_digest`) over bytes. A missing or wrong header gets 401, and so do
  two headers.
- Any `Origin` header → 403 (no browser callers). Websockets are closed with 1008. Lifespan passes through.
- Fails closed: a token that is missing or shorter than 32 characters stops startup. The token is popped from
  `os.environ` after it is read.
- Bind stays 127.0.0.1. The agent2mind A2A client (`src/runtimes/a2a.mjs` `headers()`, ~172-183) sends the bearer
  on every call, the card included.
- Known limit, accepted as in GW2 (`src/a2a-auth.mjs`): same-user local processes are not isolated. They can read
  the vault file and `/proc/<pid>/environ`.

Orchestrator's live checks (2026-12-05): no token 401; wrong 401; JSON-RPC POST without a token 401; right 200;
right + Origin 403; two Authorization headers 401; missing token → `RuntimeError` at import; token absent from the
uvicorn logs.

Look for: bypasses (path or method handling, header case or duplication, HEAD/OPTIONS, a non-http scope),
timing leaks, the token reaching logs, errors or responses, startup paths that run unauthenticated, and anything
in ADK `to_a2a` routes that would skip the wrapper.

Files:
- tasks/reviews/adk-pilot-auth-review-2026-12-05.md
- tasks/reviews/adk-pilot-auth-review-2026-12-05.verdict.json

## Deliverable
The report (sections: Summary, Findings with `### <id> — <summary> (<severity>)`, Checks performed, Unverified areas)
and a verdict JSON following docs/review-verdict.md, with task `adk-pilot-auth-review`, reviewer `<agent>/<model>`.
Use `base` and `head` = the commit this task runs on, for both. Severity is blocking, should-fix or note. When there
are no findings, write `No findings.` under Findings.

## Acceptance criteria
- [ ] Report and verdict written; finding ids and severities match between them.
- [ ] Each design-intent bullet above is marked confirmed or not, with the line it rests on.
- [ ] No secret value appears in either file.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/adk-pilot-auth-review-2026-12-05.verdict.json","utf8"))'
```

## Constraints
- Read-only outside the two Files. No network calls. Never print or store a token or key.
