import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'characters');
const loops = ['orchestrator-loop.html', 'hermes-loop.html', 'jev-loop.html', 'reviewer-loop.html'];

for (const file of loops) {
  test(`${file} is a self-contained 6s seamless loop`, () => {
    const html = readFileSync(join(dir, file), 'utf8');
    // Fixed square stage shared by all three loops.
    assert.match(html, /viewBox="0 0 320 320"/, 'shared 320px stage');
    // 6s infinite CSS loops only (no JS timers, no video).
    assert.match(html, /animation-duration:\s*6s/, '6s duration');
    assert.match(html, /animation-iteration-count:\s*infinite/, 'infinite loop');
    assert.ok(!/<script/i.test(html), 'no scripts; CSS-only motion');
    // Deliverable bans: text, logos, watermarks inside the artwork.
    assert.ok(!/<text/i.test(html), 'no SVG text elements');
    assert.ok(!/logo|watermark/i.test(html), 'no logos or watermarks');
    // Seamless loop: every keyframes block must pin its final frame.
    const blocks = [...html.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)];
    assert.ok(blocks.length >= 3, `expected keyframes, found ${blocks.length}`);
    for (const [, name] of blocks) {
      const start = html.indexOf(`@keyframes ${name}`);
      const next = html.indexOf('@keyframes', start + 1);
      const region = html.slice(start, next === -1 ? undefined : next);
      assert.ok(region.includes('100%'), `${name} pins 100% frame`);
      assert.ok(region.includes('0%'), `${name} pins 0% frame`);
    }
  });
}

test('loop quartet shares stage, duration and accent contract', () => {
  const [oc, he, je, rv] = loops.map((f) => readFileSync(join(dir, f), 'utf8'));
  for (const html of [oc, he, je, rv]) {
    assert.ok(html.includes('background: transparent'), 'transparent stage');
  }
  assert.ok(oc.includes('#79AFFF'), 'orchestrator cyan');
  assert.ok(he.includes('#B69AFF'), 'hermes violet');
  assert.ok(je.includes('#48DDC5'), 'jev teal');
  assert.ok(rv.includes('#3DD68C'), 'reviewer mint');
  // JEV stays verdict-neutral: no check/cross glyphs anywhere.
  assert.ok(!/✓|✗|✔|✘/.test(je), 'no verdict glyphs');
});

test('loops match motion tempo to the host pose', () => {
  for (const file of loops) {
    const html = readFileSync(join(dir, file), 'utf8');
    assert.ok(html.includes('html[data-pose="idle"]'), `${file} rests slow when idle`);
    assert.ok(html.includes('html[data-pose="working"]'), `${file} plays brisk when working`);
    assert.ok(html.includes('html.paused'), `${file} holds on unknown pose`);
  }
});
