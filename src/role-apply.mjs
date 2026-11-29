// Route a role's provider/model to its real config target, with backup and
// drift readback. File-backed targets (orchestrator, hermes) are implemented
// here; runtime/env targets (jev-decision, ms-decision, reviewer) are read from
// the assessor/plan layer and are wired in role-runtime.mjs (see S6).

import fs from 'node:fs';
import path from 'node:path';
import { backupFile } from './backup.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const claudeSettingsPath = (home) => path.join(home, '.claude', 'settings.json');
const hermesConfigPath = (home) => path.join(home, '.hermes', 'config.yaml');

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
export function writeClaudeRole({ model, effort, fallback } = {}, { home, backup = true } = {}) {
  const file = claudeSettingsPath(home);
  const raw = read(file);
  let j = {};
  if (raw) { try { j = JSON.parse(raw); } catch { return { ok: false, error: 'settings.json is not valid JSON', path: file }; } }
  if (Array.isArray(fallback)) {
    const foreign = fallback.filter((f) => f && typeof f === 'object' && f.provider && f.provider !== 'anthropic');
    if (foreign.length) return { ok: false, error: `Claude Code runs Anthropic models only (fallback ${foreign.map((f) => `${f.provider}:${f.model}`).join(', ')})`, path: file };
  }
  const before = j.model ?? null;
  if (model != null) j.model = String(model);
  if (effort != null && effort !== '') j.effortLevel = String(effort);
  if (Array.isArray(fallback)) {
    const ids = fallback.map((f) => (typeof f === 'string' ? f : f && f.model)).filter(Boolean).map(String);
    if (ids.length) j.fallbackModel = ids; else delete j.fallbackModel;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + '\n', { mode: 0o600 });
  if (backup && raw) backupFile(file);
  fs.renameSync(tmp, file);
  return { ok: true, path: file, before, after: j.model ?? null, effort: j.effortLevel ?? null,
    fallback: j.fallbackModel || [], backup: backup && raw ? true : null };
}

// ---- hermes: ~/.hermes/config.yaml (line-based, owner-only) ------------------
export function readHermesModel(home) {
  const file = hermesConfigPath(home);
  const raw = read(file);
  if (!raw) return { ok: false, error: 'config.yaml unreadable', path: file };
  let inModel = false, model = null, provider = null;
  for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
    if (/^model:\s*$/.test(line)) { inModel = true; continue; }
    if (inModel && /^[A-Za-z_]/.test(line)) break; // next top-level key
    if (!inModel) continue;
    const d = line.match(/^\s+default:\s*["']?([^"'\s#]+)/);
    if (d) model = d[1];
    const p = line.match(/^\s+provider:\s*["']?([^"'\s#]+)/);
    if (p) provider = p[1];
  }
  return { ok: true, path: file, model, provider };
}

export function writeHermesModel({ provider, model }, { home, backup = true } = {}) {
  const file = hermesConfigPath(home);
  const raw = read(file);
  if (!raw) return { ok: false, error: 'config.yaml unreadable', path: file };
  let inModel = false, changed = 0;
  const out = raw.replace(/\r\n/g, '\n').split('\n').map((line) => {
    if (/^model:\s*$/.test(line)) { inModel = true; return line; }
    if (inModel && /^[A-Za-z_]/.test(line)) { inModel = false; return line; }
    if (!inModel) return line;
    if (model && /^\s+default:\s*/.test(line)) { changed++; return line.replace(/^(\s+default:\s*).*$/, `$1"${model}"`); }
    if (provider && /^\s+provider:\s*/.test(line)) { changed++; return line.replace(/^(\s+provider:\s*).*$/, `$1"${provider}"`); }
    return line;
  });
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
  if (roleId === 'hermes') return writeHermesModel({ provider: cfg.provider, model: cfg.model }, { home, backup });
  return { ok: false, error: `role ${roleId} has no file target (runtime/env target)`, roleId };
}
