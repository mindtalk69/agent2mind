import { spawnSync } from 'node:child_process';
import { which } from './scan.mjs';
import { byId, EXCLUDED } from './agents.mjs';
import * as P from './paths.mjs';
import * as OR from './openrouter.mjs';
import { codebaseDigest } from './codebase.mjs';
import { buildCapacity } from './capacity.mjs';
import { recordModelUse } from './role-runtime.mjs';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const CONTROLLERS = {
  opus: { label: 'Opus 5.5', fallback: 'fable' },
  fable: { label: 'Fable', fallback: 'opus' }
};
export const DEFAULT_CONTROLLER = 'opus';

export function projectFacts(project, strategy, scan, { deep = false, capacity = null } = {}) {
  const cfg = strategy.projects[project.name] || {};
  const caps = capacity || buildCapacity({
    agents: scan.agents || [], strategy: strategy.agents || [], projects: scan.projects || [],
    openrouter: { credits: OR.creditsCache() }
  });
  const candidates = scan.agents
    // a plan row must name a model the CLI can switch to; vendor-locked agents whose
    // catalog is unknown (codebuddy) are dispatchable by hand but cannot be planned.
    .filter((a) => a.ready && a.dispatchable !== false && !EXCLUDED.has(a.id) && (a.models || []).length)
    .map((a) => {
      const def = byId(a.id) || {};
      return {
        id: a.id,
        lane: a.lane,
        models: (a.models || []).slice(0, 12),
        defaultModel: a.model.value || (a.models || [])[0] || '',
        effortFlag: def.effort || '',
        used: (project.agentsUsed || []).includes(a.id),
        capacity: caps[a.id] || null
      };
    });
  return {
    project: {
      name: project.name,
      stack: project.stack,
      dispatches: project.dispatches,
      lastDispatch: project.lastDispatch,
      agentsUsed: project.agentsUsed || [],
      failures: project.failures || {},
      hasSetupHook: !!project.hasSetupHook,
      hasFleet: !!project.hasFleet
    },
    policy: strategy.policy,
    selected: cfg.agents || [],
    lanes: cfg.lanes || {},
    candidates,
    ...(deep ? { codebase: codebaseDigest(project.dir) } : {})
  };
}

export function heuristicPlan(facts) {
  const byId = new Map(facts.candidates.map((c) => [c.id, c]));
  const pick = [];
  for (const id of facts.project.agentsUsed) if (byId.has(id) && !pick.includes(id)) pick.push(id);
  const stack = facts.project.stack;
  const preferred = stack === 'flutter' ? ['agy', 'codex', 'pi']
    : stack === 'python' ? ['pi', 'codex', 'muse']
      : stack === 'go' ? ['codex', 'pi', 'grok']
        : ['codex', 'opencode', 'pi'];
  for (const id of preferred) if (byId.has(id) && !pick.includes(id)) pick.push(id);
  for (const c of facts.candidates) if (!pick.includes(c.id)) pick.push(c.id);
  const agents = pick.slice(0, 3).map((id) => {
    const c = byId.get(id);
    const model = c.defaultModel || c.models[0] || '';
    return {
      id,
      model,
      fallback: c.models.filter((m) => m !== model).slice(0, 2),
      effort: c.effortFlag ? (c.used ? 'high' : 'medium') : '',
      reason: `${c.used ? 'has dispatch history in this project' : 'matches the project stack'}${c.capacity ? ` · ${c.capacity.status} · ${c.capacity.provider}` : ''}`
    };
  });
  return {
    source: 'heuristic',
    rationale: `Local fallback: ${stack} project with ${facts.project.dispatches} dispatches; chose ${agents.map((a) => a.id).join(', ')}.`,
    agents
  };
}

function promptFor(facts) {
  return `You are Claude, the controller of a coding-agent fleet. Decide which worker agents this project should use. Exclude hermes, jev and claude themselves: they coordinate, they are not project workers.

Project facts:
${JSON.stringify(facts, null, 2)}

Rules:
- Choose 1 to 3 agents from candidates only.
- Use a model from that candidate's "models" list; if empty, use defaultModel.
- Use effort only when effortFlag is non-empty; allowed: ${EFFORTS.join(', ')}.
- For each agent choose 0-2 fallback models from the same candidate list, after the primary model.
- Prefer agents with history in this project; consider stack, failures and lane.
- Consider each candidate's capacity: idle/busy, activeRuns, provider, tokenHeadroom, resetAt and credits. Prefer idle/high-headroom agents; do not invent a capacity value. If capacity is unknown, say so rather than treating it as idle.
- Return ONLY valid JSON, no markdown:
{"rationale":"one short paragraph","agents":[{"id":"codex","model":"...","fallback":["..."],"effort":"high","reason":"..."}]}`;
}

