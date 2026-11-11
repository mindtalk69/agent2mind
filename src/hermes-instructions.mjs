// Pure YAML-list merge for a Hermes profile; the CLI lives in tools/.
//
// Entries are single-line scalars under agent.coding_instructions. Adding is
// idempotent. Because adding alone leaves contradictions behind, an
// instructions file may also name superseded lines with
//   # supersedes: <exact prefix of the old instruction>
// and those existing entries are removed in the same write.

function locate(lines) {
  const agentAt = lines.findIndex((l) => /^agent:\s*$/.test(l));
  if (agentAt === -1) return null;
  let blockEnd = lines.length;
  for (let i = agentAt + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i])) { blockEnd = i; break; }
  }
  const keyAt = lines.findIndex((l, i) => i > agentAt && i < blockEnd && /^ {2}coding_instructions:\s*$/.test(l));
  const entryAt = [];
  if (keyAt !== -1) {
    for (let i = keyAt + 1; i < blockEnd; i += 1) {
      if (/^ {0,3}\S/.test(lines[i])) break;
      if (/^\s{4,}-\s+/.test(lines[i])) entryAt.push(i);
    }
  }
  return { agentAt, blockEnd, keyAt, entryAt };
}

function entryText(line) {
  const rawText = line.replace(/^\s*-\s+/, '').trim();
  try { return JSON.parse(rawText); } catch { return rawText.replace(/^['"]|['"]$/g, ''); }
}

export function readInstructionLines(raw) {
  const lines = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').split('\n');
  const at = locate(lines);
  return at ? at.entryAt.map((i) => entryText(lines[i])) : [];
}

// Parse an instructions file: instruction lines plus `# supersedes:` prefixes.
export function parseInstructionFile(raw) {
  const entries = [];
  const supersedes = [];
  for (const line of String(raw || '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const m = t.match(/^#\s*supersedes:\s*(.+)$/i);
    if (m) { supersedes.push(m[1].trim()); continue; }
    if (t.startsWith('#')) continue;
    entries.push(t);
  }
  return { entries, supersedes };
}

export function injectInstructions(raw, entries, { createKey = false, remove = [] } = {}) {
  const lines = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').split('\n');
  const at = locate(lines);
  if (!at) throw new Error('no top-level `agent:` block in this config');
  const create = at.keyAt === -1;
  if (create && !createKey) {
    throw new Error('no `agent.coding_instructions:` list to extend (pass --create-key to add it inside the agent block)');
  }

  // Remove superseded entries first (never an entry the new file also lists).
  const wanted = new Set(entries);
  const removed = [];
  const prefixes = (remove || []).filter(Boolean);
  for (const i of [...at.entryAt].reverse()) {
    const text = entryText(lines[i]);
    if (!wanted.has(text) && prefixes.some((p) => text.startsWith(p))) {
      removed.unshift(text);
      lines.splice(i, 1);
    }
  }
  const now = removed.length ? locate(lines) : at;
  const existing = new Set(now.entryAt.map((i) => entryText(lines[i])));
  const add = entries.filter((text) => text && !existing.has(text));
  if (!add.length) return { text: lines.join('\n'), added: [], removed, skipped: entries.length, created: false };

  const rendered = add.map((text) => `    - ${JSON.stringify(text)}`);
  if (create) {
    lines.splice(now.blockEnd, 0, '  coding_instructions:', ...rendered);
    return { text: lines.join('\n'), added: add, removed, skipped: entries.length - add.length, created: true };
  }
  const insertAt = now.entryAt.length ? now.entryAt[now.entryAt.length - 1] + 1 : now.keyAt + 1;
  lines.splice(insertAt, 0, ...rendered);
  return { text: lines.join('\n'), added: add, removed, skipped: entries.length - add.length, created: false };
}
