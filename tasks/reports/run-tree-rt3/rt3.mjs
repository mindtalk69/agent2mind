import { createRequire } from 'node:module';
const require = createRequire(process.env.PW_NODE_MODULES + '/');
const { chromium } = require('playwright-core');
import { serve } from './serve.mjs';
const srv = await serve(7612);
const b = await chromium.launch({ executablePath: process.env.CHROME });
const out = {}; const errs = [];
const snapshot = {
  bootId: 'rt3', revision: 1, seq: 1, generatedAt: '2026-12-15T10:10:00.000Z', source: 'live',
  tasks: [
    { id: 'task-a', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Build pricing table component', agent: 'agy', model: 'gemini-4', lifecycle: 'completed', state: 'completed', accepted: true, attempt: 2, attemptId: 'task-a#2', startedAt: '2026-12-15T10:02:30.000Z', endedAt: '2026-12-15T10:05:30.000Z', dependsOn: [], attempts: [{ n: 1, id: 'task-a#1', agent: 'codex', model: 'gpt-5.4', lifecycle: 'failed', state: 'failed', startedAt: '2026-12-15T10:00:00.000Z', endedAt: '2026-12-15T10:02:00.000Z' }] },
    { id: 'task-b', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Wire checkout API', agent: 'codex', model: 'gpt-5.4', lifecycle: 'blocked', state: 'waiting', attempt: 1, attemptId: 'task-b#1', startedAt: '2026-12-15T10:01:00.000Z', endedAt: null, dependsOn: [], attempts: [] },
    { id: 'task-c', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Add pricing integration tests', agent: 'pi', model: 'claude-sonnet-4-5', lifecycle: 'running', state: 'running', attempt: 1, attemptId: 'task-c#1', startedAt: '2026-12-15T10:06:00.000Z', endedAt: null, dependsOn: ['task-a'], attempts: [] },
    { id: 'task-r', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Independent review of pricing table', agent: 'pi', model: 'kimi-k2', lifecycle: 'verifying', state: 'waiting', attempt: 1, attemptId: 'task-r#1', startedAt: '2026-12-15T10:07:00.000Z', endedAt: null, dependsOn: [], reviewOf: { taskId: 'task-a', attemptId: 'task-a#2' }, attempts: [] }
  ],
  gates: [{ id: 'gate-b-1', taskId: 'task-b', status: 'open', question: 'Approve checkout API schema change?' }],
  coordination: { handoffs: [{ id: 'demo-app/plan-demo-pricing/corr-1', objectiveId: 'plan-demo-pricing', project: 'demo-app', objective: 'Fix the pricing page', lastAt: '2026-12-15T10:08:00.000Z' }], recent: [] }
};
async function run(width, label) {
  const pg = await b.newPage({ viewport: { width, height: 900 } });
  pg.on('pageerror', (e) => errs.push(label + ' pageerror ' + e.message)); pg.on('console', (m) => { if (m.type() === 'error') errs.push(label + ' console ' + m.text().slice(0, 140)); });
  await pg.goto('http://127.0.0.1:7612/', { waitUntil: 'load' }); await pg.waitForTimeout(800);
  await pg.click('#tabbtn-architecture'); await pg.waitForTimeout(500);
  await pg.evaluate((snap) => { try { LIVE.applySnapshot(execStore(), snap); } catch (e) { window.__err = String(e); } try { setFleetView('runtree'); } catch (e) { window.__err2 = String(e); } try { renderArchitecture(); } catch (e) { window.__err3 = String(e.stack).split('\n').slice(0,4).join(' | '); } }, snapshot);
  await pg.waitForTimeout(600);
  const r = {};
  r.err = await pg.evaluate(() => [window.__err, window.__err2, window.__err3].filter(Boolean));
  r.mounted = await pg.evaluate(() => !!document.querySelector('#arch-runtree'));
  r.text = (await pg.evaluate(() => (document.querySelector('#arch-runtree') || {}).innerText || '')).replace(/\s+/g, ' ').slice(0, 900);
  r.nodes = await pg.evaluate(() => [...document.querySelectorAll('[data-rt-node]')].map((n) => n.dataset.rtNode));
  r.needsYou = await pg.evaluate(() => [...document.querySelectorAll('[data-rt-node]')].filter((n) => /needs you/i.test(n.innerText)).map((n) => n.dataset.rtNode));
  r.overflow = await pg.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  await pg.screenshot({ path: `rt3-${label}.png` });
  out[label] = r; return pg;
}

const sum = (pg) => pg.evaluate(() => { const t = (document.querySelector('#arch-runtree') || {}).innerText || ''; const m = t.match(/(\d+) Running\s+(\d+) Needs you\s+(\d+) Failed\s+([^\n]*)\n?\s*Cost[^\n]*/i); return t.split('\n').slice(0, 9).join(' | ').replace(/\s+/g, ' ').slice(0, 220); });
async function steps(width, label) {
  const pg = await run(width, label);
  const r = { label };
  r.summaryBefore = await sum(pg);
  r.edges = await pg.evaluate(() => document.querySelectorAll('#arch-runtree svg path, #arch-runtree .rt-edge').length);
  // locate the decision: Needs you card
  const needs = pg.locator('[data-rt-node="task-b#1"]');
  r.decisionCardText = (await needs.innerText()).replace(/\s+/g, ' ').slice(0, 120);
  // open both attempts of task-a in the inspector
  for (const id of ['task-a#1', 'task-a#2']) {
    await pg.locator(`[data-rt-node="${id}"]`).click(); await pg.waitForTimeout(400);
    r['inspect_' + id] = await pg.evaluate(() => ({ sel: ARCH_UI.selection && (ARCH_UI.selection.kind + ':' + ARCH_UI.selection.id), drawer: ((document.querySelector('#arch-inspector') || {}).innerText || '').replace(/\s+/g, ' ').slice(0, 320), open: (document.querySelector('#arch-inspector') || {}).dataset && document.querySelector('#arch-inspector').dataset.open }));
    await pg.screenshot({ path: `rt3-${label}-inspector-${id.replace('#','_')}.png` });
    await pg.keyboard.press('Escape'); await pg.waitForTimeout(300);
    r['closed_' + id] = await pg.evaluate(() => (document.querySelector('#arch-inspector') || {}).dataset.open);
  }
  // collapse and reopen the task-a branch
  const tog = pg.locator('[data-rt-toggle]').first();
  r.toggleText = (await tog.innerText()).replace(/\s+/g, ' ');
  await tog.click(); await pg.waitForTimeout(300);
  r.summaryCollapsed = await sum(pg);
  r.toggleCollapsed = await pg.evaluate(() => { const t = document.querySelector('[data-rt-toggle]'); return { text: t.innerText.replace(/\s+/g,' '), aria: t.getAttribute('aria-label'), expanded: t.getAttribute('aria-expanded') }; });
  r.visibleNodesCollapsed = await pg.evaluate(() => [...document.querySelectorAll('[data-rt-node]')].filter((n) => n.getClientRects().length).map((n) => n.dataset.rtNode));
  r.selectionAfterCollapse = await pg.evaluate(() => ARCH_UI.selection && ARCH_UI.selection.id);
  await pg.screenshot({ path: `rt3-${label}-collapsed.png` });
  await pg.locator('[data-rt-toggle]').first().click(); await pg.waitForTimeout(300);
  r.summaryReopened = await sum(pg);
  r.visibleNodesReopened = await pg.evaluate(() => [...document.querySelectorAll('[data-rt-node]')].filter((n) => n.getClientRects().length).map((n) => n.dataset.rtNode));
  r.overflow = await pg.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, treeSw: (document.querySelector('#arch-runtree') || {}).scrollWidth }));
  await pg.screenshot({ path: `rt3-${label}-final.png` });
  return r;
}
for (const [w, l] of [[1200, 'desktop']]) console.log(JSON.stringify(await steps(w, l), null, 1));
console.log('errors:', errs.slice(0, 8));
await b.close(); srv.close();
