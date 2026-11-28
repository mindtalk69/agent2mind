import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

// Scan literal calls and inline env objects, skipping delimiters inside strings and comments.
function body(source, open, close) {
  let depth = 1;
  const tokens = /(['"`])(?:\\[\s\S]|(?!\1)[^\\])*\1|\/\/[^\n]*|\/\*[\s\S]*?\*\/|[(){}]/g;
  for (const token of source.matchAll(tokens)) {
    if (token[0] === open) depth++;
    if (token[0] === close && --depth === 0) return source.slice(0, token.index);
  }
  return '';
}

test('dashboard child processes explicitly disable the fleet audit schedule', () => {
  const directory = new URL('./', import.meta.url);
  const missing = [];
  for (const file of readdirSync(directory).filter((name) => name.endsWith('.mjs')).sort()) {
    const source = readFileSync(new URL(file, directory), 'utf8');
    for (const match of source.matchAll(/\b(?:spawn|fork|exec(?:File)?)(?:Sync)?\s*\(/g)) {
      const call = body(source.slice(match.index + match[0].length), '(', ')');
      const env = /\benv\s*:\s*\{/.exec(call);
      const args = call.slice(0, env?.index);
      if (!/\bsrc\/server\.mjs\b|['"]src['"]\s*,\s*['"]server\.mjs['"]/.test(args)) continue;
      const options = env ? body(call.slice(env.index + env[0].length), '{', '}') : '';
      if (!/(?:^|,)\s*(?:A2M_FLEET_AUDIT|['"]A2M_FLEET_AUDIT['"])\s*:\s*['"]off['"]\s*(?:,|$)/.test(options)) {
        const line = source.slice(0, match.index).split('\n').length;
        missing.push(`test/${file}:${line} missing A2M_FLEET_AUDIT: 'off'`);
      }
    }
  }
  assert.ok(missing.length === 0, `\n${missing.join('\n')}`);
});
