import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/character-art.js';
import '../public/agent-character.js';

const {
  ARCHETYPES,
  archetypeFor,
  variantFor,
  memoryStore,
  createPrefs,
  poseFor,
  reactionFor,
  badgeFor,
  perfVerdict,
  createController
} = globalThis.AGENT_CHARACTER || {};
const CHARACTER_ART = globalThis.CHARACTER_ART;

test('archetype is a pure function of the id, stable under reordering and re-adding, overridable', () => {
  const ids = ['codex', 'pi', 'opencode', 'dsh', 'agy', 'muse'];
  const a = ids.map((id) => archetypeFor(id));
  const b = [...ids].reverse().map((id) => archetypeFor(id)).reverse();
  assert.deepEqual(a, b);
  assert.ok(a.every((x) => ARCHETYPES.includes(x)));
  assert.equal(archetypeFor('pi', { pi: 'floating-prism' }), 'floating-prism');
  assert.equal(archetypeFor('pi', { pi: 'not-a-shape' }), archetypeFor('pi'));
});

test('prefs: individual, global, mixed, overrides after global, new agents follow default', () => {
  const p = createPrefs(memoryStore());
  assert.equal(p.viewFor('pi'), 'card');
  p.setAgent('pi', 'character');
  assert.equal(p.globalState(['pi', 'codex']), 'mixed');
  p.setAll('character');
  assert.equal(p.globalState(['pi', 'codex']), 'all');
  assert.equal(p.viewFor('brand-new-agent'), 'character');
  p.setAgent('codex', 'card');
  assert.equal(p.globalState(['pi', 'codex']), 'mixed');
  assert.equal(p.viewFor('codex'), 'card');           // still card after codex leaves and returns
  p.setAll('card');
  assert.deepEqual(p.snapshot().agents, {});
  assert.equal(p.globalState([]), 'none');
});

test('prefs survive reload and tolerate corrupt, future-version or blocked storage', () => {
  const s = memoryStore();
  createPrefs(s).setAgent('pi', 'character');
  assert.equal(createPrefs(s).viewFor('pi'), 'character');
  s.setItem('a2m-characters/v1', '{not json');
  assert.equal(createPrefs(s).viewFor('pi'), 'card');
  s.setItem('a2m-characters/v1', JSON.stringify({ version: 99, default: 'character' }));
  assert.equal(createPrefs(s).viewFor('pi'), 'card');
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const t = createPrefs(blocked);
  t.setAgent('pi', 'character');
  assert.equal(t.viewFor('pi'), 'character');
});

test('every execution state maps to its pose', () => {
  const pose = (o) => poseFor({ known: true, activeCount: 1, ...o });
  const table = {
    queued: 'queued', verifying_assignment: 'queued', dispatching: 'queued', assigned: 'queued', running: 'working',
    waiting: 'paused', blocked: 'paused', verifying: 'paused', awaiting_review: 'paused', cancelling: 'paused',
    awaiting_orchestrator: 'decision', awaiting_human: 'decision'
  };
  for (const [state, base] of Object.entries(table)) assert.equal(pose({ state }).base, base, state);
  assert.equal(poseFor({ known: true, activeCount: 0 }).base, 'idle');
  assert.equal(poseFor({ known: true, activeCount: 0, lastResult: 'completed' }).base, 'settled');
  assert.equal(poseFor({ known: true, activeCount: 0, lastResult: 'failed' }).base, 'fault');
  assert.equal(poseFor({ known: true, activeCount: 0, lastResult: 'cancelled' }).base, 'idle');
});

test('unknown source overrides everything and never shows work', () => {
  const p = poseFor({ known: false, state: 'running', activeCount: 2, category: 'testing', freshnessLabel: 'last update 2m ago' });
  assert.equal(p.base, 'unknown');
  assert.equal(p.activity, null);
  assert.equal(p.label, 'last update 2m ago');
});

test('activity plays only while working and only from a declared category', () => {
  assert.equal(poseFor({ known: true, state: 'running', activeCount: 1, category: 'research' }).activity, 'research');
  assert.equal(poseFor({ known: true, state: 'running', activeCount: 1, category: null }).activity, 'neutral');
  assert.equal(poseFor({ known: true, state: 'waiting', activeCount: 1, category: 'research' }).activity, null);
});

test('evidence-bound details', () => {
  const run = { known: true, state: 'running', activeCount: 1, category: 'testing' };
  assert.equal(poseFor({ ...run, verification: 'pending' }).showPass, false);
  assert.equal(poseFor({ ...run, verification: 'passed' }).showPass, true);
  assert.equal(poseFor({ ...run, category: 'review', verification: 'passed' }).showPass, false);
  assert.equal(poseFor({ ...run, tool: { label: 'dependency setup' } }).showTool, true);
  assert.equal(poseFor(run).showTool, false);
});

test('paused and decision poses carry the real reason and label; count is passed through', () => {
  const p = poseFor({ known: true, state: 'blocked', activeCount: 3, reason: 'waiting for T1', stateLabel: 'Blocked' });
  assert.equal(p.reasonText, 'waiting for T1');
  assert.equal(p.label, 'Blocked');
  assert.equal(p.count, 3);
  assert.equal(poseFor({ known: true, state: 'awaiting_human', activeCount: 1, stateLabel: 'Awaiting human decision' }).label, 'Awaiting human decision');
});

test('variant is deterministic per attempt', () => {
  assert.equal(variantFor('t1#1'), variantFor('t1#1'));
  assert.ok([0, 1, 2].includes(variantFor('t1#2')));
  assert.equal(variantFor(null), 0);
});

