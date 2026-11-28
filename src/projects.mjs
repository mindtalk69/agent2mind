import { scanAll } from './scan.mjs';

const clone = (s) => JSON.parse(JSON.stringify(s || {}));
const arr = (v) => Array.isArray(v) ? v : [];

// Update one or more project agent lists in a strategy object. Pure: the caller
// saves the returned strategy only after every project passed validation.
export function assignProjectAgents(strategy, { projects = [], agent = '', action = 'assign', model = '', scan } = {}) {
  const names = [...new Set(arr(projects).map((p) => String(p)).filter(Boolean))];
  const id = String(agent || '').trim();
  const errors = [];
  const warnings = [];
  if (!names.length) errors.push('select at least one project');
  if (!id) errors.push('select an agent');
  if (errors.length) return { ok: false, strategy, updated: [], errors };

  const machine = scan || scanAll();
  const projectNames = new Set((machine.projects || []).map((p) => p.name));
  const known = (machine.agents || []).find((a) => a.id === id);
  const unknownProjects = names.filter((n) => !projectNames.has(n));
  if (unknownProjects.length) errors.push('unknown project(s): ' + unknownProjects.join(', '));
  if (!known && action !== 'remove') errors.push(`agent "${id}" is not registered in data/agents.json`);
  if (known && action !== 'remove') {
    if (!known.ready) errors.push(`${id} is not ready: ${known.bin} is not on PATH`);
    if (known.dispatchable === false) warnings.push(`${id} is not dispatchable with the shared dispatcher; set runtime.dispatcher to a private copy that has a branch`);
    if (model && arr(known.advertised || known.models).length && !arr(known.advertised || known.models).includes(model)) errors.push(`${id} does not advertise model "${model}"`);
  }
  if (action !== 'assign' && action !== 'remove') errors.push(`unknown action "${action}"`);
  if (errors.length) return { ok: false, strategy, updated: [], errors, warnings };

  const next = clone(strategy);
  next.projects = next.projects || {};
  const global = arr(next.agents).find((a) => a.id === id);
  for (const name of names) {
    const cfg = next.projects[name] || { apply: false, agents: [] };
    const agents = arr(cfg.agents);
    // fleet.json is the assignment source (PRD T12): Apply keeps every lane it already has
    // unless the operator removed it here, so a removal is recorded explicitly.
    const removed = arr(cfg.removed).filter((a) => a !== id);
    if (action === 'remove') {
      cfg.agents = agents.filter((a) => a !== id);
      cfg.removed = [...removed, id];
      if (cfg.lanes && Object.prototype.hasOwnProperty.call(cfg.lanes, id)) {
        delete cfg.lanes[id];
      }
    } else {
      if (removed.length) cfg.removed = removed; else delete cfg.removed;
      cfg.agents = [...new Set([...agents, id])];
      if (model || (global && global.model)) {
        cfg.lanes = cfg.lanes || {};
        cfg.lanes[id] = { ...(cfg.lanes[id] || {}), model: model || global.model };
      }
    }
    next.projects[name] = cfg;
  }
  // An agent whose model lives in its own config file (goose on Azure/Foundry) runs one
  // model for every project. The project pin then has to become the agent's model too,
  // or Apply would rewrite the config back to the old one; `agentConfig` tells the caller
  // to write that config now.
  let agentConfig = null;
  if (action === 'assign' && model && known && known.configManaged && global) {
    agentConfig = id; // rewrite even when unchanged: it also repairs a drifted config
  }
  if (agentConfig && global.model !== model) {
    global.model = model;
    const others = Object.entries(next.projects)
      .filter(([n, c]) => !names.includes(n) && arr(c.agents).includes(id) && c.lanes && c.lanes[id] && c.lanes[id].model && c.lanes[id].model !== model)
      .map(([n]) => n);
    warnings.push(`${id} reads one model from ${known.configFile || 'its config file'}; it now runs ${model} for every project` +
      (others.length ? ` (still pinned to another model: ${others.join(', ')})` : ''));
  }
  return { ok: true, strategy: next, updated: names, errors: [], warnings, agentConfig };
}
