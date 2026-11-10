// Pure YAML-list merge for a Hermes profile; the CLI lives in tools/.
export function injectInstructions(raw, entries, { createKey = false } = {}) {
  const lines = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').split('\n');
  const agentAt = lines.findIndex((l) => /^agent:\s*$/.test(l));
  if (agentAt === -1) throw new Error('no top-level `agent:` block in this config');
  let blockEnd = lines.length;
  for (let i = agentAt + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i])) { blockEnd = i; break; }
  }
  let keyAt = lines.findIndex((l, i) => i > agentAt && i < blockEnd && /^ {2}coding_instructions:\s*$/.test(l));
  const create = keyAt === -1;
  if (create && !createKey) {
    throw new Error('no `agent.coding_instructions:` list to extend (pass --create-key to add it inside the agent block)');
  }
  if (create) keyAt = blockEnd;

  const entryAt = [];
  for (let i = keyAt + 1; i < blockEnd; i += 1) {
    if (/^ {0,3}\S/.test(lines[i])) break;
    if (/^\s{4,}-\s+/.test(lines[i])) entryAt.push(i);
  }
  const existing = new Set(entryAt.map((i) => {
    const rawText = lines[i].replace(/^\s*-\s+/, '').trim();
    try { return JSON.parse(rawText); } catch { return rawText.replace(/^['"]|['"]$/g, ''); }
  }));
  const add = entries.filter((text) => text && !existing.has(text));
  if (!add.length) return { text: lines.join('\n'), added: [], skipped: entries.length };

  const at = entryAt.length ? entryAt[entryAt.length - 1] + 1 : keyAt + 1;
  const rendered = add.map((text) => `    - ${JSON.stringify(text)}`);
  if (create) {
    lines.splice(keyAt, 0, '  coding_instructions:', ...rendered);
    return { text: lines.join('\n'), added: add, skipped: entries.length - add.length, created: true };
  }
  lines.splice(at, 0, ...rendered);
  return { text: lines.join('\n'), added: add, skipped: entries.length - add.length, created: false };
}

