import test from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

// git merge-base HEAD main at the start of T1.
const BASE = 'faf6bbcbba7251a34c478ad2b7b45e642981243c';
const DARK_ROOT = ':root,html[data-theme="dark"]';
const NEW_TOKENS = new Map([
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
]);

const readPublic = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function withoutComments(css) {
  return css.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\*[\s\S]*?\*\//g,
    (part) => part.startsWith('/*') ? '' : part);
}

// The dashboard stylesheets use qualified rules, media queries and keyframes.
// Keep the enclosing rules in each declaration's identity. Ignore delimiters
// inside quoted strings, functions and attribute selectors.
function declarations(css, { tokensOnly = false } = {}) {
  const scope = [];
  const result = [];
  let start = 0;
  let depth = 0;
  css = withoutComments(css);

  function collect(end) {
    const statement = css.slice(start, end).trim();
    if (!statement) return;
    const property = /^(--[\w-]+)\s*:/.exec(statement);
    if (scope.length && property) {
      result.push({
        scope: [...scope],
        name: property[1],
        value: statement.slice(property[0].length).trim(),
      });
    } else if (tokensOnly) {
      throw new Error(`Unexpected statement in tokens.css: ${statement}`);
    }
  }

  for (const match of css.matchAll(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\\[\s\S]|[{};()[\]]/g)) {
    const token = match[0];
    if (token === '(' || token === '[') depth++;
    if (token === ')' || token === ']') depth--;
    if (depth || token.length !== 1) continue;
    if (token === '{') {
      const rule = css.slice(start, match.index).trim();
      check(rule, 'missing rule selector');
      if (tokensOnly && rule.startsWith('@')) {
        check(/^@media\b/i.test(rule), `Unexpected rule in tokens.css: ${rule}`);
      }
      scope.push(rule);
    } else if (token === '}' || token === ';') {
      collect(match.index);
      if (token === '}') check(scope.pop(), 'unexpected closing brace');
    } else {
      continue;
    }
    start = match.index + 1;
  }
  check(!scope.length && !depth, 'unclosed CSS block');
  collect(css.length);
  return result;
}

function counts(entries) {
  const result = new Map();
  for (const { scope, name, value } of entries) {
    const key = JSON.stringify([scope, name, value]);
    result.set(key, (result.get(key) ?? 0) + 1);
  }
  return result;
}

test('the base declarations keep their selectors, values and multiplicity', () => {
  const baseCss = execFileSync('git', ['show', `${BASE}:public/style.css`], {
    cwd: new URL('..', import.meta.url),
    encoding: 'utf8',
  });
  const original = counts(declarations(baseCss));
  const shared = declarations(readPublic('tokens.css'));
  const existing = shared.filter(({ scope, name }) => scope.length !== 1
    || scope[0] !== DARK_ROOT || !NEW_TOKENS.has(name));
  const actual = counts([...existing, ...declarations(readPublic('style.css'))]);
  const differences = [];
  for (const key of new Set([...original.keys(), ...actual.keys()])) {
    const expected = original.get(key) ?? 0;
    const found = actual.get(key) ?? 0;
    if (expected !== found) differences.push(`${key}: expected ${expected}, found ${found}`);
  }
  check(!differences.length, differences.join('\n'));
});

test('tokens.css is self-contained and sets only custom properties', () => {
  const css = withoutComments(readPublic('tokens.css'));
  check(!/@import\b/i.test(css), 'tokens.css must be self-contained');
  check(!/\burl\s*\(/i.test(css), 'tokens.css must not reference resources');
  declarations(css, { tokensOnly: true });
});

test('the shell receives each new token exactly once in the dark root', () => {
  const shared = declarations(readPublic('tokens.css'));
  for (const [name, value] of NEW_TOKENS) {
    const matches = shared.filter((entry) => entry.name === name
      && entry.scope.length === 1 && entry.scope[0] === DARK_ROOT);
    check(matches.length === 1 && matches[0].value === value,
      `expected one ${name}:${value} declaration under ${DARK_ROOT} in tokens.css`);
  }
});

test('index.html links tokens.css before style.css', () => {
  const html = readPublic('index.html').replace(/<!--[\s\S]*?-->/g, '');
  const tokens = /<link rel="stylesheet" href="\/tokens\.css"\s*\/>/.exec(html);
  const style = /<link rel="stylesheet" href="\/style\.css"\s*\/>/.exec(html);
  check(tokens && style && tokens.index < style.index, 'link tokens.css before style.css');
});
