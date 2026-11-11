#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordCoordination } from '../src/coordination.mjs';

// Repeatable live-synchronization demonstration.
//
// It creates a disposable project with agent-dispatch worktree files, starts a
// private dashboard on a non-default port, drives a headless Chromium over the
// DevTools protocol, and changes only the backend status files. Every visible
// change must arrive without a page reload. Screenshots and a JSON transcript
// land in docs/screenshots/live-demo/.
//
// This is a demo tool, not a test: it needs a Chromium/Chrome binary and takes
// ~35 s because it deliberately waits past the stale threshold. Unit and
// integration coverage lives in test/live-*.test.mjs.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (arg.startsWith('--')) args.set(arg.slice(2), process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true);
}
const PORT = Number(args.get('port') || 7417);
const OUT = path.resolve(ROOT, String(args.get('out') || 'docs/screenshots/live-demo'));
const WORK = path.join(ROOT, '.harnesskit', 'live-demo');
const KEEP = args.has('keep');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (step, detail) => console.log(`[${step}]${detail ? ' ' + detail : ''}`);

function chromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    process.env.CHROMIUM_BIN,
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable'
  ].filter(Boolean);
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const dir of fs.readdirSync(cache)) {
      for (const rel of ['chrome-linux/headless_shell', 'chrome-linux/chrome']) {
        const file = path.join(cache, dir, rel);
        if (fs.existsSync(file)) candidates.push(file);
      }
    }
  } catch {}
  // Prefer the headless shell when both are present; the full Chrome build can
  // require a display/profile that this tool does not provide.
  const ordered = candidates.filter((file) => /headless_shell$/.test(file)).concat(candidates.filter((file) => !/headless_shell$/.test(file)));
  return ordered.find((file) => { try { fs.accessSync(file, fs.constants.X_OK); return true; } catch { return false; } });
}

function fixture() {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const projects = path.join(WORK, 'projects');
  const project = path.join(projects, 'demo-live');
  fs.mkdirSync(path.join(project, '.git'), { recursive: true });
  fs.mkdirSync(path.join(project, 'tasks'), { recursive: true });
  fs.mkdirSync(path.join(project, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(project, 'tasks', 'ROUTING-LOG.md'), '2026-01-01 | codex | core | src/demo.mjs | done | live demo fixture\n');
  fs.writeFileSync(path.join(project, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    version: 1,
    updated: '2026-01-01',
    runtime: { maxConcurrent: 3 },
    lanes: [
      { id: 'codex', agent: 'codex', lane: 'core implementation', model: 'gpt-5.6-sol', flags: '', ready: true, dispatchable: true, usedHere: true },
      { id: 'pi', agent: 'pi', lane: 'tests & CI', model: 'nvidia/nemotron-3-ultra-550b-a55b:free', flags: '', ready: true, dispatchable: true, usedHere: false }
    ]
  }, null, 2));
  const worktrees = path.join(projects, '.worktrees', 'demo-live');
  fs.mkdirSync(worktrees, { recursive: true });
  return { project, worktrees };
}

const STATUS = (state, extra = '') => `state=${state} agent=codex base=main started=2026-01-01T10:00:00+07:00${extra}\n`;
const LOG = (phase = 'agent') => [
  '== setup (2026-01-01T10:00:00+07:00) ==',
  'dependencies ready',
  `== ${phase} (2026-01-01T10:00:05+07:00) ==`,
  'Reading the task brief and the affected files…',
  'Editing src/demo.mjs',
  ''
].join('\n');

function writeRun(worktrees, state, extra = '', log = LOG(state === 'setup' ? 'setup' : 'agent')) {
  const dir = path.join(worktrees, 'agent-codex-demo');
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, '.agent-status.tmp');
  fs.writeFileSync(tmp, STATUS(state, extra));
  fs.renameSync(tmp, path.join(dir, '.agent-status'));
  fs.writeFileSync(path.join(dir, '.agent.log'), log);
}

const coord = (input) => recordCoordination(input, {
  file: path.join(WORK, 'coordination.jsonl'),
  shared: path.join(WORK, 'shared-coordination.jsonl'),
  inbox: path.join(WORK, 'coordination-inbox.jsonl')
});