test('reactions fire on real transitions only, never on replay or first sight', () => {
  assert.equal(reactionFor('idle', 'queued', { replay: false }), 'acknowledge');
  assert.equal(reactionFor('working', 'settled', { replay: false }), 'success');
  assert.equal(reactionFor('working', 'fault', { replay: false }), 'fault');
  assert.equal(reactionFor('working', 'idle', { replay: false }), 'wind-down');
  assert.equal(reactionFor('working', 'working', { replay: false }), null);
  assert.equal(reactionFor('working', 'settled', { replay: true }), null);
  assert.equal(reactionFor(undefined, 'settled', { replay: false }), null);
});

test('native browser reactions follow real transitions and stop on stale state', () => {
  const calls = [];
  const scheduled = [];
  const animation = {
    finished: Promise.resolve(),
    cancel() { calls.push('cancel'); }
  };
  const reactWrap = {
    animate(frames, options) {
      calls.push({ frames, options });
      return animation;
    }
  };
  const el = {
    dataset: { archAgent: 'pi' },
    querySelector(selector) { return selector === '.char-react' ? reactWrap : null; }
  };
  const c = createController({ prefs: createPrefs(memoryStore()), schedule(fn) { scheduled.push(fn); return scheduled.length; }, cancel() {} });
  c.applyPose(el, { base: 'working' });
  scheduled.shift()();
  c.applyPose(el, { base: 'settled' });
  scheduled.shift()();
  assert.equal(calls.length, 1);
  assert.ok(calls[0].frames.length >= 3);
  assert.ok(calls[0].options.duration >= 900);
  c.applyPose(el, { base: 'unknown' }, { replay: true });
  assert.equal(calls[1], 'cancel');
  c.destroy();
});

test('leadership artwork does not change the worker identity pool', () => {
  assert.equal(ARCHETYPES.length, 5);
  for (const role of ['orchestrator', 'hermes', 'jev']) {
    assert.ok(CHARACTER_ART.has(role), role);
    assert.ok(CHARACTER_ART.render(role).includes('command-head'), role);
    assert.ok(CHARACTER_ART.render(role, { flat: true }).includes('command-head'), role);
    assert.ok(!ARCHETYPES.includes(role));
  }
});

test('badge: known provider, unknown provider, no model', () => {
  const logos = { openai: '<path/>' };
  assert.deepEqual(badgeFor({ provider: 'openai', model: 'gpt-x' }, logos), { glyph: 'openai', text: 'gpt-x', neutral: false });
  assert.deepEqual(badgeFor({ provider: 'some-new-lab', model: 'm1' }, logos), { glyph: null, text: 'm1', neutral: true });
  assert.deepEqual(badgeFor({ provider: null, model: '' }, logos), { glyph: null, text: 'Model not configured', neutral: true });
});

test('art sheet has a full and flat symbol for every archetype', () => {
  for (const a of ARCHETYPES) {
    assert.ok(CHARACTER_ART.has(a));
    assert.match(CHARACTER_ART.sheet(), new RegExp(`id="char-${a}"`));
    assert.match(CHARACTER_ART.sheet(), new RegExp(`id="char-${a}-flat"`));
  }
});

function makeControllerHarness() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const schedule = (fn, ms) => {
    const id = nextId++;
    timers.set(id, { fn, due: now + ms });
    return id;
  };
  const cancel = (id) => {
    timers.delete(id);
  };
  const advance = (ms) => {
    now += ms;
    for (const [id, entry] of [...timers.entries()]) {
      if (entry.due <= now) {
        timers.delete(id);
        entry.fn();
      }
    }
  };
  const pendingTimers = () => timers.size;
  const play = Object.assign((...args) => { play.calls.push(args); }, { calls: [] });
  const kill = Object.assign((...args) => { kill.calls.push(args); }, { calls: [] });
  const el = { dataset: { archAgent: 'pi' } };
  const c = createController({
    prefs: createPrefs(memoryStore()),
    schedule,
    cancel,
    play,
    kill
  });
  return { c, el, advance, pendingTimers, play, kill };
}

test('a burst settles to one pose and at most one reaction', () => {
  const { c, el, advance, play } = makeControllerHarness();
  for (const base of ['queued', 'working', 'paused', 'working']) c.apply(el, { base }, { replay: false });
  advance(300);
  assert.equal(el.dataset.charBase, 'working');
  assert.ok(play.calls.length <= 1);
});

test('replay sets the pose without a reaction (hidden tab, snapshot, reconnect)', () => {
  const { c, el, advance, play } = makeControllerHarness();
  c.apply(el, { base: 'working' }, { replay: false });
  advance(300);
  play.calls.length = 0;
  c.apply(el, { base: 'settled' }, { replay: true });
  advance(300);
  assert.equal(el.dataset.charBase, 'settled');
  assert.equal(play.calls.length, 0);
});

test('reset forgets poses so a source switch cannot carry state across', () => {
  const { c, el, advance, play } = makeControllerHarness();
  c.apply(el, { base: 'working' }, { replay: false });
  advance(300);
  c.reset();
  play.calls.length = 0;
  c.apply(el, { base: 'settled' }, { replay: false });
  advance(300);
  assert.equal(play.calls.length, 0);
});

test('destroy cancels timers and kills tweens', () => {
  const { c, el, pendingTimers, kill } = makeControllerHarness();
  c.apply(el, { base: 'working' }, { replay: false });
  c.destroy();
  assert.equal(pendingTimers(), 0);
  assert.equal(kill.calls.length, 1);
});

test('perfVerdict evaluates frame samples', () => {
  assert.equal(perfVerdict(Array(60).fill(16)), 'ok');
  assert.equal(perfVerdict(Array(60).fill(30)), 'reduce');
  assert.equal(perfVerdict(Array(10).fill(30)), 'ok');
});

