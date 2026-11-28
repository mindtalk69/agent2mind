import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';

// `agy models` prints tab-delimited `<id>\t<display name>` records on stdout
// after some progress chatter; stderr is language-server log noise. This is the
// account-aware inventory, so a Google AI plan's model set comes from the CLI
// itself rather than a hardcoded guess.
export const FALLBACK = [
  'gemini-3.7-flash-high',
  'gemini-3.7-flash-medium',
  'gemini-3.7-flash-low',
  'gemini-3.6-flash-high',
  'gemini-3.6-flash-medium',
  'gemini-3.6-flash-low',
  'gemini-3.1-pro-high',
  'gemini-3.1-pro-low',
  'claude-sonnet-4-6',
  'claude-opus-4-6-thinking',
  'gpt-oss-120b-medium'
];

function findAgy() {
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean).map((e) => e.toLowerCase())
    : [''];
  const dirs = [
    ...(process.env.PATH || '').split(path.delimiter),
    path.join(P.HOME, '.local', 'bin'),
    '/usr/local/bin', '/usr/bin'
  ];
  for (const d of dirs) {
    if (!d) continue;
    for (const ext of exts) {
      const f = path.join(d, 'agy' + ext);
      try { if (fs.statSync(f).isFile()) return f; } catch {}
    }
  }
  return null;
}

export function parseAgyModelsOutput(stdout) {
  const out = [];
  for (const line of String(stdout || '').split('\n')) {
    if (!line.includes('\t')) continue;
    const id = line.split('\t')[0].trim();
    if (!id || /\s/.test(id)) continue;
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

let cache = { at: 0, models: [], source: 'none' };

export function discoverAgyModels({ force = false, bin = null } = {}) {
  const ttl = cache.source === 'live' ? 10 * 60 * 1000 : 60 * 1000;
  if (!force && cache.at && Date.now() - cache.at < ttl) return cache;
  const exe = bin || findAgy();
  if (!exe) {
    cache = { at: Date.now(), models: FALLBACK, source: 'fallback' };
    return cache;
  }
  const r = spawnSync(exe, ['models'], {
    encoding: 'utf8',
    timeout: 5000,
    env: process.env,
    cwd: P.HOME,
    stdio: ['ignore', 'pipe', 'ignore']
  });
  const models = parseAgyModelsOutput(r.stdout || '');
  cache = models.length
    ? { at: Date.now(), models, source: 'live' }
    : { at: Date.now(), models: FALLBACK, source: 'fallback' };
  return cache;
}
