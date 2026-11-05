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
      description: 'Read the current agent-by-model capability matrix. Call this before routing a task; do not rely on remembered model names or availability. Use taskType to narrow to the routing policy (core, ui, tests, docs, perf, api, tail, migration, research).',
      inputSchema: {
        type: 'object',
        properties: {
          taskType: { type: 'string', description: 'Routing task type, e.g. core, ui, docs.' },
          agent: { type: 'string', description: 'Only this agent id.' },
          includeUnavailable: { type: 'boolean', description: 'Include models the current scan marks unavailable.' }
        },
        additionalProperties: false
      }
    },
    {
      name: 'recommend_model',
      description: 'Recommend the best current agent/model pair for a task type, using readiness, dispatcher support, health, context and price. Re-run this after models are switched, disabled, added or removed; the snapshot is generated from live scan state.',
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
async function callTool(name, args) {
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
    let agents = (caps.agents || [])
      .filter((a) => !wanted || a.id === wanted)
      .filter((a) => !taskType || (a.tasks || []).includes(taskType))
      .map((a) => ({
        ...a,
        models: (a.models || []).filter((m) => args.includeUnavailable === true || m.available)
      }));
    return textResult({ generatedAt: caps.generatedAt, staleSeconds, taskType: taskType || null, agents });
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
