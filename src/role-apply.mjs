// Route a role's provider/model to its real config target, with backup and
// drift readback. File-backed targets (orchestrator, hermes) are implemented
// here; runtime/env targets (jev-decision, ms-decision, reviewer) are read from
// the assessor/plan layer and are wired in role-runtime.mjs (see S6).

import fs from 'node:fs';
import path from 'node:path';
import { backupFile } from './backup.mjs';
import { shellQuote } from './sweeps.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const claudeSettingsPath = (home) => path.join(home, '.claude', 'settings.json');
const hermesConfigPath = (home) => path.join(home, '.hermes', 'config.yaml');
const claudeFallbackIds = (fallback) =>
  fallback.map((f) => (typeof f === 'string' ? f : f && f.model)).filter(Boolean).map(String);

// ---- orchestrator: ~/.claude/settings.json (JSON, owner-only) ----------------
export function readClaudeModel(home) {
  const file = claudeSettingsPath(home);
  const raw = read(file);
  if (!raw) return { ok: false, error: 'settings.json unreadable', path: file };
  let j;
  try { j = JSON.parse(raw); } catch { return { ok: false, error: 'settings.json is not valid JSON', path: file }; }
  return { ok: true, path: file, model: j.model ?? null, effort: j.effortLevel ?? null,
    fallback: Array.isArray(j.fallbackModel) ? j.fallbackModel : [] };
}

export function writeClaudeModel(model, opts = {}) {
  return writeClaudeRole({ model }, opts);
}

// Writes only model, effortLevel and fallbackModel (Claude Code settings keys, R0). effort
// null/undefined leaves effortLevel alone: Claude Code's /effort also persists it. fallback is
// owned by Settings: a list replaces fallbackModel, an empty list removes it, undefined keeps it.
// Fallbacks must be Anthropic models (Claude Code runs Anthropic models only).
function claudeRoleUpdate({ model, effort, fallback }, file, explicitFile) {
  let raw = null;
  if (explicitFile) {
    try { raw = fs.readFileSync(file, 'utf8'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  } else raw = read(file);
  let j = {};
  if (raw || (explicitFile && raw !== null)) {
    try { j = JSON.parse(raw); } catch { return { ok: false, error: 'settings.json is not valid JSON', path: file }; }
  }
  if (explicitFile && (!j || typeof j !== 'object' || Array.isArray(j))) {
    return { ok: false, error: 'settings.json must contain a JSON object', path: file };
  }
  if (Array.isArray(fallback)) {
    const foreign = fallback.filter((f) => f && typeof f === 'object' && f.provider && f.provider !== 'anthropic');
    if (foreign.length) return { ok: false, error: `Claude Code runs Anthropic models only (fallback ${foreign.map((f) => `${f.provider}:${f.model}`).join(', ')})`, path: file };
  }
  const before = j.model ?? null;
  if (model != null) j.model = String(model);
  if (effort != null && effort !== '') j.effortLevel = String(effort);
  if (Array.isArray(fallback)) {
    const ids = claudeFallbackIds(fallback);
    if (ids.length) j.fallbackModel = ids; else delete j.fallbackModel;
  }
  const next = JSON.stringify(j, null, 2) + '\n';
  return { ok: true, path: file, before, after: j.model ?? null, effort: j.effortLevel ?? null,
    fallback: j.fallbackModel || [], raw, next };
}

function replaceClaudeSettings(file, next, backup, expected) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, next, { mode: 0o600 });
  try {
    if (backup) backupFile(file);
    if (expected !== undefined) {
      checkProjectClaudeSettings(file);
      if (fs.readFileSync(file, 'utf8') !== expected) throw new Error('project settings changed before clearing owner');
    }
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* preserve the write error */ }
    throw e;
  }
}

export function writeClaudeRole(role = {}, { home, backup = true, file } = {}) {
  const explicitFile = file !== undefined;
  file ??= claudeSettingsPath(home);
  const { raw, next, ...result } = claudeRoleUpdate(role, file, explicitFile);
  if (!result.ok) return result;
  let backedUp = null;
  if (!explicitFile || next !== raw) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const backupExisting = backup && (explicitFile ? raw !== null : Boolean(raw));
    replaceClaudeSettings(file, next, backupExisting);
    if (backupExisting) backedUp = true;
  }
  return { ...result, backup: backedUp };
}

function checkProjectClaudeSettings(file) {
  const dir = path.dirname(file);
  if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(`project settings directory is a symlink: ${dir}`);
  }
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error(`project settings must be a regular file: ${file}`);
}

export function projectOwnerDrift(projectDir, profile) {
  if (profile?.agent !== 'claude') return false;
  try {
    const file = claudeSettingsPath(projectDir);
    checkProjectClaudeSettings(file);
    const { model, reasoningEffort, fallback } = profile;
    const { ok, raw, next } = claudeRoleUpdate({ model, effort: reasoningEffort, fallback }, file, true);
    return !ok || next !== raw;
  } catch {
    // Keep a reconcile entry so Apply can report a settings read error.
    return true;
  }
}

