import fs from 'node:fs';
import path from 'node:path';
import { recommendFromCapabilities } from '../src/capabilities.mjs';
import { evaluateAssignment } from '../src/delegation.mjs';
import { checkDecision, redactKey } from '../src/jev.mjs';
import { profileJevOptions } from '../src/assessor.mjs';
import { loadRoles } from '../src/role-config.mjs';
import { recordCoordination, readCoordination, deriveCoordination, readCoordinationInbox } from '../src/coordination.mjs';
import { modelgrepLookup, createEvidenceCache } from '../src/model-evidence.mjs';
import { createAssessor } from '../src/assessment.mjs';
import { approveProposal, rejectProposal } from '../src/a2a-approval.mjs';
import { createRegistryStore, adviseWorkers } from '../src/capability-registry.mjs';
import * as P from '../src/paths.mjs';

const SNAPSHOT = process.env.AGENT2MIND_CAPABILITIES || P.dataFile('capabilities.json');

function readSnapshot() {
  try { return JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8')); }
  catch { return null; }
}
function textResult(value, isError = false) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }], isError };
}
function age(caps) {
  const t = Date.parse(caps && caps.generatedAt || '');
  return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 1000)) : null;
}
const MCP_VERSION = '1.3.0';

function keyInfo() {
  const keyPath = process.env.JEV_KEY_FILE || '/etc/jev/api-key';
  let keyReadable = false;
  try { fs.accessSync(keyPath, fs.constants.R_OK); keyReadable = true; } catch {}
  return { keyPath, keyReadable, keySource: process.env.TYPESAFE_API_KEY ? 'env' : 'file' };
}

// Every result names the context that produced it. Two checkouts of the same
// project are normal (mlk vs orca); a tool answer without provenance is what
// let the orchestrator read another copy's fleet and call it a contradiction.
function baseContext(caps) {
  return {
    mcpVersion: MCP_VERSION,
    cwd: process.cwd(),
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    snapshotPath: SNAPSHOT,
    snapshotGeneratedAt: (caps && caps.generatedAt) || null,
    snapshotAgeSeconds: caps ? age(caps) : null,
    ...keyInfo()
  };
}