function startServer(projectsRoot) {
  const env = {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    AGENT2MIND_PROJECT_ROOTS: projectsRoot,
    AGENT2MIND_STATE: path.join(WORK, 'state'),
    AGENT2MIND_COORDINATION_LOG: path.join(WORK, 'coordination.jsonl'),
    AGENT2MIND_SHARED_COORDINATION_LOG: path.join(WORK, 'shared-coordination.jsonl'),
    AGENT2MIND_COORDINATION_INBOX: path.join(WORK, 'coordination-inbox.jsonl')
  };
  const child = spawn(process.execPath, ['src/server.mjs'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.output = '';
  child.stdout.on('data', (b) => { child.output += b; });
  child.stderr.on('data', (b) => { child.output += b; });
  return child;
}

async function waitFor(url, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {}
    await sleep(200);
  }
  return false;
}

class Cdp {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.events = []; ws.onmessage = (event) => this.onMessage(JSON.parse(event.data)); }
  static async connect(port) {
    let page = null;
    for (let i = 0; i < 40; i += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        page = list.find((target) => target.type === 'page');
        if (page) break;
      } catch {}
      await sleep(150);
    }
    if (!page) throw new Error('no Chromium page target');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    return new Cdp(ws);
  }
  onMessage(message) {
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    this.events.push(message);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluation failed');
    return result.result && result.result.value;
  }
  async waitFor(expression, timeout = 8000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.evaluate(expression)) return true;
      await sleep(150);
    }
    return false;
  }
  async screenshot(file) {
    const shot = await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 72, captureBeyondViewport: false });
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
    fs.chmodSync(file, 0o644);
  }
  close() { try { this.ws.close(); } catch {} }
}

function snapshotExpression() {
  return `JSON.stringify({
    conn: document.querySelector('#exec-conn')?.textContent?.trim(),
    connTitle: document.querySelector('#exec-conn')?.title,
    run: document.querySelector('#exec-run-line')?.textContent?.trim(),
    counts: document.querySelector('.cco-counts')?.textContent?.trim(),
    stale: !document.querySelector('#exec-stale')?.hidden,
    staleWhy: document.querySelector('[data-exec-stale-why]')?.textContent,
    disconnected: !document.querySelector('#exec-disconnected')?.hidden,
    panels: [...document.querySelectorAll('[data-arch-agent]')].map((el) => ({ id: el.dataset.archAgent, activity: el.dataset.activity, state: el.dataset.execState, chip: el.querySelector('.state-chip')?.textContent?.trim(), strip: el.querySelector('[data-exec-strip]')?.textContent?.trim() })),
    review: document.querySelector('#arch-gate-pending b')?.textContent,
    heading: document.querySelector('#arch-heading')?.textContent,
    hermes: document.querySelector('[data-arch-hermes] .state-chip')?.textContent?.trim(),
    hermesDetail: document.querySelector('[data-arch-hermes] .cco-activity')?.textContent?.trim(),
    jev: document.querySelector('[data-arch-jev] .state-chip')?.textContent?.trim(),
    jevLatest: document.querySelector('#arch-jev-latest')?.textContent?.trim()
  })`;
}

