import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';

const PROVIDER = 'aa';
const KEY_NAME = 'aa.key';
const HERMES_ENV = (home) => path.join(home, '.hermes', '.env');
const HERMES_CONFIG = (home) => path.join(home, '.hermes', 'config.yaml');

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

export function maskKey(key) {
  const s = String(key || '');
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return s.slice(0, 4) + '…' + s.slice(-4);
}

function parseEnv(raw, name) {
  for (const line of String(raw || '').split('\n')) {
    const m = line.match(new RegExp('^\\s*(?:export\\s+)?' + name + '=(.*)$'));
    if (!m) continue;
    let value = m[1].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (value) return value;
  }
  return null;
}

export function aaKeyInfo({ home = P.HOME, stateDir = P.STATE_DIR, env = process.env } = {}) {
  const stateFile = path.join(stateDir, KEY_NAME);
  const hermesEnv = HERMES_ENV(home);
  let source = null;
  let key = null;
  if (env.AA_API_KEY) { key = env.AA_API_KEY; source = 'AA_API_KEY environment'; }
  else if (exists(stateFile)) { key = (read(stateFile) || '').trim(); source = stateFile; }
  else {
    const fromHermes = parseEnv(read(hermesEnv), 'AA_API_KEY');
    if (fromHermes) { key = fromHermes; source = hermesEnv; }
  }
  const config = read(HERMES_CONFIG(home)) || '';
  return {
    found: !!key,
    masked: key ? maskKey(key) : '',
    source,
    stateFile,
    hermesEnv,
    hermesConfig: HERMES_CONFIG(home),
    configHasAA: /^\s*artificial-analysis\s*:/m.test(config)
  };
}

export function readAaKey(opts = {}) {
  const info = aaKeyInfo(opts);
  if (!info.found) return null;
  if (info.source === 'AA_API_KEY environment') return process.env.AA_API_KEY;
  const raw = read(info.source);
  if (info.source.endsWith('.env')) return parseEnv(raw, 'AA_API_KEY');
  return (raw || '').trim() || null;
}

// Keep the profile's .env usable by Hermes while the vault owns the value.
export function syncHermesEnv(key, { home = P.HOME } = {}) {
  const file = HERMES_ENV(home);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const current = read(file);
  const kept = String(current || '').split('\n').filter((line) => !/^\s*(?:export\s+)?AA_API_KEY=/.test(line));
  const next = kept.join('\n').replace(/\s+$/, '') + (kept.some((l) => l.trim()) ? '\n' : '') + `AA_API_KEY=${key}\n`;
  if (current === next) return { file, changed: false };
  const backup = backupFile(file);
  fs.writeFileSync(file, next, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { file, changed: true, backup };
}

export async function testAaKey(key) {
  const value = String(key || '').trim();
  if (!value) return { ok: false, error: 'key is required' };
  let res;
  try {
    res = await fetch('https://mcp.artificialanalysis.ai/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'x-api-key': value
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'agent2mind', version: '1' } }
      }),
      signal: AbortSignal.timeout(15000)
    });
  } catch (e) {
    return { ok: false, error: 'api_unreachable', detail: String((e && e.message) || e) };
  }
  let body = null;
  try { body = await res.json(); } catch {}
  if (!res.ok) return { ok: false, error: 'http_' + res.status, detail: body };
  const server = body && body.result && body.result.serverInfo && body.result.serverInfo.name;
  if (server !== 'artificial-analysis') return { ok: false, error: 'unexpected_server', detail: body };
  return { ok: true, server, version: body.result.serverInfo.version || null };
}

export function saveAaKey(raw, { home = P.HOME, stateDir = P.STATE_DIR } = {}) {
  const key = String(raw || '').trim();
  if (!key) throw new Error('key is required');
  if (key.length < 16 || key.length > 200 || !/^[A-Za-z0-9._-]+$/.test(key)) throw new Error('that does not look like an Artificial Analysis key');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const file = path.join(stateDir, KEY_NAME);
  const backup = backupFile(file);
  fs.writeFileSync(file, key + '\n', { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  const sync = syncHermesEnv(key, { home });
  return { ...aaKeyInfo({ home, stateDir }), backup, sync };
}

export function removeAaKey({ home = P.HOME, stateDir = P.STATE_DIR } = {}) {
  const file = path.join(stateDir, KEY_NAME);
  let removed = false;
  try { fs.unlinkSync(file); removed = true; } catch {}
  const envFile = HERMES_ENV(home);
  const current = read(envFile);
  if (current && /^\s*(?:export\s+)?AA_API_KEY=/m.test(current)) {
    const backup = backupFile(envFile);
    const next = current.split('\n').filter((line) => !/^\s*(?:export\s+)?AA_API_KEY=/.test(line)).join('\n').replace(/\s+$/, '') + '\n';
    fs.writeFileSync(envFile, next, { mode: 0o600 });
    fs.chmodSync(envFile, 0o600);
    return { removed, envBackup: backup, ...aaKeyInfo({ home, stateDir }) };
  }
  return { removed, ...aaKeyInfo({ home, stateDir }) };
}
