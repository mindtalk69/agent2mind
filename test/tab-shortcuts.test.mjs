import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

await import('../public/tab-shortcuts.js');
const { shortcutIndex, shortcutLabel } = globalThis.A2M_TABKEYS;

const shell = (platform) => ({ shell: true, platform, count: 7 });
const ctrl = (key, flags) => ({ key, ctrlKey: true, ...flags });
const cmd = (key) => ({ key, metaKey: true });

test('shell number shortcuts select tabs with the platform modifier', () => {
  for (const platform of ['windows', 'linux']) {
    assert.equal(shortcutIndex(ctrl('1'), shell(platform)), 0);
    assert.equal(shortcutIndex(ctrl('7'), shell(platform)), 6);
  }
  assert.equal(shortcutIndex(cmd('1'), shell('macos')), 0);
  assert.equal(shortcutIndex(ctrl('1'), shell('macos')), -1);
  assert.equal(shortcutIndex(cmd('1'), shell('windows')), -1);
});

test('shell shortcuts ignore other keys, extra modifiers, and handled events', () => {
  for (const event of [
    ctrl('1', { shiftKey: true }),
    ctrl('1', { altKey: true }),
    ctrl('1', { metaKey: true }),
    ctrl('8'), ctrl('0'), ctrl('a'), ctrl('10'), ctrl('1\n'), ctrl(1),
    ctrl('1', { defaultPrevented: true }),
    ctrl('1', { isComposing: true }),
    {},
  ]) {
    assert.equal(shortcutIndex(event, shell('windows')), -1, JSON.stringify(event));
  }
  assert.equal(shortcutIndex(ctrl('2'), { ...shell('windows'), count: 1 }), -1);
  assert.equal(shortcutIndex(ctrl('1'), { shell: true, platform: 'windows' }), -1);
  assert.equal(shortcutIndex(ctrl('1')), -1);
  assert.equal(shortcutIndex(undefined, shell('windows')), -1);
});

test('browser number shortcuts are ignored with either modifier', () => {
  for (const platform of ['windows', 'linux', 'macos']) {
    const context = { ...shell(platform), shell: false };
    for (const digit of '0123456789') {
      assert.equal(shortcutIndex(ctrl(digit), context), -1, `${platform} Ctrl+${digit}`);
      assert.equal(shortcutIndex(cmd(digit), context), -1, `${platform} Cmd+${digit}`);
    }
  }
});

test('shortcut labels use platform notation', () => {
  assert.equal(shortcutLabel('macos', 3), '⌘3');
  assert.equal(shortcutLabel('windows', 3), 'Ctrl+3');
});

test('azerty digit-row codes select tabs regardless of key label', () => {
  assert.equal(shortcutIndex({ key: '&', code: 'Digit1', ctrlKey: true }, shell('windows')), 0);
  assert.equal(shortcutIndex({ key: '"', code: 'Digit3', ctrlKey: true }, shell('windows')), 2);
  assert.equal(shortcutIndex({ key: 'é', code: 'Digit2', metaKey: true }, shell('macos')), 1);
});

test('numpad codes do not trigger a tab switch', () => {
  assert.equal(shortcutIndex({ key: '1', code: 'Numpad1', ctrlKey: true }, shell('windows')), -1);
});

test('missing code falls back to the key digit', () => {
  assert.equal(shortcutIndex({ key: '2', ctrlKey: true }, shell('windows')), 1);
  assert.equal(shortcutIndex({ key: '2', code: '', ctrlKey: true }, shell('windows')), 1);
});

test('letter codes on other rows do not match', () => {
  assert.equal(shortcutIndex({ key: 'a', code: 'KeyA', ctrlKey: true }, shell('windows')), -1);
});

test('shell guard holds for the new code shapes', () => {
  assert.equal(shortcutIndex({ key: '&', code: 'Digit1', ctrlKey: true }, { ...shell('windows'), shell: false }), -1);
});

const readPublic = (file) => readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
const css = readPublic('style.css');

test('tab indicator uses the slow spring and respects reduced motion', () => {
  const indicator = css.match(/^#tab-indicator\s*\{([^}]*)\}/m)?.[1] ?? '';
  assert.match(indicator, /transition:\s*left var\(--dur-slow\) var\(--ease-spring\),\s*width var\(--dur-slow\) var\(--ease-spring\)\s*;/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*#tab-indicator\s*\{\s*transition:\s*none\s*;?\s*\}\s*\}/);
});

test('tab badges use monospaced tabular digits', () => {
  const badge = css.match(/^\.tab-badge\s*\{([^}]*)\}/m)?.[1] ?? '';
  assert.match(badge, /font:\s*600 10\.5px var\(--mono\)\s*;/);
  assert.match(badge, /font-variant-numeric:\s*tabular-nums\b/);
});

test('the shortcut script loads before the single app shortcut handler', () => {
  const scripts = readPublic('index.html').match(/<script src="\/(?:titlebar|tab-shortcuts|app)\.js" defer><\/script>/g);
  assert.deepEqual(scripts, ['titlebar', 'tab-shortcuts', 'app'].map((name) => `<script src="/${name}.js" defer></script>`));
  assert.equal([...readPublic('app.js').matchAll(/\bshortcutIndex\s*\(/g)].length, 1);
});