function extractJson(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(body.slice(start, end + 1)); } catch { return null; }
}

function runClaude(prompt, model) {
  const bin = which('claude');
  if (!bin) return null;
  const r = spawnSync(bin, ['-p', prompt, '--model', model, '--output-format', 'json', '--max-turns', '1'], {
    encoding: 'utf8',
    timeout: 90000,
    env: process.env,
    cwd: P.HOME
  });
  if (r.status !== 0 || !r.stdout) return null;
  let envelope = null;
  try { envelope = JSON.parse(r.stdout); } catch {}
  const text = envelope && (envelope.result || envelope.response || envelope.message)
    ? (envelope.result || envelope.response || envelope.message)
    : r.stdout;
  return extractJson(text);
}

export function normalizePlan(raw, facts, source = 'claude') {
  const allowed = new Map(facts.candidates.map((c) => [c.id, c]));
  const rows = Array.isArray(raw && raw.agents) ? raw.agents : [];
  const agents = [];
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !allowed.has(row.id) || agents.some((a) => a.id === row.id)) continue;
    const c = allowed.get(row.id);
    const model = typeof row.model === 'string' && c.models.includes(row.model) ? row.model : c.defaultModel;
    if (!model || /\s/.test(model)) continue;
    const effort = c.effortFlag && EFFORTS.includes(row.effort) ? row.effort : '';
    const asked = Array.isArray(row.fallback) ? row.fallback : c.models;
    const fallback = asked
      .filter((m) => typeof m === 'string' && m !== model && c.models.includes(m) && !/\s/.test(m))
      .filter((m, i, xs) => xs.indexOf(m) === i)
      .slice(0, 2);
    agents.push({
      id: c.id,
      model,
      fallback,
      effort,
      reason: typeof row.reason === 'string' ? row.reason.slice(0, 180) : ''
    });
    if (agents.length >= 3) break;
  }
  if (!agents.length) return null;
  return {
    source,
    rationale: typeof raw.rationale === 'string' ? raw.rationale.slice(0, 500) : '',
    agents
  };
}

async function runOpenRouter(prompt) {
  const auth = OR.keySource();
  if (!auth.key) return null;
  const models = [process.env.A2M_PLANNER_MODEL || 'openrouter/free', 'nvidia/nemotron-3-ultra-550b-a55b:free'];
  for (const model of models) {
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${auth.key}`,
          'content-type': 'application/json',
          'HTTP-Referer': 'https://mlk-server.tailabef2d.ts.net:8444/',
          'X-Title': 'agent2mind project controller'
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 900,
          messages: [
            { role: 'system', content: 'You are a strict JSON planner. Return only the JSON object requested.' },
            { role: 'user', content: prompt }
          ]
        }),
        signal: AbortSignal.timeout(60000)
      });
      if (!r.ok) continue;
      const j = await r.json();
      const content = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      const parsed = extractJson(content);
      if (parsed) return parsed;
    } catch {}
  }
  return null;
}

export async function planProject(project, strategy, scan, { controller = DEFAULT_CONTROLLER, deep = false } = {}) {
  const facts = projectFacts(project, strategy, scan, { deep });
  const prompt = promptFor(facts);
  const primary = CONTROLLERS[controller] ? controller : DEFAULT_CONTROLLER;
  const tried = [primary, CONTROLLERS[primary].fallback].filter((x, i, xs) => x && xs.indexOf(x) === i);
  const projectName = (project && (project.name || project.id)) || null;
  let claude = null;
  let used = primary;
  for (const model of tried) {
    const raw = runClaude(prompt, model);
    const normalized = raw ? normalizePlan(raw, facts, 'claude') : null;
    if (normalized) { claude = normalized; used = model; break; }
  }
  recordModelUse({ role: 'planner', project: projectName, configured: primary, actual: used, fallback: used !== primary, via: 'claude', detail: claude ? 'controller plan generated' : 'controller failed' });
  if (claude) return { plan: claude, facts, source: 'claude', controllerModel: used, controllerFallback: used !== primary };
  const rawFree = await runOpenRouter(prompt);
  const free = rawFree ? normalizePlan(rawFree, facts, 'openrouter') : null;
  const freeModel = process.env.A2M_PLANNER_MODEL || 'openrouter/free';
  recordModelUse({ role: 'planner', project: projectName, configured: freeModel, actual: free ? freeModel : 'heuristic', fallback: true, via: free ? 'openrouter' : 'heuristic', detail: free ? 'openrouter fallback plan' : 'heuristic last resort' });
  return {
    plan: free || heuristicPlan(facts), facts,
    source: free ? 'openrouter' : 'heuristic',
    controllerModel: used, controllerFallback: used !== primary
  };
}
