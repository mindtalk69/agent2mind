import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverAgents, DISCOVERABLE } from '../src/discovery.mjs';

const known = [
  { id: 'novel', bin: 'novel', lane: 'core implementation', flag: '--model', flagVerified: false, openrouter: 'vendor' },
  { id: 'kimi', bin: 'kimi', lane: 'review & second opinion', flag: '--model', flagVerified: false, openrouter: 'vendor', dispatchable: false }
];
const probe = (extra = {}) => () => ({ found: true, path: '/opt/novel', modelFlag: '--model', effortFlag: null, version: '1.2.3', providerLine: '', ...extra });

test('discovery returns only installed, unregistered known agents', () => {
  const out = discoverAgents({
    roster: [],
    known,
    whichFn: (bin) => (bin === 'novel' ? '/opt/novel' : null),
    probeFn: probe()
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'novel');
  assert.equal(out[0].source, 'scan');
  assert.equal(out[0].flagVerified, true);
  assert.equal(out[0].dispatchable, true);
  assert.ok(out[0].addedAt);
});

test('discovery skips an agent already in the roster', () => {
  const out = discoverAgents({
    roster: [{ id: 'novel', bin: 'novel' }],
    known,
    whichFn: (bin) => (bin === 'novel' ? '/opt/novel' : null),
    probeFn: probe()
  });
  assert.deepEqual(out, []);
});

test('an unfound candidate is not registered', () => {
  const out = discoverAgents({ roster: [], known, whichFn: () => null, probeFn: probe() });
  assert.deepEqual(out, []);
});

test('a missing model flag is kept as needs-setup, not guessed verified', () => {
  const out = discoverAgents({
    roster: [],
    known,
    whichFn: () => '/opt/novel',
    probeFn: probe({ modelFlag: null, version: null })
  });
  assert.equal(out[0].flagVerified, false);
  assert.match(out[0].flagNote, /no model flag/i);
});

test('a non-dispatchable discovery stays marked as such', () => {
  const out = discoverAgents({
    roster: [],
    known,
    whichFn: (bin) => (bin === 'kimi' ? '/repo/.agents/bin/kimi' : null),
    probeFn: probe({ modelFlag: null })
  });
  assert.equal(out[0].id, 'kimi');
  assert.equal(out[0].dispatchable, false);
});

test('a flagless TUI candidate keeps an empty model flag', () => {
  const out = discoverAgents({
    roster: [],
    known: [{ id: 'tui', bin: 'tui', lane: 'core', flag: '', flagVerified: false, openrouter: 'vendor' }],
    whichFn: () => '/opt/tui',
    probeFn: () => ({ found: true, path: '/opt/tui', modelFlag: null, effortFlag: null, version: '1.0', providerLine: '' })
  });
  assert.equal(out[0].flag, '');
  assert.equal(out[0].flagVerified, false);
});

test('a known headless contract is discovered with subcommand help', () => {
  let helpArgs = null;
  const out = discoverAgents({
    roster: [],
    known: [{
      id: 'goose', bin: 'goose', lane: 'core', flag: '--model', flagVerified: false,
      headless: { helpArgs: ['run', '--help'], required: ['-t'], command: 'goose run -t "$prompt"' },
      dispatchable: false
    }],
    whichFn: () => '/opt/goose',
    probeFn: (_bin, opts) => {
      helpArgs = opts.helpArgs;
      return { found: true, path: '/opt/goose', modelFlag: '--model', version: '1.57', help: 'goose run --no-session -t' };
    }
  });
  assert.deepEqual(helpArgs, ['run', '--help']);
  assert.equal(out[0].flagVerified, true);
  assert.equal(out[0].headless.command, 'goose run -t "$prompt"');
});

test('qwen is offered when the .agents/bin launcher resolves', () => {
  const out = discoverAgents({
    roster: [],
    whichFn: (bin) => (bin === 'qwen' ? '/repo/.agents/bin/qwen' : null),
    probeFn: () => ({
      found: true, path: '/repo/.agents/bin/qwen', modelFlag: '--model',
      effortFlag: null, version: '0.26.1', providerLine: '', help: '--approval-mode yolo'
    })
  });
  assert.deepEqual(out.map((c) => c.id), ['qwen']);
  assert.equal(out[0].headless.command, 'qwen --approval-mode yolo "$prompt"');
  assert.equal(out[0].dispatchable, false, 'no dispatcher branch yet');
});

test('aider is offered with a template-ready one-shot command', () => {
  const out = discoverAgents({
    roster: [],
    whichFn: (bin) => (bin === 'aider' ? '/opt/aider' : null),
    probeFn: () => ({
      found: true, path: '/opt/aider', modelFlag: '--model',
      effortFlag: null, version: '0.86.2', providerLine: ''
    })
  });
  assert.deepEqual(out.map((c) => c.id), ['aider']);
  assert.equal(out[0].headless.command, 'aider --yes-always --no-auto-commits --no-pretty --no-stream --message "$prompt"');
  assert.equal(out[0].headless.run.at(-1), '--message');
  assert.equal(out[0].dispatchable, true, 'generic dispatcher can run the template');
  assert.match(DISCOVERABLE.find((k) => k.id === 'aider').flagNote, /openai\.azure\.com/);
  assert.match(out[0].orNote, /aider branch/);
});

test('interactive-only CLIs are not offered as candidates', () => {
  const ids = DISCOVERABLE.map((k) => k.id);
  assert.equal(ids.includes('freebuff'), false);
  assert.equal(ids.includes('minimax-code'), false);
});
