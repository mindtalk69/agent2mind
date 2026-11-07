import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recommendFromCapabilities } from '../src/capabilities.mjs';
import { checkDecision } from '../src/jev.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SNAPSHOT = process.env.AGENT2MIND_CAPABILITIES || path.join(ROOT, 'data', 'capabilities.json');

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
function toolList() {
  return [
    {
      name: 'fleet_capabilities',
      description: 'Read the current agent-by-model capability matrix. Call this before routing a task; do not rely on remembered model names or availability. Use taskType to narrow to the routing policy (core, ui, tests, docs, perf, api, tail, migration, research). Pass project to add each agent\'s project assignment: `assigned`/`fleetLane` come from that project\'s docs/agents/fleet.json; `dispatchable` alone is machine support, not a lane.',
      inputSchema: {
        type: 'object',
        properties: {
          taskType: { type: 'string', description: 'Routing task type, e.g. core, ui, docs.' },
          agent: { type: 'string', description: 'Only this agent id.' },
          project: { type: 'string', description: 'Project name. Adds assigned, fleetLane, fleetModel and usedHere from docs/agents/fleet.json.' },
          includeUnavailable: { type: 'boolean', description: 'Include models the current scan marks unavailable.' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'recommend_model',
      description: 'Recommend the best current agent/model pair for a task type, using readiness, dispatcher support, health, context, price, idle/busy state, provider and token/credit headroom. Re-run this after models or agents become busy; the snapshot is generated from live scan state.',
      inputSchema: {
        type: 'object',
        properties: {
          taskType: { type: 'string', description: 'Routing task type from data/routing-policy.json.' },
          limit: { type: 'number', description: 'Maximum recommendations (1-20, default 5).' }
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
      name: 'jev_check_decision',
      description: 'Ask JEV/TypeSafe for an independent probability check of a routing decision before dispatch. Requires TYPESAFE_API_KEY (or a readable JEV_KEY_FILE). If it returns escalate, no_api_key, or an error, treat that as NOT approved and escalate to Claude/human; never treat silence as approval.',
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'The task being routed.' },
          decision: { type: 'string', description: 'The proposed agent/model and why.' },
          candidates: { type: 'array', items: { type: 'string' }, description: 'Optional candidate agent/model list.' }
        },
        required: ['task', 'decision'],
        additionalProperties: false
      }
    }
  ];
}
const FEEDBACK_CACHE = new Map();
const FEEDBACK_TTL_MS = 5 * 60 * 1000;

async function modelgrepFeedback(model, taskType = '') {
  const id = String(model || '').replace(/^openrouter\//, '').trim();
  if (!id) return { ok: false, error: 'model is required' };
  const cached = FEEDBACK_CACHE.get(id);
  if (cached && Date.now() - cached.at < FEEDBACK_TTL_MS) return { ...cached.value, cached: true };
  const pathId = id.split('/').map(encodeURIComponent).join('/');
  const headers = { accept: 'application/json' };
  let res;
  try {
    res = await fetch(`https://modelgrep.com/api/v1/models/${pathId}`, { headers, signal: AbortSignal.timeout(10000) });
  } catch (e) { return { ok: false, error: 'modelgrep_unreachable', detail: String((e && e.message) || e) }; }
  let payload = null;
  if (res.ok) { try { payload = (await res.json()).data; } catch {} }
  if (!payload) {
    try {
      const q = await fetch(`https://modelgrep.com/api/v1/models?q=${encodeURIComponent(id)}&limit=5`, { headers, signal: AbortSignal.timeout(10000) });
      if (q.ok) {
        const rows = (await q.json()).data || [];
        payload = rows.find((m) => m.id === id) || rows[0] || null;
      }
    } catch {}
  }
  if (!payload) return { ok: false, error: 'not_found', model: id };
  const value = {
    ok: true, source: 'https://modelgrep.com/api/v1/models', fetchedAt: new Date().toISOString(),
    taskType: taskType || null,
    model: {
      id: payload.id, name: payload.name, maker: payload.maker,
      context_length: payload.context_length, max_output: payload.max_output,
      pricing: payload.pricing, performance: payload.performance,
      capabilities: payload.capabilities, benchmarks: payload.benchmarks,
      url: payload.url
    }
  };
  FEEDBACK_CACHE.set(id, { at: Date.now(), value });
  return value;
}

async function callTool(name, args) {
  if (name === 'model_feedback') return textResult(await modelgrepFeedback(args.model, args.taskType));
  if (name === 'jev_check_decision') {
    return textResult(await checkDecision({ task: args.task, decision: args.decision, candidates: args.candidates || [] }));
  }
  const caps = readSnapshot();
  if (!caps) return textResult({ error: 'capability snapshot missing', hint: 'Open the agent2mind dashboard or run Apply once so data/capabilities.json is generated.' }, true);
  const staleSeconds = age(caps);
  if (name === 'recommend_model') {
    const taskType = String(args.taskType || '');
    let rows = taskType && caps.recommendations ? caps.recommendations[taskType] : null;
    if (!rows) rows = recommendFromCapabilities(caps, { taskType, limit: args.limit });
    return textResult({ generatedAt: caps.generatedAt, staleSeconds, taskType: taskType || null, recommendations: rows.slice(0, Math.max(1, Math.min(20, Number(args.limit) || 5))) });
  }
  if (name === 'fleet_capabilities') {
    const taskType = String(args.taskType || '');
    const wanted = args.agent ? String(args.agent) : '';
    const projectName = args.project ? String(args.project) : '';
    const projects = Array.isArray(caps.projects) ? caps.projects : [];
    const project = projectName ? projects.find((p) => p.name === projectName) : null;
    if (projectName && !project) {
      return textResult({
        error: 'unknown project', project: projectName,
        knownProjects: projects.map((p) => p.name),
        ...(projects.length ? {} : { hint: 'snapshot has no project lanes yet; restart agent2mind.service to regenerate it' })
      }, true);
    }
    const lanes = new Map(((project && project.lanes) || []).map((l) => [l.agent, l]));
    let agents = (caps.agents || [])
      .filter((a) => !wanted || a.id === wanted)
      .filter((a) => !taskType || (a.tasks || []).includes(taskType))
      .map((a) => {
        const lane = lanes.get(a.id);
        return {
          ...a,
          // Project assignment is not machine support: false only means this
          // project has no lane for the agent, never that it cannot be dispatched.
          ...(project ? {
            assigned: !!lane,
            fleetLane: lane ? lane.lane : null,
            fleetModel: lane ? lane.model : null,
            usedHere: lane ? !!lane.usedHere : false
          } : {}),
          models: (a.models || []).filter((m) => args.includeUnavailable === true || m.available)
        };
      });
    if (project) agents.sort((a, b) => Number(b.assigned) - Number(a.assigned) || a.id.localeCompare(b.id));
    return textResult({
      generatedAt: caps.generatedAt, staleSeconds, taskType: taskType || null,
      ...(project
        ? { project: { name: project.name, hasFleet: project.hasFleet, updated: project.updated, lanes: project.lanes } }
        : { projects: projects.map((p) => ({ name: p.name, hasFleet: p.hasFleet, updated: p.updated, lanes: p.lanes.length })) }),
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
      serverInfo: { name: 'agent2mind-capabilities', version: '1.0.0' }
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