export function applyProjectOwner(projectDir, owner, { backup = true } = {}) {
  let file;
  try {
    const { agent, model, reasoningEffort, fallback } = owner;
    if (agent !== 'claude') return { ok: true, skipped: 'launch-flag', agent };

    file = claudeSettingsPath(projectDir);
    checkProjectClaudeSettings(file);
    return writeClaudeRole({ model, effort: reasoningEffort, fallback }, { file, backup });
  } catch (e) {
    return { ok: false, error: e.message, path: file };
  }
}

function projectOwnerClearUpdate(file, { model, reasoningEffort, fallback }) {
  checkProjectClaudeSettings(file);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return { removed: [] }; throw e; }

  let settings;
  try { settings = JSON.parse(raw); }
  catch { throw new Error('settings.json is not valid JSON'); }
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('settings.json must contain a JSON object');
  }

  const removed = [];
  if (model != null && settings.model === String(model)) removed.push('model');
  if (reasoningEffort != null && reasoningEffort !== '' && settings.effortLevel === String(reasoningEffort)) {
    removed.push('effortLevel');
  }
  const ids = Array.isArray(fallback) ? claudeFallbackIds(fallback) : [];
  if (ids.length && Array.isArray(settings.fallbackModel) && settings.fallbackModel.length === ids.length &&
      ids.every((id, index) => id === settings.fallbackModel[index])) {
    removed.push('fallbackModel');
  }
  return { raw, settings, removed };
}

export function projectOwnerClearDrift(projectDir, profile) {
  if (profile?.agent !== 'claude') return false;
  try {
    return projectOwnerClearUpdate(claudeSettingsPath(projectDir), profile).removed.length > 0;
  } catch {
    return false;
  }
}

export function clearProjectOwner(projectDir, profile, { backup = true } = {}) {
  let file;
  try {
    if (profile?.agent !== 'claude') return { ok: true, removed: [] };
    file = claudeSettingsPath(projectDir);
    const { raw, settings, removed } = projectOwnerClearUpdate(file, profile);
    if (removed.length) {
      for (const key of removed) delete settings[key];
      replaceClaudeSettings(file, JSON.stringify(settings, null, 2) + '\n', backup, raw);
    }
    return { ok: true, removed };
  } catch (e) {
    return { ok: false, removed: [], error: e.message, path: file };
  }
}

export function orchestratorLaunchCommand({ agent, model }, dir) {
  const flags = { claude: '', codex: '-m', agy: '--model' };
  if (!Object.hasOwn(flags, agent)) throw new Error(`unsupported orchestrator agent "${agent}"`);
  const flag = flags[agent];
  if (flag && !model) throw new Error(`orchestrator agent "${agent}" requires a model`);
  return `cd ${shellQuote(dir)} && A2M_ORCHESTRATOR_AGENT=${agent} ${agent}${flag ? ` ${flag} ${shellQuote(model)}` : ''}`;
}