// Project facts belong to the caller's checkout, not to the service's scan.
// Read <root>/docs/agents/fleet.json at call time; legacy `dispatches` is the
// same history flag the generated file now calls `usedHere`.
function readLocalFleet(root) {
  const dir = path.resolve(root);
  const fleetPath = path.join(dir, 'docs', 'agents', 'fleet.json');
  let raw;
  try { raw = fs.readFileSync(fleetPath, 'utf8'); }
  catch (e) { return { ok: false, root: dir, fleetPath, error: (e && e.code) === 'ENOENT' ? 'fleet.json not found' : String((e && e.message) || e) }; }
  let fleet;
  try { fleet = JSON.parse(raw); } catch (e) { return { ok: false, root: dir, fleetPath, error: 'invalid JSON: ' + String((e && e.message) || e) }; }
  const lanes = (Array.isArray(fleet.lanes) ? fleet.lanes : [])
    .filter((l) => l && l.agent)
    .map((l) => ({
      agent: String(l.agent),
      lane: l.lane || '',
      model: l.model ?? null,
      flags: l.flags || '',
      ready: l.ready == null ? null : !!l.ready,
      dispatchable: l.dispatchable == null ? null : !!l.dispatchable,
      usedHere: !!(l.usedHere ?? l.dispatches),
      verified: l.verified || null
    }));
  const policy = fleet.policy || {};
  return {
    ok: true, root: dir, fleetPath, name: fleet.project || path.basename(dir), updated: fleet.updated || null, lanes,
    // The project's assigned limit and the fleet ceiling are separate facts. A
    // missing policy is unknown, not unlimited; an explicit 0 means no lanes.
    policy: {
      maxConcurrent: policy.maxConcurrent ?? null,
      maxConcurrentCeiling: policy.maxConcurrentCeiling === undefined
        ? (policy.maxConcurrent ?? null)
        : policy.maxConcurrentCeiling
    }
  };
}
function toolList() {
  return [
    {
      name: 'fleet_capabilities',
      description: 'Read the current agent-by-model capability matrix. Call this before routing a task; do not rely on remembered model names or availability. Use taskType to narrow to the routing policy (core, ui, tests, docs, perf, api, tail, migration, research). Pass projectRoot (your workspace absolute path) to read this checkout\'s docs/agents/fleet.json and add assigned/fleetLane/usedHere; `dispatchable` alone is machine support, not a lane. Every result carries a context block (cwd, uid, root, source, snapshot age, key readability).',
      inputSchema: {
        type: 'object',
        properties: {
          taskType: { type: 'string', description: 'Routing task type, e.g. core, ui, docs.' },
          agent: { type: 'string', description: 'Only this agent id.' },
          projectRoot: { type: 'string', description: 'Absolute workspace path. Assignment comes from <projectRoot>/docs/agents/fleet.json at call time. Defaults to cwd when cwd is a project.' },
          project: { type: 'string', description: 'Project name from the service snapshot (fallback when the local root is unknown). Prefer projectRoot for routing.' },
          includeUnavailable: { type: 'boolean', description: 'Include models the current scan marks unavailable.' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'recommend_model',
      description: 'Recommend the best current agent/model pair for a task type, using readiness, dispatcher support, specialist lane match, configured lane model, health, fleet load distribution, context, price, idle/busy state, provider and token/credit headroom. Pass projectRoot (preferred) or project to scope recommendations to the project\'s assigned fleet.json lanes and models. Also returns delegation.decision: delegate, queue (a capable lane is busy — wait, do not take over), or blocked (no eligible worker; the Orchestrator needs a recorded exception to implement). Re-run this after models or agents become busy; the snapshot is generated from live scan state.',
      inputSchema: {
        type: 'object',
        properties: {
          taskType: { type: 'string', description: 'Routing task type from data/routing-policy.json (core, ui, api, tests, perf, tail, docs, migration, research, review).' },
          projectRoot: { type: 'string', description: 'Optional absolute workspace path; scopes recommendations to <projectRoot>/docs/agents/fleet.json lanes and models.' },
          project: { type: 'string', description: 'Optional project name from the service snapshot (fallback when projectRoot is unknown).' },
          excludeAgents: { type: 'array', items: { type: 'string' }, description: 'Optional agent ids to exclude (e.g. already dispatched in parallel or failed).' },
          limit: { type: 'number', description: 'Maximum recommendations (1-20, default 5).' },
          tools: { type: 'array', items: { type: 'string' }, description: 'Optional tools the task needs (e.g. shell); a worker whose lane declares one unavailable is excluded in the registry advice.' },
          minContext: { type: 'number', description: 'Optional minimum context length in tokens.' },
          vision: { type: 'boolean', description: 'Optional: the task needs image input.' },
          maxInputPricePerM: { type: 'number', description: 'Optional budget: maximum input price in USD per 1M tokens.' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'model_feedback',
      description: 'Fetch external model-quality feedback from modelgrep.com (benchmarks, pricing, context and capabilities; sourced from OpenRouter, Artificial Analysis and Design Arena). Use it as advisory evidence after the local capability matrix, never as proof that the model is installed, enabled or dispatchable.',
      inputSchema: {
        type: 'object',
        properties: {
          model: { type: 'string', description: 'Model id, e.g. anthropic/claude-sonnet-4.5 or google/gemini-2.5-flash-lite.' },
          taskType: { type: 'string', description: 'Optional routing task type for context.' }
        },
        required: ['model'],
        additionalProperties: false
      }
    },
    {
      name: 'report_capability',
      description: 'Evidence envelope for a worker that looked up a model or capability in modelgrep or Context7 (Muse, Hermes). Supply the claim, source URL, fetchedAt and candidate agent/model. The server asks JEV to validate the proposed routing before the lead sees it. `status` is validated only when JEV accepts; escalate/no_api_key/error is unverified and must not be presented as a recommendation.',
      inputSchema: {
        type: 'object',
        properties: {
          agent: { type: 'string', description: 'Candidate agent id, e.g. muse or codex.' },
          model: { type: 'string', description: 'Optional candidate model id.' },
          taskType: { type: 'string', description: 'Optional routing task type.' },
          claim: { type: 'string', description: 'What was found, in one or two sentences.' },
          source: { type: 'string', description: 'Source URL or tool that produced the finding.' },
          fetchedAt: { type: 'string', description: 'ISO timestamp when the evidence was fetched; defaults to now.' },
          decision: { type: 'string', description: 'Optional proposed routing decision; built from the fields when omitted.' }
        },
        required: ['agent', 'claim', 'source'],
        additionalProperties: false
      }
    },
    {
      name: 'jev_check_decision',
      description: 'Ask JEV/TypeSafe for an independent probability check of a routing decision before dispatch. Requires TYPESAFE_API_KEY (or a readable JEV_KEY_FILE). If it returns escalate, no_api_key, or an error, treat that as NOT approved and escalate to Claude/human; never treat silence as approval.',
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'The task being routed.' },
          decision: { type: 'string', description: 'The proposed agent/model and why.' },
          candidates: { type: 'array', items: { type: 'string' }, description: 'Optional candidate agent/model list.' },
          project: { type: 'string', description: 'Project this check belongs to.' },
          correlationId: { type: 'string', description: 'Objective/handoff correlation id. Reuse it so request and result share one live record.' },
          taskId: { type: 'string', description: 'Worker task id when one exists.' },
          agent: { type: 'string', description: 'Candidate agent, when already selected.' },
          actor: { type: 'string', description: 'Who requested the check; defaults to hermes.' },
          capabilitySnapshot: { type: 'string', description: 'Capability-registry snapshot version (12 hex chars, from GET /api/capabilities/profiles) this decision was checked against.' }
        },
        required: ['task', 'decision'],
        additionalProperties: false
      }
    },
    {
      name: 'assessment_submit',
      description: 'Hand Hermes ONE authorized executable task. Hermes acknowledges it, checks local eligibility from <projectRoot>/docs/agents/fleet.json (assignmentSource local), ranks with recommend_model, fetches external evidence (Artificial Analysis first, then modelgrep; cached), writes a task interpretation, asks JEV (or reuses a valid JEV-reviewed routine policy), and dispatches through agent-project only when authorization.dispatch is true. Returns the assessment and a concise report. A duplicate of the same task revision returns the existing assessment instead of running twice. Do not run the individual lookups by hand for this task.',
      inputSchema: {
        type: 'object',
        properties: {
          task: {
            type: 'object',
            description: 'Decision package: id, project, projectRoot (absolute), objective, deliverable, acceptance[], files[], verify, taskType, capabilities[], tools[], constraints[], dependsOn[], permissions[], impact (routine|high), routine (bool), brief (path, required to dispatch), base, timeout, authorization {by, dispatch, recovery: {maxAttempts 0-2}} — recovery pre-authorizes Hermes to retry or redirect after a classified failure (network, rate_limit, credits, context, auth, timeout); task failures and unknown causes always return to the Orchestrator.'
          },
          wait: { type: 'boolean', description: 'Run the assessment now and return the outcome (default true). false only queues it for the backend supervisor.' }
        },
        required: ['task'],
        additionalProperties: false
      }
    },
    {
      name: 'assessment_state',
      description: 'Read Hermes assessments: state, stages, evidence (source, URL, fetchedAt, matched identity, limitations), JEV outcome, dispatch status and the latest report. Pass assessmentId for one, or project for a list.',
      inputSchema: {
        type: 'object',
        properties: {
          assessmentId: { type: 'string' },
          project: { type: 'string' },
          limit: { type: 'number' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'assessment_failure',
      description: 'Report a confirmed worker failure for an assessment. Hermes preserves the evidence, asks JEV about cause, and sends the Orchestrator a recovery recommendation marked Awaiting Orchestrator decision. It never retries or replaces the worker. stopped must be true (execution confirmed stopped).',
      inputSchema: {
        type: 'object',
        properties: {
          assessmentId: { type: 'string' },
          summary: { type: 'string' },
          stopped: { type: 'boolean' },
          evidence: { type: 'object' },
          log: { type: 'string', description: 'Tail of the worker .agent.log; used to classify the failure (network, rate_limit, credits, context, auth, timeout, killed, task, unknown).' },
          exitCode: { type: 'number', description: 'Worker exit code from agent-dispatch (124 = timeout, 143/137 = killed).' },
          commits: { type: 'number', description: 'Commits the worker made before failing; a timeout with commits continues on the same worker.' }
        },
        required: ['assessmentId', 'summary', 'stopped'],
        additionalProperties: false
      }
    },
    {
      name: 'assessment_decide',
      description: 'Record an Orchestrator decision on an assessment: accept, cancel, authorize (overrule a JEV escalation or outage for the named proposal; agent and note required, model optional; recorded as an override, then run the assessment to dispatch), regate (rerun a failed quality gate on the same implementation), reassess, retry (same lanes), or reassign (excludes the failed agent). retry/reassign/reassess start a new, recorded recovery assessment; only the Orchestrator (or human) may call this.',
      inputSchema: {
        type: 'object',
        properties: {
          assessmentId: { type: 'string' },
          decision: { type: 'string', enum: ['accept', 'cancel', 'reassess', 'retry', 'reassign', 'authorize', 'regate'] },
          by: { type: 'string', description: 'claude or human' },
          note: { type: 'string' },
          agent: { type: 'string', description: 'Proposed agent ID, required for authorize' },
          model: { type: 'string', description: 'Proposed model ID, optional for authorize' },
          excludeAgents: { type: 'array', items: { type: 'string' } }
        },
        required: ['assessmentId', 'decision', 'by'],
        additionalProperties: false
      }
    },
    {
      name: 'a2a_proposal_decide',
      description: 'Record an Orchestrator decision on an A2A proposal. Approve with an Orchestrator-written brief inside the proposal project, or reject with a note.',
      inputSchema: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          decision: { type: 'string', enum: ['approve', 'reject'] },
          brief: { type: 'string' },
          note: { type: 'string' },
          by: { type: 'string', description: 'claude or human' }
        },
        required: ['taskId', 'decision', 'by'],
        additionalProperties: false
      }
    },
    {
      name: 'coordination_record',
      description: 'Record one real coordination exchange: objective.submitted, hermes.acknowledged, jev.check.requested/completed/failed, assignment.verified/authorized/rejected, dispatch.requested/acknowledged/failed, handoff.received, result.reported, or orchestrator.decision. Use one correlationId per objective; a handoff id is derived from project/objective/correlation. This is the source of the dashboard Hermes/JEV panels and timeline; do not record activity that did not happen.',
      inputSchema: {
        type: 'object',
        properties: {
          type: { type: 'string', description: 'One of the coordination event types.' },
          project: { type: 'string', description: 'Project name.' },
          objective: { type: 'string', description: 'Shared objective, when starting a handoff.' },
          objectiveId: { type: 'string', description: 'Optional stable objective id.' },
          correlationId: { type: 'string', description: 'Stable id linking all events for one objective.' },
          handoffId: { type: 'string', description: 'Optional explicit handoff id; normally derived.' },
          taskId: { type: 'string', description: 'Worker task id, when assigned.' },
          attemptId: { type: 'string', description: 'Attempt id, when known.' },
          agent: { type: 'string', description: 'Worker or recipient agent.' },
          from: { type: 'string', description: 'Sender, e.g. claude or hermes.' },
          to: { type: 'string', description: 'Recipient, e.g. hermes or jev.' },
          status: { type: 'string', description: 'Optional stage/status, e.g. sent, acknowledged, authorized, reported.' },
          detail: { type: 'string', description: 'One-line human-readable detail.' },
          requires: { type: 'array', items: { type: 'string' }, description: 'Blocks still open, e.g. hermes-ack.' },
          severity: { type: 'string', description: 'For notifications: info, warning, high.' },
          actor: { type: 'string', description: 'Who recorded or performed the action.' },
          data: { type: 'object', description: 'Bounded evidence; never secrets or private reasoning.' }
        },
        required: ['type'],
        additionalProperties: false
      }
    },
    {
      name: 'coordination_state',
      description: 'Read the derived coordination state: observed handoffs, Hermes status, JEV check status, pending requirements and supervisor notifications. Use it to distinguish sent from acknowledged and to check whether a JEV consultation actually returned.',
      inputSchema: {
        type: 'object',
        properties: {
          project: { type: 'string', description: 'Only this project.' },
          correlationId: { type: 'string', description: 'Only this objective/handoff.' },
          limit: { type: 'number', description: 'Maximum events to read (1-500).' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'coordination_inbox',
      description: 'Read supervisor notifications: objectives awaiting Hermes acknowledgment, JEV checks without results, dispatch requests without acknowledgments, and failures awaiting an Orchestrator decision. Supervision runs in the backend even when no dashboard is open. A2M_ORCHESTRATOR_AGENT can be set by an orchestrator session to see only its projects.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Maximum notifications (1-100).' }
        },
        additionalProperties: false
      }
    }
  ];
}
// Exact-id lookup shared with the Hermes assessment pipeline. A near name is
// returned as `unmatched` with candidates, never as the requested model.
async function modelgrepFeedback(model, taskType = '') {
  const r = await modelgrepLookup(model, { cache: createEvidenceCache() });
  return { ...r, taskType: taskType || null };
}

let ASSESSOR = null;
const assessor = () => (ASSESSOR ||= createAssessor());

function projectFromCwd() {
  try { return path.basename(process.cwd()); } catch { return null; }
}

function compactJob(job, full = false) {
  if (!job) return null;
  const st = job.steps || {};
  const evidence = ((st.evidence && st.evidence.records) || []).map((r) => ({
    source: r.source, sourceUrl: r.sourceUrl, status: r.status, reason: r.reason || null,
    requested: r.requested, matched: r.matched, fetchedAt: r.fetchedAt, cached: !!r.cached,
    metrics: r.metrics, limitations: r.limitations, ...(r.candidates && r.candidates.length ? { candidates: r.candidates.slice(0, 6) } : {})
  }));
  return {
    id: job.id, taskId: job.taskId, project: job.project, revision: job.revision, run: job.run,
    state: job.state, requires: job.requires || [], summary: job.summary || null,
    correlationId: job.correlationId, updatedAt: job.updatedAt || null,
    proposed: st.local && st.local.proposed ? { agent: st.local.proposed.agent, model: st.local.proposed.model, reasoning: st.local.proposed.reasoning } : null,
    local: st.local ? { status: st.local.status, assignmentSource: st.local.assignmentSource, reasons: st.local.reasons, queued: st.local.queued, ineligible: st.local.ineligible, excluded: st.local.excluded, uncertainties: st.local.uncertainties } : null,
    evidence,
    interpretation: full ? st.interpretation || null : undefined,
    jev: st.jev || null,
    dispatch: st.dispatch || null,
    failure: job.failure || null
  };
}

async function callTool(name, args) {
  if (name === 'assessment_submit') {
    const a = assessor();
    // MCP is an untrusted channel: api.submit applies the path checks (src/mcp-guard.mjs).
    const sub = a.submit(args.task || {}, { channel: 'mcp' });
    if (!sub.ok) return textResult({ ...sub, context: baseContext(null) }, true);
    let job = sub.job;
    if (args.wait !== false && !sub.duplicate) job = (await a.run(job.id)).job || a.deps.store.get(job.id);
    return textResult({ ok: true, duplicate: sub.duplicate, assessment: compactJob(job), context: baseContext(null) });
  }
  if (name === 'assessment_state') {
    const store = assessor().deps.store;
    if (args.assessmentId) {
      const job = store.get(String(args.assessmentId));
      return job ? textResult({ assessment: compactJob(job, true), context: baseContext(null) }) : textResult({ error: 'unknown assessment' }, true);
    }
    const rows = store.list().filter((j) => !args.project || j.project === args.project)
      .sort((x, y) => String(y.updatedAt || '').localeCompare(String(x.updatedAt || '')))
      .slice(0, Math.max(1, Math.min(50, Number(args.limit) || 10)));
    return textResult({ assessments: rows.map((j) => compactJob(j)), context: baseContext(null) });
  }
  if (name === 'assessment_failure') {
    const r = await assessor().failure({ assessmentId: args.assessmentId, summary: args.summary, stopped: args.stopped === true, evidence: args.evidence || {}, log: typeof args.log === 'string' ? args.log.slice(-200000) : '', exitCode: Number.isFinite(Number(args.exitCode)) && args.exitCode != null ? Number(args.exitCode) : null, commits: Number.isFinite(Number(args.commits)) && args.commits != null ? Number(args.commits) : null });
    return textResult({ ...r, job: r.job ? compactJob(r.job) : undefined, context: baseContext(null) }, !r.ok);
  }
  if (name === 'assessment_decide') {
    const r = assessor().decide({ assessmentId: args.assessmentId, decision: args.decision, by: args.by, note: args.note || '',
      excludeAgents: args.excludeAgents || null, agent: args.agent, model: args.model });
    return textResult({ ...r, job: r.job ? compactJob(r.job) : undefined, context: baseContext(null) }, !r.ok);
  }
  if (name === 'a2a_proposal_decide') {
    const { taskId, decision, brief, note, by = '' } = args;
    if (!['approve', 'reject'].includes(decision)) return textResult({ error: 'decision must be approve or reject' }, true);
    const r = decision === 'approve'
      ? approveProposal({ taskId, brief, note, by, assessor: assessor() })
      : rejectProposal({ taskId, note, by });
    if (!r.ok) return textResult({ ...r, context: baseContext(null) }, true);
    const { state, assessmentId } = r.proposal;
    return textResult({ ok: true, taskId, state, assessmentId, context: baseContext(null) });
  }
  if (name === 'coordination_record') {
    const result = recordCoordination({
      type: args.type, project: args.project, objective: args.objective,
      objectiveId: args.objectiveId, correlationId: args.correlationId, handoffId: args.handoffId,
      taskId: args.taskId, attemptId: args.attemptId, agent: args.agent,
      from: args.from, to: args.to, status: args.status, detail: args.detail,
      requires: args.requires, severity: args.severity, actor: args.actor || 'coordinator',
      data: args.data
    });
    if (!result.ok) return textResult({ ...result, context: baseContext(null) }, true);
    const read = readCoordination({ project: args.project || null, correlationId: result.event.correlationId, limit: 500 });
    const derived = deriveCoordination(read.events, { project: args.project || null });
    return textResult({ ok: true, event: result.event, handoff: derived.handoffs[0] || null, hermes: derived.hermes, jev: derived.jev, context: baseContext(null) });
  }
  if (name === 'coordination_state') {
    const read = readCoordination({ project: args.project || null, correlationId: args.correlationId || null, limit: args.limit || 500 });
    const derived = deriveCoordination(read.events, { project: args.project || null });
    return textResult({ ...derived, warnings: read.warnings, context: baseContext(null) });
  }
  if (name === 'coordination_inbox') {
    const inbox = readCoordinationInbox({ limit: args.limit || 50, owner: process.env.A2M_ORCHESTRATOR_AGENT || undefined });
    return textResult({ ...inbox, context: baseContext(null) });
  }
  if (name === 'model_feedback') {
    return textResult({ ...(await modelgrepFeedback(args.model, args.taskType)), context: baseContext(null) });
  }
  if (name === 'jev_check_decision') {
    const res = await checkDecision({
      task: args.task,
      decision: args.decision,
      candidates: args.candidates || [],
      coordination: {
        project: args.project || projectFromCwd(),
        correlationId: args.correlationId || null,
        taskId: args.taskId || null,
        agent: args.agent || null,
        actor: args.actor || 'hermes',
        capabilitySnapshot: args.capabilitySnapshot || null
      }
    }, profileJevOptions(loadRoles()));
    return textResult({ ...res, context: baseContext(null) });
  }
  if (name === 'report_capability') {
    const agent = String(args.agent || '').trim();
    const model = args.model ? String(args.model).trim() : '';
    const claim = String(args.claim || '').trim();
    const source = String(args.source || '').trim();
    const taskType = String(args.taskType || '').trim();
    if (!agent || !claim || !source) {
      return textResult({ error: 'agent, claim and source are required' }, true);
    }
    const fetchedAt = args.fetchedAt ? String(args.fetchedAt) : new Date().toISOString();
    const decision = args.decision
      ? String(args.decision)
      : `Use ${agent}${model ? '/' + model : ''} for ${taskType || 'the task'}: ${claim} (source ${source})`;
    const options = profileJevOptions(loadRoles());
    const jev = await checkDecision({
      task: `Capability evidence: ${claim}`,
      decision,
      candidates: [model ? `${agent}/${model}` : agent],
      coordination: {
        project: projectFromCwd(),
        actor: 'hermes',
        agent,
        detail: `capability evidence check for ${agent}${model ? '/' + model : ''}`
      }
    }, options);
    const valid = !!(jev.ok && jev.verdict === 'accept');
    const status = jev.error === 'no_api_key' ? 'unverified_no_key' : valid ? 'validated' : 'unverified';
    return textResult(redactKey({
      ok: true,
      agent, model: model || null, taskType: taskType || null,
      claim, source, fetchedAt, decision, status,
      jev: {
        ok: !!jev.ok, verdict: jev.verdict || null,
        probability: jev.probability ?? null, confidence: jev.confidence ?? null,
        inScope: jev.inScope ?? null, error: jev.error || null
      },
      handoff: `Capability: ${agent}${model ? '/' + model : ''}${taskType ? ' for ' + taskType : ''} — ${claim} (source ${source}, fetched ${fetchedAt}); JEV: ${jev.verdict || jev.error || 'unavailable'}.`,
      context: baseContext(null)
    }, options?.key));
  }
  const caps = readSnapshot();
  if (!caps) return textResult({ error: 'capability snapshot missing', hint: 'Open the agent2mind dashboard or run Apply once so data/capabilities.json is generated.', context: baseContext(null) }, true);
  const staleSeconds = age(caps);
  if (name === 'recommend_model') {
    const taskType = String(args.taskType || '');
    const projectRootArg = args.projectRoot ? String(args.projectRoot) : '';
    const projectName = args.project ? String(args.project) : '';
    const excludeAgents = Array.isArray(args.excludeAgents) ? args.excludeAgents.map(String) : null;
    const projects = Array.isArray(caps.projects) ? caps.projects : [];
    let local = null;
    if (projectRootArg) {
      local = readLocalFleet(projectRootArg);
      if (!local.ok) {
        return textResult({
          error: 'project root has no readable fleet.json',
          projectRoot: local.root, fleetPath: local.fleetPath, detail: local.error,
          context: baseContext(caps)
        }, true);
      }
    }
    const snapshotProject = !local && projectName ? projects.find((p) => p.name === projectName) : null;
    if (projectName && !local && !snapshotProject) {
      return textResult({
        error: 'unknown project', project: projectName,
        knownProjects: projects.map((p) => p.name),
        context: baseContext(caps)
      }, true);
    }
    const assignment = local || snapshotProject || null;
    const assignmentSource = local ? 'local' : snapshotProject ? 'snapshot' : null;
    const max = Math.max(1, Math.min(20, Number(args.limit) || 5));
    let rows = (!assignment && !excludeAgents && max <= 5 && taskType && caps.recommendations)
      ? caps.recommendations[taskType]
      : null;
    if (!rows) {
      rows = recommendFromCapabilities(caps, {
        taskType, limit: max,
        lanes: assignment ? assignment.lanes : null,
        onlyAssigned: !!assignment,
        excludeAgents
      });
    }
    const capped = rows.slice(0, max);
    // The gate is a backend decision, not prose: a capable busy lane means
    // queue, and no eligible lane means blocked until an exception is recorded.
    const seen = new Set();
    const workers = [];
    for (const row of rows) {
      if (!row || !row.agent || seen.has(row.agent)) continue;
      seen.add(row.agent);
      workers.push({
        id: row.agent, lane: row.lane, model: row.model,
        ready: true, dispatchable: row.dispatchable !== false,
        capabilities: taskType ? [taskType] : [], capacity: row.capacity || null
      });
    }
    const gate = evaluateAssignment({
      task: { id: null, taskType: taskType || null, capabilities: taskType ? [taskType] : [] },
      workers,
      policy: caps.policy?.delegation || {},
      orchestrator: { id: 'claude', available: true }
    });
    return textResult({
      generatedAt: caps.generatedAt, staleSeconds, taskType: taskType || null,
      ...(assignment ? {
        project: {
          name: local ? local.name : assignment.name,
          source: assignmentSource,
          lanes: (assignment.lanes || []).length,
          ...(local ? { root: local.root, fleetPath: local.fleetPath } : {})
        }
      } : {}),
      recommendations: capped,
      // Advisory evidence from the capability registry, against one named snapshot.
      ...(assignment ? { registry: (() => { try { return adviseWorkers(createRegistryStore().current(), local ? local.name : assignment.name, {
        taskType, tools: Array.isArray(args.tools) ? args.tools.map(String) : [],
        minContext: Number.isFinite(Number(args.minContext)) && args.minContext != null ? Number(args.minContext) : null,
        vision: args.vision === true,
        maxInputPricePerM: Number.isFinite(Number(args.maxInputPricePerM)) && args.maxInputPricePerM != null ? Number(args.maxInputPricePerM) : null
      }); } catch (e) { return { scope: 'advisory', none: true, reason: 'registry unreadable: ' + String((e && e.message) || e).slice(0, 200) }; } })() } : {}),
      delegation: {
        decision: gate.decision, selected: gate.selected, eligible: gate.eligible,
        reasons: gate.reasons, requires: gate.requires, policy: gate.policy
      },
      context: {
        ...baseContext(caps),
        ...(assignment ? {
          projectRoot: local ? local.root : null,
          projectName: local ? local.name : assignment.name,
          fleetPath: local ? local.fleetPath : null,
          assignmentSource
        } : {})
      }
    });
  }
  if (name === 'fleet_capabilities') {
    const taskType = String(args.taskType || '');
    const wanted = args.agent ? String(args.agent) : '';
    const projectName = args.project ? String(args.project) : '';
    const projectRootArg = args.projectRoot ? String(args.projectRoot) : '';
    const projects = Array.isArray(caps.projects) ? caps.projects : [];

    let local = null;
    if (projectRootArg) {
      local = readLocalFleet(projectRootArg);
      if (!local.ok) {
        return textResult({
          error: 'project root has no readable fleet.json',
          projectRoot: local.root, fleetPath: local.fleetPath, detail: local.error,
          context: baseContext(caps)
        }, true);
      }
    } else if (!projectName) {
      const cwdFleet = readLocalFleet(process.cwd());
      if (cwdFleet.ok) local = cwdFleet;
    }

    const snapshotProject = projectName ? projects.find((p) => p.name === projectName) : null;
    if (projectName && !snapshotProject && !local) {
      return textResult({
        error: 'unknown project', project: projectName,
        knownProjects: projects.map((p) => p.name),
        ...(projects.length ? {} : { hint: 'snapshot has no project lanes yet; restart agent2mind.service to regenerate it' }),
        context: baseContext(caps)
      }, true);
    }
    const assignment = local || snapshotProject || null;
    const assignmentSource = local ? 'local' : snapshotProject ? 'snapshot' : null;
    const lanes = new Map(((assignment && assignment.lanes) || []).map((l) => [l.agent, l]));
    const nameMismatch = !!(local && projectName && local.name !== projectName);
    let agents = (caps.agents || [])
      .filter((a) => !wanted || a.id === wanted)
      .filter((a) => !taskType || (a.tasks || []).includes(taskType))
      .map((a) => {
        const lane = lanes.get(a.id);
        return {
          ...a,
          known: true,
          // Project assignment is not machine support: false only means this
          // project has no lane for the agent, never that it cannot be dispatched.
          ...(assignment ? {
            assigned: !!lane,
            fleetLane: lane ? lane.lane : null,
            fleetModel: lane ? lane.model : null,
            usedHere: lane ? !!lane.usedHere : false
          } : {}),
          models: (a.models || []).filter((m) => args.includeUnavailable === true || m.available)
        };
      });
    // A fleet lane can name an agent that is no longer in the machine scan
    // (goose in sapa-bnn, for example). Surface it instead of silently dropping
    // it: Hermes must be able to report the gap, and the simulator shows it as
    // a fleet-only card until it is registered or removed.
    const knownIds = new Set((caps.agents || []).map((a) => a.id));
    const missingLanes = assignment ? (assignment.lanes || []).filter((l) => !knownIds.has(l.agent)) : [];
    for (const lane of missingLanes) {
      if (wanted && lane.agent !== wanted) continue;
      if (taskType) continue;
      agents.push({
        id: lane.agent, lane: lane.lane || '', enabled: true, ready: false,
        dispatchable: false, known: false, scanMissing: true,
        flag: null, flagVerified: false,
        currentModel: lane.model || null, observedModel: null, modelMatches: null,
        health: { score: null, dispatches: 0, reasons: {} }, tasks: [], capacity: null,
        assigned: true, fleetLane: lane.lane || null, fleetModel: lane.model ?? null,
        usedHere: !!lane.usedHere, models: []
      });
    }
    if (assignment) agents.sort((a, b) => Number(b.assigned) - Number(a.assigned) || a.id.localeCompare(b.id));
    const cap = local?.policy
      || (snapshotProject ? {
        maxConcurrent: snapshotProject.maxConcurrent ?? null,
        maxConcurrentCeiling: snapshotProject.maxConcurrentCeiling === undefined
          ? (snapshotProject.maxConcurrent ?? null)
          : snapshotProject.maxConcurrentCeiling
      } : null);
    const project = assignment ? {
      name: local ? local.name : assignment.name,
      updated: local ? local.updated : assignment.updated,
      lanes: assignment.lanes,
      source: assignmentSource,
      ...(cap ? { maxConcurrent: cap.maxConcurrent, maxConcurrentCeiling: cap.maxConcurrentCeiling } : {}),
      ...(local ? { root: local.root, fleetPath: local.fleetPath } : {})
    } : null;
    const warnings = [];
    if (assignmentSource === 'snapshot') warnings.push('assignment came from the service scan, not this workspace; pass projectRoot to read this checkout');
    if (nameMismatch) warnings.push(`projectRoot fleet names "${local.name}", not "${projectName}"`);
    if (missingLanes.length) warnings.push(`fleet lanes not in the machine scan: ${missingLanes.map((l) => l.agent).join(', ')}`);
    const checks = assignment ? {
      fleetLanes: (assignment.lanes || []).length,
      scannedAgents: (caps.agents || []).length,
      missingFromScan: missingLanes.map((l) => l.agent),
      assignedNotDispatchable: agents.filter((a) => a.assigned && a.known && a.dispatchable === false).map((a) => a.id),
      assignedWithoutModel: agents.filter((a) => a.assigned && a.known && !a.currentModel).map((a) => a.id),
      assignedWithoutAvailableModel: agents.filter((a) => a.assigned && a.known && !(a.models || []).some((m) => m.available)).map((a) => a.id),
      unusedAssignedLanes: agents.filter((a) => a.assigned && a.known && a.ready && a.dispatchable && !a.usedHere && (a.models || []).some((m) => m.available)).map((a) => a.id),
      eligibleByTask: Object.fromEntries(
        Object.keys(caps.policy?.rules || {}).map((t) => [
          t,
          recommendFromCapabilities(caps, { taskType: t, limit: 10, lanes: assignment.lanes, onlyAssigned: true })
            .map((r) => `${r.agent}/${r.model}`)
        ])
      ),
      dispatchableNotAssigned: agents.filter((a) => a.known && a.dispatchable === true && !a.assigned).map((a) => a.id),
      modelMismatches: agents
        .filter((a) => a.assigned && a.known && a.observedModel && a.currentModel && a.observedModel !== a.currentModel)
        .map((a) => ({ agent: a.id, configured: a.currentModel, observed: a.observedModel }))
    } : null;
    return textResult({
      generatedAt: caps.generatedAt, staleSeconds, taskType: taskType || null,
      ...(project ? { project } : {}),
      projects: projects.map((p) => ({
        name: p.name, hasFleet: p.hasFleet, updated: p.updated, lanes: p.lanes.length,
        maxConcurrent: p.maxConcurrent ?? null,
        maxConcurrentCeiling: p.maxConcurrentCeiling === undefined ? (p.maxConcurrent ?? null) : p.maxConcurrentCeiling
      })),
      ...(assignmentSource === 'snapshot' ? { warning: 'assignment came from the service scan, not this workspace; pass projectRoot to read this checkout' } : {}),
      ...(nameMismatch ? { warning: `projectRoot fleet names "${local.name}", not "${projectName}"` } : {}),
      warnings,
      ...(checks ? { checks } : {}),
      context: {
        ...baseContext(caps),
        projectRoot: local ? local.root : null,
        projectName: project ? project.name : null,
        fleetPath: local ? local.fleetPath : null,
        fleetUpdated: local ? local.updated : null,
        assignmentSource
      },
      agents
    });
  }
  return textResult({ error: `unknown tool: ${name}` }, true);
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}
async function handle(msg) {
  if (!msg || msg.jsonrpc !== '2.0') return;
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return send({ jsonrpc: '2.0', id, result: {
      protocolVersion: params?.protocolVersion || '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'agent2mind-capabilities', version: MCP_VERSION }
    } });
  }
  if (method === 'notifications/initialized') return;
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: toolList() } });
  if (method === 'tools/call') {
    const name = params?.name;
    const args = params?.arguments || {};
    try { return send({ jsonrpc: '2.0', id, result: await callTool(name, args) }); }
    catch (e) { return send({ jsonrpc: '2.0', id, result: textResult({ error: String((e && e.message) || e) }, true) }); }
  }
  return send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } });
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  for (;;) {
    const i = buf.indexOf('\n');
    if (i < 0) break;
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    handle(msg);
  }
});
