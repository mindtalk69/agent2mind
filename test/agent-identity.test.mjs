import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/agent-identity.js';

const ID = globalThis.AGENT_IDENTITY;

const ESTABLISHED = {
  dark: {
    codex: '#79ADFF', agy: '#C49AFF', dsh: '#8E9CFF', pi: '#60D7E8', grok: '#E69BCB',
    muse: '#6BD5B4', opencode: '#A9B9E8', codebuddy: '#8DCBE8', kimi: '#B7C989', goose: '#D8B68D'
  },
  light: {
    codex: '#315FC5', agy: '#8245BD', dsh: '#535EC4', pi: '#087C90', grok: '#A33F80',
    muse: '#167C60', opencode: '#596B9C', codebuddy: '#356F91', kimi: '#65782F', goose: '#876033'
  }
};

function parseColor(value) {
  const n = parseInt(String(value).slice(1), 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
function luminance(rgb) {
  const c = rgb.map((v) => {
    const n = v / 255;
    return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const x = luminance(parseColor(a));
  const y = luminance(parseColor(b));
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
function memStore() {
  const data = {};
  return {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; }
  };
}

test('the palette is curated: fixed entries with coordinated dark and light variants', () => {
  assert.equal(ID.PALETTE.length, 14);
  const ids = new Set();
  for (const entry of ID.PALETTE) {
    assert.ok(entry.id && !ids.has(entry.id), `unique slot id ${entry.id}`);
    ids.add(entry.id);
    assert.match(entry.dark, /^#[0-9a-fA-F]{6}$/, `${entry.id} dark`);
    assert.match(entry.light, /^#[0-9a-fA-F]{6}$/, `${entry.id} light`);
  }
});

test('established worker identities keep their exact accents', () => {
  const reg = ID.createRegistry({ storage: memStore() });
  for (const [id, dark] of Object.entries(ESTABLISHED.dark)) {
    assert.equal(reg.identityFor(id, 'dark').accent, dark, `${id} dark`);
  }
  for (const [id, light] of Object.entries(ESTABLISHED.light)) {
    assert.equal(reg.identityFor(id, 'light').accent, light, `${id} light`);
  }
});

test('Hermes and JEV colors are reserved and never allocated', () => {
  assert.deepEqual(ID.RESERVED.hermes, { dark: '#B69AFF', light: '#7040BE' });
  assert.deepEqual(ID.RESERVED.jev, { dark: '#48DDC5', light: '#087F72' });
  const reserved = new Set(['#B69AFF', '#7040BE', '#48DDC5', '#087F72'].map((c) => c.toLowerCase()));
  for (const entry of ID.PALETTE) {
    assert.ok(!reserved.has(entry.dark.toLowerCase()), `${entry.id} dark is not reserved`);
    assert.ok(!reserved.has(entry.light.toLowerCase()), `${entry.id} light is not reserved`);
  }
  const resolved = ID.allocate(['newcomer'], { stored: {} });
  assert.equal(resolved.newcomer.kind, 'allocated');
});

test('every palette accent stays distinguishable on panel surfaces', () => {
  for (const entry of ID.PALETTE) {
    for (const base of ['#1B2030', '#242B3D']) {
      assert.ok(contrast(entry.dark, base) >= 3, `${entry.id} dark on ${base}`);
    }
    for (const base of ['#FFFFFF', '#E6ECF7']) {
      assert.ok(contrast(entry.light, base) >= 3, `${entry.id} light on ${base}`);
    }
  }
});

test('each identity carries accent, tint, border and glow tokens', () => {
  const tokens = ID.tokensForAccent('#79ADFF');
  for (const key of ['accent', 'tint', 'border', 'glow']) {
    assert.ok(tokens[key], key);
  }
  assert.equal(tokens.accent, '#79ADFF');
  assert.ok(tokens.tint.includes('#79ADFF') && tokens.tint.includes('8%'));
  assert.ok(tokens.border.includes('#79ADFF') && tokens.border.includes('34%'));
  assert.ok(tokens.glow.includes('#79ADFF') && tokens.glow.includes('30%'));
  const slot = ID.tokensForSlot(0, 'dark');
  assert.equal(slot.slot, 0);
  assert.equal(slot.accent, '#79ADFF');
  assert.equal(ID.tokensForSlot(0, 'light').accent, '#315FC5');
  assert.equal(ID.tokensForSlot(99, 'dark'), null);
});

test('allocation is stable: order, additions and removals never recolor', () => {
  const a = ID.allocate(['zeta', 'alpha', 'mike'], { stored: {} });
  const b = ID.allocate(['mike', 'zeta', 'alpha'], { stored: {} });
  assert.deepEqual(a, b);
  const stored = Object.fromEntries(Object.entries(a).map(([id, v]) => [id, { slot: v.slot, marker: v.marker }]));
  const grown = ID.allocate(['zeta', 'alpha', 'mike', 'novel'], { stored });
  for (const id of ['zeta', 'alpha', 'mike']) {
    assert.equal(grown[id].slot, a[id].slot, `${id} keeps its slot when an agent joins`);
  }
  assert.equal(grown.novel.kind, 'allocated');
  const shrunk = ID.allocate(['zeta', 'mike'], { stored });
  assert.equal(shrunk.zeta.slot, a.zeta.slot);
  assert.equal(shrunk.mike.slot, a.mike.slot);
});

test('newcomers take the free slot farthest from displayed agents', () => {
  const displayed = ['codex', 'pi'];
  const resolved = ID.allocate(['codex', 'pi', 'newcomer'], { stored: {}, displayed });
  const taken = [resolved.codex.slot, resolved.pi.slot];
  const minDist = (slot) => Math.min(...taken.map((t) => ID.slotDistance(slot, t)));
  const chosen = minDist(resolved.newcomer.slot);
  for (let slot = 0; slot < ID.PALETTE.length; slot += 1) {
    if (taken.includes(slot)) continue;
    assert.ok(chosen >= minDist(slot), `slot ${resolved.newcomer.slot} is at least as far as ${slot}`);
  }
});

test('overrides pin slots and stored assignments survive reloads', () => {
  const storage = memStore();
  const first = ID.createRegistry({ storage });
  const before = first.ensure(['codex', 'alpha', 'beta']);
  assert.equal(before.codex.kind, 'override');
  assert.equal(before.codex.slot, 0);
  const second = ID.createRegistry({ storage });
  const after = second.ensure(['beta', 'alpha', 'codex', 'gamma']);
  for (const id of ['codex', 'alpha', 'beta']) {
    assert.equal(after[id].slot, before[id].slot, `${id} unchanged across reload + reorder + join`);
  }
  assert.ok(['allocated', 'reused'].includes(after.gamma.kind));
});

test('corrupt or out-of-range stored data is ignored, never applied', () => {
  const storage = memStore();
  storage.setItem(ID.STORE_KEY, JSON.stringify({ version: 1, assignments: { a: { slot: 99, marker: 'dot' }, b: { slot: 2, marker: 'bogus' } } }));
  const reg = ID.createRegistry({ storage });
  const resolved = reg.ensure(['a', 'b']);
  assert.notEqual(resolved.a.slot, 99);
  assert.equal(resolved.b.slot, 2);
  assert.equal(resolved.b.marker, 'dot');
  storage.setItem(ID.STORE_KEY, 'not json');
  assert.deepEqual(ID.loadAssignments(storage), {});
  storage.setItem(ID.STORE_KEY, JSON.stringify({ version: 999, assignments: {} }));
  assert.deepEqual(ID.loadAssignments(storage), {});
});

test('past palette exhaustion, colors reuse with distinct markers', () => {
  const ids = Array.from({ length: 20 }, (_, i) => `agent-${String(i).padStart(2, '0')}`);
  const resolved = ID.allocate(ids, { stored: {} });
  const reused = ids.filter((id) => resolved[id].kind === 'reused');
  assert.ok(reused.length > 0, 'some agents reuse a slot');
  const bySlot = new Map();
  for (const id of ids) {
    const { slot, marker } = resolved[id];
    if (!bySlot.has(slot)) bySlot.set(slot, []);
    bySlot.get(slot).push(marker);
  }
  for (const [slot, markers] of bySlot) {
    assert.equal(new Set(markers).size, markers.length, `slot ${slot} holders carry distinct markers`);
    for (const marker of markers) assert.ok(ID.MARKERS.includes(marker));
  }
  // Reuse prefers slots with no displayed holder.
  const displayed = ids.slice(0, 14);
  const r2 = ID.allocate([...ids, 'latecomer'], { stored: {}, displayed });
  assert.equal(r2.latecomer.kind, 'reused');
});

test('simulator agents keep fixed demo colors without consuming slots', () => {
  const reg = ID.createRegistry({ storage: memStore() });
  assert.equal(reg.identityFor('sim-a', 'dark').accent, '#79ADFF');
  assert.equal(reg.identityFor('sim-e', 'light').accent, '#5B6B82');
  const resolved = ID.allocate(['sim-a', 'worker-x'], { stored: {} });
  assert.equal(resolved['sim-a'].kind, 'override-colors');
  assert.equal(resolved['worker-x'].kind, 'allocated');
});

test('unknown agents resolve to null until ensured', () => {
  const reg = ID.createRegistry({ storage: memStore() });
  assert.equal(reg.identityFor('stranger', 'dark'), null);
  reg.ensure(['stranger']);
  assert.match(reg.identityFor('stranger', 'dark').accent, /^#[0-9a-fA-F]{6}$/);
  assert.match(reg.identityFor('stranger', 'light').accent, /^#[0-9a-fA-F]{6}$/);
});