// ---- hermes: ~/.hermes/config.yaml (line-based, owner-only) ------------------
// Registry provider ids that are also Hermes provider plugin names (verified in
// ~/.hermes/hermes-agent/plugins/model-providers). A fallback on any other provider is refused
// rather than written under a name Hermes may not know.
export const HERMES_PROVIDERS = Object.freeze(['openrouter', 'deepseek', 'anthropic', 'gemini']);
// Every value written into the YAML is a plain id: no quotes, spaces, '#' or newlines.
const SAFE_VALUE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/;
// A top-level mapping key: any column-0 line that is not blank, a comment or a list dash
// (covers quoted and digit-initial keys, RV1 r2 S3).
const isTop = (line) => /^[^\s#-]/.test(line);

export function readHermesModel(home) {
  const file = hermesConfigPath(home);
  const raw = read(file);
  if (!raw) return { ok: false, error: 'config.yaml unreadable', path: file };
  let block = null, model = null, provider = null, effort = null;
  const fallback = [];
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    if (isTop(line)) { block = (line.match(/^([A-Za-z_]+):\s*$/) || [])[1] || null; continue; }
    const v = (re) => { const m = line.match(re); return m ? m[1] : null; };
    if (block === 'model') {
      model = v(/^\s+default:\s*["']?([^"'\s#]+)/) ?? model;
      provider = v(/^\s+provider:\s*["']?([^"'\s#]+)/) ?? provider;
    } else if (block === 'agent') {
      effort = v(/^  reasoning_effort:\s*["']?([^"'\s#]+)/) ?? effort;
    } else if (block === 'fallback_providers') {
      const p = v(/^\s+-\s+provider:\s*["']?([^"'\s#]+)/);
      if (p) fallback.push({ provider: p, model: null });
      const m = v(/^\s+model:\s*["']?([^"'\s#]+)/);
      if (m && fallback.length) fallback[fallback.length - 1].model = m;
    }
  }
  return { ok: true, path: file, model, provider, effort, fallback };
}

// Writes model.default/model.provider, agent.reasoning_effort and the top-level fallback_providers
// list; nothing else. effort null/undefined leaves reasoning_effort alone (Hermes clamps it per
// model); a fallback list replaces fallback_providers, an empty list removes it, undefined keeps it.
export function writeHermesModel({ provider, model, effort, fallback } = {}, { home, backup = true } = {}) {
  const file = hermesConfigPath(home);
  const raw = read(file);
  if (!raw) return { ok: false, error: 'config.yaml unreadable', path: file };
  const fb = Array.isArray(fallback) ? fallback.map((f) => (typeof f === 'string' ? { provider, model: f } : f)) : null;
  if (fb && fb.some((f) => !f || typeof f !== 'object' || !f.model)) return { ok: false, error: 'every fallback entry needs a model', path: file };
  const values = [model, provider, effort, ...(fb || []).flatMap((f) => [f && f.provider, f && f.model])].filter((x) => x != null && x !== '');
  const unsafe = values.find((x) => !SAFE_VALUE.test(String(x)));
  if (unsafe !== undefined) return { ok: false, error: `refusing to write ${JSON.stringify(String(unsafe))} into config.yaml`, path: file };
  const foreign = (fb || []).filter((f) => !HERMES_PROVIDERS.includes(f.provider));
  if (foreign.length) return { ok: false, error: `Hermes fallback provider not verified: ${foreign.map((f) => f.provider).join(', ')} (verified: ${HERMES_PROVIDERS.join(', ')})`, path: file };

  let block = null, changed = 0, effortSet = false, inFallback = false;
  let held = []; // blank / column-0 comment lines met inside the replaced block
  const lines = raw.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const out = [];
  for (const line of lines) {
    if (isTop(line)) {
      out.push(...held); held = [];
      inFallback = false;
      if (effort && block === 'agent' && !effortSet) { out.push(`  reasoning_effort: "${effort}"`); effortSet = true; changed++; }
      block = (line.match(/^([A-Za-z_]+):/) || [])[1] || null;
      if (block === 'fallback_providers' && fb) { inFallback = true; continue; } // dropped; re-added below
      out.push(line);
      continue;
    }
    // The replaced block runs to the next top-level key. Its list lines (indented or '-') are
    // dropped; blank and column-0 comment lines are held: dropped if more list lines follow
    // (they sat inside the list), kept if the next key follows (a banner between keys).
    if (inFallback) {
      if (/^(\s+\S|-)/.test(line)) { held = []; continue; }
      held.push(line); continue;
    }
    if (block === 'model' && model && /^\s+default:\s*/.test(line)) { changed++; out.push(line.replace(/^(\s+default:\s*).*$/, `$1"${model}"`)); continue; }
    if (block === 'model' && provider && /^\s+provider:\s*/.test(line)) { changed++; out.push(line.replace(/^(\s+provider:\s*).*$/, `$1"${provider}"`)); continue; }
    if (block === 'agent' && effort && /^  reasoning_effort:/.test(line)) {
      if (!/^  reasoning_effort:\s*["']?[^"'\s#]+["']?\s*(#.*)?$/.test(line)) return { ok: false, error: 'agent.reasoning_effort uses the dict form; edit it by hand', path: file };
      effortSet = true; changed++; out.push(`  reasoning_effort: "${effort}"`); continue;
    }
    out.push(line);
  }
  out.push(...held);
  if (effort && block === 'agent' && !effortSet) { out.push(`  reasoning_effort: "${effort}"`); effortSet = true; changed++; }
  if (effort && !effortSet) return { ok: false, error: 'config.yaml has no agent: block for reasoning_effort', path: file };
  if (fb && fb.length) {
    out.push('fallback_providers:');
    for (const f of fb) out.push(`  - provider: "${f.provider}"`, `    model: "${f.model}"`);
    changed++;
  }
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, out.join('\n') + '\n', { mode: 0o600 });
  if (backup) backupFile(file);
  fs.renameSync(tmp, file);
  return { ok: true, path: file, changed };
}

// ---- dispatcher ---------------------------------------------------------------
export function readRole(roleId, { home = process.env.HOME } = {}) {
  if (roleId === 'orchestrator') return readClaudeModel(home);
  if (roleId === 'hermes') return readHermesModel(home);
  return { ok: false, error: `role ${roleId} has no file target (runtime/env target)`, roleId };
}

export function applyRole(roleId, cfg, { home = process.env.HOME, backup = true } = {}) {
  if (roleId === 'orchestrator') return writeClaudeRole({ model: cfg.model, effort: cfg.reasoningEffort, fallback: cfg.fallback }, { home, backup });
  if (roleId === 'hermes') return writeHermesModel({ provider: cfg.provider, model: cfg.model, effort: cfg.reasoningEffort, fallback: cfg.fallback }, { home, backup });
  return { ok: false, error: `role ${roleId} has no file target (runtime/env target)`, roleId };
}
