import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { discoverAgyModels } from './agy.mjs';
import { CODEX_AUXILIARY_MODELS } from './fleet-audit.mjs';

const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const uniq = (xs) => [...new Set(xs.filter(Boolean))];
const CODEX_MODELS_CACHE = path.join(P.HOME, '.codex', 'models_cache.json');

export function parseCodexModels(j) {
  const rows = Array.isArray(j?.models) ? j.models : [];
  const ids = rows.filter((m) => m && m.visibility !== 'hide' && m.slug).map((m) => m.slug);
  return uniq(ids.length ? ids : ['gpt-6.1-sol']);
}

export function parseCodexRunnableModels(j) {
  const rows = Array.isArray(j?.models) ? j.models : [];
  return rows
    .filter((m) => m?.visibility === 'hide' && m.supported_in_api !== false &&
      m.slug && !CODEX_AUXILIARY_MODELS.includes(m.slug))
    .map((m) => m.slug);
}

export function parseGrokModels(j) {
  const rows = j?.models && typeof j.models === 'object' ? Object.entries(j.models) : [];
  const ids = rows.filter(([, v]) => v && v.info && v.info.hidden !== true && v.info.supported_in_api !== false).map(([id]) => id);
  return uniq(ids.length ? ids : ['grok-4.6', 'grok-4.5']);
}

export function codexModels() {
  return parseCodexModels(readJson(CODEX_MODELS_CACHE));
}

export function codexRunnableModels() {
  return parseCodexRunnableModels(readJson(CODEX_MODELS_CACHE));
}

export function grokModels() {
  return parseGrokModels(readJson(path.join(P.HOME, '.grok', 'models_cache.json')));
}

export function agyModels() {
  return discoverAgyModels().models;
}

// Muse has no model-list subcommand; these are the catalog ids used by the
// installed plan/strategy. Keep the current strategy model first.
export function museModels() {
  return ['muse-wonder-1.0', 'muse-spark-1.3', 'muse-spark-1.2'];
}

// MiniMax Code has no model-list subcommand before login/configuration; this is
// the native default its installer writes into a fresh config.yaml.
export function minimaxCodeModels() {
  return ['minimax/MiniMax-M3.1-Flash'];
}

// dsh has no `models` subcommand; its DeepSeek account plugin starts from the
// built-in catalog and refreshes it from the account listing at runtime.
// The scan reports the first entry as the default because dsh exposes no model setting it can read.
export function dshModels() {
  return ['deepseek-flash', 'deepseek-v4-pro'];
}

// Models the CLI can actually switch to from the signed-in paid account.
export function providerModels(id) {
  if (id === 'codex') return codexModels();
  if (id === 'agy') return agyModels();
  if (id === 'dsh') return dshModels();
  if (id === 'grok') return grokModels();
  if (id === 'muse') return museModels();
  if (id === 'minimax-code') return minimaxCodeModels();
  return [];
}
