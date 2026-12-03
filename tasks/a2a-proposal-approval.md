# Task: GW3 — Orchestrator approves or rejects A2A proposals (CLI + MCP)

Type: core

## Goal
Implement `docs/a2a-gateway.md` §7. A proposal (from the gateway, `src/a2a-gateway.mjs`, merged as GW1)
becomes work only when the Orchestrator approves it **with a brief it wrote**. The task package is
built from the brief only; the caller's request text is never read into it (plan invariant 5).

Files:
- src/hermes-cli.mjs
- mcp/capabilities.mjs
- src/a2a-approval.mjs
- test/a2a-proposals.test.mjs

## Classification and review
- Incorrect-result impact: high (the step that turns untrusted input into authorized work).
- Review depth: high-impact; two independent reviewers.
- Base: main (GW1 merged at c9f175a). Do not edit src/a2a-gateway.mjs (GW1b is changing it);
  get the proposal store with `createGateway({ stateDir }).proposals` (`list`, `get`, `update`).

## Interface (fixed)
`src/a2a-approval.mjs`:
```js
export function approveProposal({ taskId, brief, note = '', by = 'claude', stateDir, projectRoots, assessor, record = recordCoordination, now })
  // → { ok:true, proposal, assessmentId } | { ok:false, error }
export function rejectProposal({ taskId, note, by = 'claude', stateDir, record, now }) // note required
export function setProposalText({ taskId, question, summary, mergeCommit, closeFailed, stateDir, now })
export function parseBrief(text) // → { files: string[], verify: string, objective: string, acceptance: string[] } | { error }
```
- `approveProposal`: proposal must exist and be `proposed`. `brief` must pass `checkTaskPaths`
  (src/mcp-guard.mjs) for the proposal's project. `parseBrief` reads the `Files:` bullet list, the first
  fenced block under `## How to verify`, the `# Task:` title as objective, and `- [ ]` lines under
  `## Acceptance criteria`. Missing Files or verify → error, nothing changes. Package:
  `{ id: 'a2a-' + <proposal taskId suffix>, project, projectRoot, objective, deliverable: objective,
  acceptance, files, verify, taskType: 'core', capabilities: [skill capability or 'core'], impact: 'high',
  brief: <abs path>, base: 'main', channel: 'a2a', source: { a2a: taskId, caller },
  authorization: { by, dispatch: true, at, note } }` submitted with `assessor.submit(pkg, { channel: 'a2a' })`.
  Then proposal → `approved`, `brief`, `assessmentId`; emit `objective.proposal.decided` (status approved).
- `rejectProposal`: `proposed` only → `rejected` with `reason`; emit `objective.proposal.decided` (rejected).
- `setProposalText`: sets `question` / `summary` (with `mergeCommit`, 40-hex) / `closeFailed` → `reason`
  and a `closed: 'failed'` flag; each text max 2000 chars, run through `redactSecrets`.
- CLI (src/hermes-cli.mjs): `hermes proposals [--project p] [--json]` (lists id, project, caller, state,
  createdAt, first 120 chars of request **labelled "untrusted"**), `hermes approve <taskId> --brief <path> [--note]`,
  `hermes reject <taskId> --note <text>`, `hermes proposal <taskId> --question|--summary <t> [--merged <sha>]|--close-failed <t>`.
- MCP: `a2a_proposal_decide` `{ taskId, decision: 'approve'|'reject', brief?, note?, by }`; `by` starting
  with `hermes` is refused (only the Orchestrator decides), as `assessment_decide` does for authorize.

## Acceptance criteria (each a test)
- [ ] Approve with a valid brief → one assessment submitted with channel `a2a`, package fields from the brief; the request text appears nowhere in the package (assert by searching the serialized package).
- [ ] Brief without Files or verify → error, proposal still `proposed`, no submit.
- [ ] Brief outside the proposal's project / symlink escape → error.
- [ ] Approve twice / reject an approved proposal → error, no second submit.
- [ ] Reject requires a note; emits `objective.proposal.decided` with no request text.
- [ ] `--summary` without a 40-hex `--merged` is refused; with it the proposal has summary + mergeCommit.
- [ ] MCP tool refuses `by: 'hermes ...'`.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/a2a-approval.mjs && node --check src/hermes-cli.mjs && node --check mcp/capabilities.mjs
node --test test/a2a-proposals.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.