async function main() {
  const binary = chromeBinary();
  if (!binary) {
    console.error('No Chromium found. Set CHROME_BIN or install chromium/Playwright.');
    process.exit(2);
  }
  const { project, worktrees } = fixture();
  const transcript = [];
  let server = startServer(path.dirname(project));
  if (!(await waitFor(`http://127.0.0.1:${PORT}/api/live/state?source=dispatch`))) throw new Error('dashboard did not start\n' + (server.output || ''));
  const chrome = spawn(binary, [
    '--no-sandbox', '--disable-gpu', '--headless=new',
    '--remote-debugging-port=9224', '--window-size=1600,1000', '--hide-scrollbars', 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  chrome.stderr.resume();
  let chromeErr = '';
  chrome.stderr.on('data', (b) => { chromeErr += b; });
  let cdp;
  try { cdp = await Cdp.connect(9224); } catch (e) { throw new Error(e.message + '\nchrome: ' + (chromeErr || '(no stderr)').slice(-800)); }
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#architecture` });
  const ready = await cdp.waitFor("typeof selectArchProject === 'function' && !!document.querySelector('#arch-root')", 15000);
  if (!ready) throw new Error('architecture view did not mount');
  await cdp.evaluate("selectArchProject('demo-live')");
  await cdp.waitFor("document.querySelectorAll('[data-arch-agent]').length > 0", 8000);

  const capture = async (id, expected) => {
    const state = JSON.parse(await cdp.evaluate(snapshotExpression()));
    transcript.push({ step: id, expected, state });
    await cdp.screenshot(path.join(OUT, `${id}.jpg`));
    log(id, `${state.counts || 'no counts'} · ${state.run || 'no runs'} · conn=${state.conn}`);
    return state;
  };

  // Real coordination records, written outside the browser. They arrive in the
  // same live stream as worker execution and drive the Hermes/JEV panels.
  const objective = coord({ type: 'objective.submitted', project: 'demo-live', objective: 'Demo handoff: synchronize the dashboard', actor: 'claude' });
  const correlationId = objective.event.correlationId;
  await sleep(2000);
  let state = await capture('c01-objective-sent', 'objective sent is not the same as Hermes acknowledging it');
  if (!/Awaiting Hermes acknowledgment/i.test(state.hermes || '')) throw new Error('Hermes did not show awaiting acknowledgment: ' + state.hermes);

  coord({ type: 'hermes.acknowledged', project: 'demo-live', correlationId, actor: 'hermes', detail: 'objective received' });
  await sleep(2000);
  state = await capture('c02-hermes-ack', 'Hermes acknowledgment is observed');
  if (!/Coordinating/i.test(state.hermes || '')) throw new Error('Hermes did not show coordinating: ' + state.hermes);

  coord({ type: 'jev.check.requested', project: 'demo-live', correlationId, actor: 'hermes', from: 'hermes', to: 'jev', detail: 'routing check for the dashboard handoff' });
  await sleep(2000);
  state = await capture('c03-jev-checking', 'JEV check in progress');
  if (!/Checking/i.test(state.jev || '')) throw new Error('JEV did not show checking: ' + state.jev);

  coord({ type: 'jev.check.completed', project: 'demo-live', correlationId, actor: 'jev', from: 'jev', to: 'hermes', detail: 'JEV accepted the routing', data: { verdict: 'accept', probability: 0.84, confidence: 0.78, inScope: 0.91 } });
  await sleep(2000);
  state = await capture('c04-jev-returned', 'JEV result is observed, not inferred');
  if (!/accept/i.test(state.jev || '')) throw new Error('JEV did not show the returned verdict: ' + state.jev);

  writeRun(worktrees, 'assignment');
  await sleep(2200);
  state = await capture('01-verifying-assignment', 'assignment verification is not running');
  if (state.panels.find((p) => p.id === 'codex')?.activity === 'working') throw new Error('assignment verification must not show a working animation');

  coord({ type: 'dispatch.requested', project: 'demo-live', correlationId, taskId: 'demo/agent-codex-demo@2026-01-01T10:00:00+07:00', agent: 'codex', actor: 'hermes', detail: 'dispatch requested for the demo task' });
  writeRun(worktrees, 'assigned');
  await sleep(2200);
  state = await capture('02-dispatching', 'dispatch requested, not running');
  if (state.panels.find((p) => p.id === 'codex')?.activity === 'working') throw new Error('dispatch request must not show a working animation');
  if (!/Awaiting dispatch acknowledgment/i.test(state.hermes || '')) throw new Error('Hermes did not show the dispatch wait: ' + state.hermes);

  coord({ type: 'dispatch.acknowledged', project: 'demo-live', correlationId, taskId: 'demo/agent-codex-demo@2026-01-01T10:00:00+07:00', agent: 'codex', actor: 'dispatcher', detail: 'dispatcher accepted the run' });
  await sleep(2000);
  state = await capture('c05-dispatch-ack', 'dispatch acknowledgment is observed');
  if (!/Dispatched/i.test(state.hermes || '')) throw new Error('Hermes did not show dispatched: ' + state.hermes);

  writeRun(worktrees, 'running');
  await sleep(2200);
  state = await capture('03-running', 'confirmed running');
  if (state.panels.find((p) => p.id === 'codex')?.activity !== 'working') throw new Error('confirmed running must show work');

  writeRun(worktrees, 'waiting');
  await sleep(2200);
  state = await capture('04-waiting', 'waiting stops the working animation');
  if (state.panels.find((p) => p.id === 'codex')?.activity === 'working') throw new Error('waiting must not keep working');

  writeRun(worktrees, 'verifying');
  await sleep(2200);
  await capture('05-verifying-results', 'result verification');

  writeRun(worktrees, 'review');
  await sleep(2200);
  state = await capture('06-awaiting-review', 'awaiting review is not acceptance');
  if (Number(state.review) < 1) throw new Error('review gate did not show the pending result');

  // Open the task inspector and select the concrete execution task.
  await cdp.evaluate("document.querySelector('[data-inspect=\"orchestrator\"]')?.click()");
  await cdp.waitFor("document.querySelectorAll('[data-exec-task]').length > 0", 5000);
  await cdp.evaluate("document.querySelector('[data-exec-task]')?.click()");
  await sleep(400);
  const detail = await cdp.evaluate(`JSON.stringify({
    heading: document.querySelector('#arch-inspector h3')?.textContent,
    rows: [...document.querySelectorAll('#arch-inspector .exec-kv')].map((el) => el.textContent.trim()).filter((t) => /Stage|Verification|Review|Accepted/.test(t))
  })`);
  transcript.push({ step: '07-task-detail', detail: JSON.parse(detail) });
  await cdp.screenshot(path.join(OUT, '07-task-detail.jpg'));
  log('07-task-detail', detail);

  // Rework returns to running (same task/attempt); this is the confirmed
  // active state that must be restored after a backend restart.
  writeRun(worktrees, 'running');
  await sleep(2200);
  state = await capture('08-running-before-restart', 'confirmed running');
  if (state.panels.find((p) => p.id === 'codex')?.activity !== 'working') throw new Error('running task should show work before the outage');

  // Backend restart: a new feed/boot id must restore current state, not replay
  // a backlog of decorative effects.
  server.kill('SIGKILL');
  await sleep(23000);
  state = await capture('09-disconnected-stale', 'disconnected, last known state retained');
  if (!/Disconnect|Reconnect|Stale/i.test(state.conn || '')) throw new Error('connection did not report the outage: ' + state.conn);
  const retained = state.panels.find((p) => p.id === 'codex');
  if (retained?.activity === 'working') throw new Error('working animation continued while disconnected');

  server = startServer(path.dirname(project));
  if (!(await waitFor(`http://127.0.0.1:${PORT}/api/live/state?source=dispatch`))) throw new Error('dashboard did not restart\n' + (server.output || ''));
  await sleep(4500);
  state = await capture('10-reconnected', 'state restored from a fresh snapshot');
  if (!/synced|Live/i.test(state.conn || '')) throw new Error('connection did not recover: ' + state.conn);

  writeRun(worktrees, 'done', ' exit=0 commits=2 finished=2026-01-01T10:09:00+07:00');
  await sleep(2400);
  state = await capture('11-completed-after-restart', 'completion still arrives after restart');
  coord({ type: 'result.reported', project: 'demo-live', correlationId, taskId: 'demo/agent-codex-demo@2026-01-01T10:00:00+07:00', agent: 'codex', actor: 'hermes', detail: 'result reported to the Orchestrator; acceptance is separate' });
  await sleep(2000);
  state = await capture('c06-result-reported', 'result reported is separate from acceptance');
  if (!/Result reported/i.test(state.hermes || '')) throw new Error('Hermes did not show the reported result: ' + state.hermes);

  // Fleet scope: the same records, with a separate fleet count.
  await cdp.evaluate("selectArchProject('')");
  await sleep(800);
  await capture('12-fleet', 'fleet view');

  // Simulation is a separate store; switching must not blend live records.
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${PORT}/#architecture/simulator` });
  await sleep(2500);
  const sim = JSON.parse(await cdp.evaluate(snapshotExpression()));
  transcript.push({ step: '13-simulator', state: sim });
  await cdp.screenshot(path.join(OUT, '13-simulator.jpg'));
  if (!/Simulator/.test(sim.conn || '')) throw new Error('simulator did not label itself');
  log('13-simulator', sim.conn);

  fs.writeFileSync(path.join(OUT, 'transcript.json'), JSON.stringify(transcript, null, 2) + '\n');
  fs.chmodSync(path.join(OUT, 'transcript.json'), 0o644);
  log('done', `${transcript.length} steps · screenshots in ${path.relative(ROOT, OUT)}`);

  cdp.close();
  chrome.kill('SIGKILL');
  server.kill('SIGKILL');
  if (!KEEP) fs.rmSync(WORK, { recursive: true, force: true });
}

try {
  await main();
  process.exit(0);
} catch (error) {
  console.error('live demo failed:', error && error.stack ? error.stack : error);
  process.exit(1);
}
