import { HEADLESS } from './headless.mjs';

const MCP = 'https://mcp.context7.com/mcp';
const CACHE = new Map();
const TTL = 10 * 60 * 1000;

function textFrom(result) {
  const content = result && result.result && result.result.content;
  if (!Array.isArray(content)) return '';
  return content.filter((c) => c && c.type === 'text').map((c) => c.text).join('\n');
}
async function mcpCall(name, args, { timeoutMs = 9000 } = {}) {
  const r = await fetch(MCP, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) throw new Error(`Context7 HTTP ${r.status}`);
  const raw = await r.text();
  if (r.headers.get('content-type')?.includes('application/json')) {
    const j = JSON.parse(raw);
    if (j.error) throw new Error(j.error.message || 'Context7 error');
    return j;
  }
  for (const line of raw.split('\n')) {
    if (!line.startsWith('data: ')) continue;
    const j = JSON.parse(line.slice(6));
    if (j.error) throw new Error(j.error.message || 'Context7 error');
    return j;
  }
  throw new Error('Context7 returned no data');
}

function libraryIds(text) {
  const out = [];
  const blocks = String(text || '').split(/\n-{2,}\n|(?=^- Title:)/m);
  for (const b of blocks) {
    const id = (b.match(/Context7-compatible library ID:\s*(\/\S+)/) || [])[1];
    const title = (b.match(/Title:\s*(.+)/) || [])[1];
    const desc = (b.match(/Description:\s*(.+)/) || [])[1] || '';
    if (id) out.push({ id, title: title || id, description: desc });
  }
  return out;
}
function pickLibrary(list, bin) {
  const ai = /(ai|coding|agent|assistant|cli|copilot)/i;
  const wrong = /(database|migration|schema|orm)/i;
  return list.find((x) => ai.test(`${x.title} ${x.description}`) && !wrong.test(x.description))
    || list.find((x) => new RegExp(bin, 'i').test(x.title) && !wrong.test(x.description))
    || null;
}
function extractCommand(text, bin) {
  const clean = String(text || '')
    .replace(/```[a-z]*/gi, '')
    .replace(/<[^>]+>/g, '');
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const m = line.match(new RegExp(`(?:^|\\s)((?:${bin})\\s+[^#]+)`));
    if (!m) continue;
    const cmd = m[1].replace(/\s+/g, ' ').trim();
    if (!/\b(run|exec|headless|--no-session|--prompt|-t\b|--text|--yolo|--json)/i.test(cmd)) continue;
    return cmd.replace(/^[$>]\s*/, '');
  }
  return null;
}
function withPrompt(cmd) {
  if (!cmd) return null;
  if (cmd.includes('$prompt')) return cmd;
  const quoted = cmd.match(/["'][^"']*["']/);
  if (quoted) return cmd.replace(quoted[0], '"$prompt"');
  return cmd + ' "$prompt"';
}
function docsUrl(text) {
  return (String(text || '').match(/Source:\s*(https?:\/\/\S+)/) || [])[1] || null;
}
async function webFallback(bin, { timeoutMs = 8000 } = {}) {
  const q = `${bin} CLI headless run command prompt flags`;
  const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, {
    headers: { 'user-agent': 'agent2mind-research/1.0' },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) throw new Error(`web search HTTP ${r.status}`);
  const html = await r.text();
  const out = [];
  const re = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 3) {
    out.push({
      url: m[1].replace(/&amp;/g, '&'),
      title: m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim(),
      snippet: m[3].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").trim()
    });
  }
  return out;
}

// Research is evidence gathering, not proof of local authentication. A
// documented command is attached so Verify can check it; the operator still
// decides whether to register.
export async function researchCandidate(candidate, { timeoutMs = 9000, fetchWeb = true } = {}) {
  const id = candidate && candidate.id;
  const bin = candidate && candidate.bin;
  if (!id || !bin) return { headless: null, research: { status: 'unverified', source: 'none', error: 'candidate has no id/bin' } };
  const cached = CACHE.get(id);
  if (cached && Date.now() - cached.at < TTL) return cached.value;
  const curated = HEADLESS[id];
  if (curated) {
    const value = { headless: curated, research: { status: 'fixed', source: 'curated', docs: curated.docs, command: curated.command, checkedAt: new Date().toISOString() } };
    CACHE.set(id, { at: Date.now(), value });
    return value;
  }
  let research = { status: 'unverified', source: 'none', checkedAt: new Date().toISOString() };
  try {
    const resolved = await mcpCall('resolve-library-id', {
      libraryName: bin,
      query: `${bin} CLI headless mode run command prompt flags`
    });
    const text = textFrom(resolved);
    const library = pickLibrary(libraryIds(text), bin);
    if (library) {
      const docs = await mcpCall('query-docs', {
        libraryId: library.id,
        query: `${bin} CLI headless mode run command prompt --no-session flags model provider`
      }, { timeoutMs });
      const body = textFrom(docs);
      const raw = extractCommand(body, bin);
      const command = withPrompt(raw);
      const url = docsUrl(body) || library.docs;
      if (command) {
        const headless = {
          helpArgs: ['--help'],
          required: (command.match(/--[a-z][a-z0-9-]*/gi) || []).slice(0, 8),
          command,
          docs: url || null,
          source: 'context7',
          verified: false
        };
        research = { status: 'fixed', source: 'context7', libraryId: library.id, docs: url, command, checkedAt: new Date().toISOString() };
        CACHE.set(id, { at: Date.now(), value: { headless, research } });
        return { headless, research };
      }
      research = { status: 'unverified', source: 'context7', libraryId: library.id, docs: url, checkedAt: new Date().toISOString(), error: 'documentation found, no headless command extracted' };
    } else {
      research = { status: 'unverified', source: 'context7', checkedAt: new Date().toISOString(), error: 'no matching AI CLI library' };
    }
  } catch (e) {
    research = { status: 'unverified', source: 'context7', checkedAt: new Date().toISOString(), error: String((e && e.message) || e) };
  }
  if (fetchWeb) {
    try {
      const evidence = await webFallback(bin);
      if (evidence.length) research = { ...research, source: research.source === 'context7' ? 'context7+web' : 'web', evidence };
    } catch (e) {
      research = { ...research, webError: String((e && e.message) || e) };
    }
  }
  CACHE.set(id, { at: Date.now(), value: { headless: null, research } });
  return { headless: null, research };
}


const PROVIDER_SUPPORT_CACHE = new Map();

// Documentation is evidence only: it never enables a missing local adapter.
export async function researchProviderSupport(agent, provider, { timeoutMs = 6000, mcpCallImpl } = {}) {
  const key = `${agent.id}:${provider.kind}`;
  const cached = PROVIDER_SUPPORT_CACHE.get(key);
  if (cached && Date.now() - cached.at < TTL) return cached.value;
  const call = mcpCallImpl || mcpCall;
  const bin = agent.bin || agent.id;
  const query = `${bin} ${provider.kind} provider configuration base_url api_key`;
  let libraryId = null;
  let value;
  try {
    const resolved = await call('resolve-library-id', { libraryName: bin, query }, { timeoutMs });
    libraryId = pickLibrary(libraryIds(textFrom(resolved)), bin)?.id || null;
    const docs = libraryId ? textFrom(await call('query-docs', { libraryId, query }, { timeoutMs })) : '';
    value = { ok: Boolean(docs), source: docs ? 'context7' : 'none', libraryId,
      docs: docsUrl(docs) || null, excerpt: String(docs).slice(0, 280), checkedAt: new Date().toISOString() };
  } catch (e) {
    value = { ok: false, source: 'context7', libraryId, docs: null, excerpt: '',
      error: String(e?.message || e), checkedAt: new Date().toISOString() };
  }
  PROVIDER_SUPPORT_CACHE.set(key, { at: Date.now(), value });
  return value;
}
