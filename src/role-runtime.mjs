// Runtime model-usage and fallback-transition logging. Every role's model use is
// appended as one JSON line: configured vs actual model, whether a fallback
// occurred, and the path (via) that produced it. The log is append-only and
// lives in the state dir (never in the repo, never holding secrets).

import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';

export const modelUsageFile = () => process.env.AGENT2MIND_MODEL_USAGE || path.join(P.STATE_DIR, 'model-usage.jsonl');

export function recordModelUse(entry = {}, { file = modelUsageFile() } = {}) {
  const line = JSON.stringify({
    at: entry.at || new Date().toISOString(),
    role: entry.role || null,
    project: entry.project || null,
    taskId: entry.taskId || null,
    configured: entry.configured || null,
    actual: entry.actual || null,
    fallback: entry.fallback === true,
    via: entry.via || null,
    detail: typeof entry.detail === 'string' ? entry.detail.slice(0, 500) : null
  }) + '\n';
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, line, { mode: 0o600 });
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

export function readModelUse({ file = modelUsageFile(), limit = 200 } = {}) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    return raw.trim().split('\n').filter(Boolean).slice(-limit)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}
