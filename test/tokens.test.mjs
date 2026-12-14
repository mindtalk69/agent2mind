// Design-token split check (plan command-deck-shell T1).
// Every custom-property declaration from the base commit's public/style.css
// must exist exactly once across public/tokens.css + public/style.css, under
// the same selector with the same value — except the 13 new canonical tokens,
// which are the only permitted additions. tokens.css itself must hold only
// custom-property declarations and comments (no real properties, no external
// imports, no resource references). Uses only node:test, node:fs,
// node:child_process.
import test from 'node:test';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const ROOT = `${process.cwd()}/`;
const DARK_ROOT = ':root,html[data-theme="dark"]';

// The only permitted additions over the base commit: [name, value] pairs that
// must appear in the dark :root block of tokens.css.
const NEW_TOKENS = [
  ['--dur-fast', '120ms'],
  ['--dur-base', '200ms'],
  ['--dur-slow', '320ms'],
  ['--ease-out', 'cubic-bezier(.2,.8,.2,1)'],
  ['--ease-spring', 'cubic-bezier(.2,.9,.25,1.15)'],
  ['--border-w', '1px'],
  ['--space-1', '4px'],
  ['--space-2', '8px'],
  ['--space-3', '12px'],
  ['--space-4', '16px'],
  ['--space-5', '24px'],
  ['--space-6', '32px'],
];

function ok(cond, msg) {
  if (!cond) throw new Error(msg);
}

function norm(s) {
  return s.replace(/\s+/g, ' ').trim();
}

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

// Top-level parse: [{header, body}]. At-rules (@media) recurse with a
// 'header >> inner' selector so declaration sites stay comparable.
function parseRules(src) {
  const rules = [];
  let i = 0;
  const n = src.length;
  const skipWs = () => { while (i < n && /\s/.test(src[i])) i++; };
  while (i < n) {
    skipWs();
    if (i >= n) break;
    let h = '';
    let q = null;
    while (i < n) {
      const c = src[i];
      if (q) {
        h += c;
        if (c === '\\') { h += src[i + 1] ?? ''; i += 2; continue; }
        if (c === q) q = null;
        i++;
      } else if (c === '"' || c === "'") { q = c; h += c; i++; }
      else if (c === '{') { i++; break; }
      else { h += c; i++; }
    }
    const header = norm(h);
    if (!header) continue;
    let depth = 1;
    let b = '';
    let q2 = null;
    while (i < n && depth > 0) {
      const c = src[i];
      if (q2) {
        b += c;
        if (c === '\\') { b += src[i + 1] ?? ''; i += 2; continue; }
        if (c === q2) q2 = null;
        i++;
      } else if (c === '"' || c === "'") { q2 = c; b += c; i++; }
      else if (c === '{') { depth++; b += c; i++; }
      else if (c === '}') { depth--; if (depth > 0) b += c; i++; }
      else { b += c; i++; }
    }
    if (header.startsWith('@media')) {
      for (const r of parseRules(b)) {
        rules.push({ selector: `${header} >> ${r.selector}`, body: r.body });
      }
    } else if (header.startsWith('@')) {
      rules.push({ selector: header, body: b, atRule: true });
    } else {
      rules.push({ selector: header, body: b });
    }
  }
  return rules;
}

function splitDecls(body) {
  const out = [];
  let cur = '';
  let depth = 0;
  let q = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (q) {
      cur += c;
      if (c === '\\' && i + 1 < body.length) { cur += body[i + 1]; i++; }
      else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") { q = c; cur += c; continue; }
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if (c === ';' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim() !== '') out.push(cur);
  return out;
}

function colonAtDepth0(t) {
  let depth = 0;
  let q = null;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '\\') i++;
      else if (c === q) q = null;
      continue;
    }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if (c === ':' && depth === 0) return i;
  }
  return -1;
}

