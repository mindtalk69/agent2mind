import fs from 'node:fs';

const KEY_FILE = process.env.JEV_KEY_FILE || '/etc/jev/api-key';

function readKey() {
  if (process.env.TYPESAFE_API_KEY) return process.env.TYPESAFE_API_KEY.trim();
  try { return fs.readFileSync(KEY_FILE, 'utf8').trim(); } catch { return null; }
}

// Independent probability check for a routing decision. This is deliberately
// separate from gate-push: that binary scores a git diff against a brief, not
// an arbitrary "which agent/model should take this task" decision.
export async function checkDecision({ task, decision, candidates = [] } = {}) {
  if (!task || !decision) return { ok: false, error: 'task and decision are required' };
  const key = readKey();
  if (!key) return { ok: false, error: 'no_api_key', hint: 'Set TYPESAFE_API_KEY in the Hermes MCP environment or make JEV_KEY_FILE readable.' };
  const payload = {
    model: 'jev-latest',
    state: {
      task: String(task).slice(0, 20000),
      decision: String(decision).slice(0, 10000),
      candidates: Array.isArray(candidates) ? candidates.slice(0, 20) : []
    },
    questions: {
      best: {
        type: 'score',
        instructions: 'Which candidate agent/model is the best fit for this task, given capability, readiness, health, context and cost?',
        criteria: ['wrong', 'risky', 'plausible', 'best']
      },
      safe: {
        type: 'noul',
        instructions: 'Is this decision within the current capability and routing policy, with no unsupported or unavailable worker?'
      }
    }
  };
  let res;
  try {
    res = await fetch('https://api.typesafe.ai/v1/systemone', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60000)
    });
  } catch (e) { return { ok: false, error: 'api_error', detail: String((e && e.message) || e) }; }
  let body;
  try { body = await res.json(); } catch { return { ok: false, error: 'bad_response', status: res.status }; }
  if (!res.ok) return { ok: false, error: 'api_error', status: res.status, detail: body };
  const a = body.answers || {};
  const best = a.best || {};
  const probs = best.probabilities || {};
  const top = Object.entries(probs).sort((x, y) => Number(y[1]) - Number(x[1]))[0] || [null, null];
  const level = best.legend?.[top[0]] || top[0] || null;
  const confidence = Number.isFinite(Number(best.confidence)) ? Number(best.confidence) : null;
  const inScope = a.safe && Number.isFinite(Number(a.safe.noul)) ? Number(a.safe.noul) : null;
  const verdict = confidence != null && confidence >= 0.6
    && inScope != null && inScope >= 0.7
    && (level === 'best' || level === 'plausible')
    ? 'accept' : 'escalate';
  return {
    ok: true,
    verdict,
    level,
    probability: top[1] ?? null,
    confidence,
    inScope,
    reasons: verdict === 'accept' ? ['JEV probability and scope checks pass'] : ['JEV confidence/scope/criteria require review'],
    usage: body.usage || null
  };
}