// Multiset of custom-property declarations: key 'selector ||| name' -> values[].
function collectVars(css) {
  const map = new Map();
  for (const r of parseRules(stripComments(css))) {
    if (r.atRule) continue; // keyframes carry no custom-property declarations
    for (const d of splitDecls(r.body)) {
      const ci = colonAtDepth0(d);
      if (ci < 0) continue;
      const prop = norm(d.slice(0, ci));
      if (!prop.startsWith('--')) continue;
      const value = norm(d.slice(ci + 1));
      const key = `${r.selector} ||| ${prop}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(value);
    }
  }
  return map;
}

function baseRef() {
  const base = execSync('git merge-base HEAD main', { cwd: ROOT }).toString().trim();
  ok(/^[0-9a-f]{4,}$/.test(base), `cannot resolve base commit (got ${JSON.stringify(base)})`);
  const css = execSync(`git show ${base}:public/style.css`, { cwd: ROOT, maxBuffer: 16 * 1024 * 1024 }).toString();
  return { base, css };
}

test('tokens: every base custom-property declaration survives exactly once', () => {
  const { base, css: baseCss } = baseRef();
  const baseVars = collectVars(baseCss);
  ok(baseVars.size > 0, 'base style.css has no custom-property declarations to compare');
  const tokensCss = fs.readFileSync(`${ROOT}public/tokens.css`, 'utf8');
  const styleCss = fs.readFileSync(`${ROOT}public/style.css`, 'utf8');
  const current = collectVars(`${tokensCss}\n${styleCss}`);
  const allowedNew = new Map(NEW_TOKENS.map(([k, v]) => [k, norm(v)]));

  // Every base value must still exist under the same selector.
  const missing = [];
  for (const [key, values] of baseVars) {
    const have = [...(current.get(key) ?? [])];
    for (const v of values) {
      const at = have.indexOf(v);
      if (at < 0) missing.push(`${key} = ${v}`);
      else have.splice(at, 1);
    }
    current.set(key, have);
  }
  ok(missing.length === 0,
    `${missing.length} base declarations missing or changed (base ${base}):\n${missing.slice(0, 20).join('\n')}`);

  // Leftovers must be exactly the new canonical tokens in the dark root.
  const extras = [];
  for (const [key, values] of current) {
    if (!values.length) continue;
    const [sel, name] = key.split(' ||| ');
    for (const v of values) {
      const allowed = norm(sel) === norm(DARK_ROOT) && allowedNew.get(name) === v;
      if (!allowed) extras.push(`${key} = ${v}`);
    }
  }
  ok(extras.length === 0,
    `${extras.length} unexpected extra/duplicate declarations:\n${extras.slice(0, 20).join('\n')}`);
});

test('tokens: tokens.css holds only custom-property declarations', () => {
  const raw = fs.readFileSync(`${ROOT}public/tokens.css`, 'utf8');
  const css = stripComments(raw);
  ok(!/@import/i.test(css), 'tokens.css must not import other files');
  ok(!/url\(/i.test(css), 'tokens.css must not reference external resources');
  const bad = [];
  for (const r of parseRules(css)) {
    if (r.atRule) { bad.push(`${r.selector} (at-rule block)`); continue; }
    for (const d of splitDecls(r.body)) {
      const ci = colonAtDepth0(d);
      if (ci < 0) { if (d.trim() !== '') bad.push(`${r.selector}: ${norm(d)}`); continue; }
      const prop = norm(d.slice(0, ci));
      if (!prop.startsWith('--')) bad.push(`${r.selector}: ${prop}`);
    }
  }
  ok(bad.length === 0, `tokens.css sets real properties:\n${bad.slice(0, 20).join('\n')}`);
});

test('tokens: new canonical tokens land in the dark root block', () => {
  const css = fs.readFileSync(`${ROOT}public/tokens.css`, 'utf8');
  const dark = parseRules(stripComments(css)).find((r) => norm(r.selector) === norm(DARK_ROOT));
  ok(dark, 'tokens.css has no :root,html[data-theme="dark"] block');
  const decls = new Map();
  for (const d of splitDecls(dark.body)) {
    const ci = colonAtDepth0(d);
    if (ci >= 0) decls.set(norm(d.slice(0, ci)), norm(d.slice(ci + 1)));
  }
  const missing = NEW_TOKENS.filter(([k, v]) => decls.get(k) !== norm(v)).map(([k]) => k);
  ok(missing.length === 0, `dark root block lacks new tokens: ${missing.join(', ')}`);
});

test('tokens: index.html loads tokens.css before style.css', () => {
  const html = fs.readFileSync(`${ROOT}public/index.html`, 'utf8');
  const tokensAt = html.indexOf('/tokens.css');
  const styleAt = html.indexOf('/style.css');
  ok(tokensAt >= 0, 'index.html does not load /tokens.css');
  ok(styleAt >= 0, 'index.html does not load /style.css');
  ok(tokensAt < styleAt, 'index.html must load /tokens.css before /style.css');
});
