import { createRequire } from 'node:module';
const require = createRequire(process.env.PW_NODE_MODULES + '/');
const { chromium } = require('playwright-core');
import { serve } from './serve.mjs';
const srv = await serve(7617);
const b = await chromium.launch({ executablePath: process.env.CHROME });
const errs = [];
const mk = (over = {}) => ({
  bootId: 'rt4b', revision: 1, seq: 1, generatedAt: new Date().toISOString(), source: 'live',
  tasks: [
    { id: 'task-a', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Build pricing table component', agent: 'agy', model: 'gemini-4', lifecycle: over.aRun ? 'running' : 'completed', state: over.aRun ? 'running' : 'completed', accepted: !over.aRun, attempt: 2, attemptId: 'task-a#2', startedAt: '2026-12-15T10:02:30.000Z', endedAt: over.aRun ? null : '2026-12-15T10:05:30.000Z', dependsOn: [], attempts: over.noFail ? [] : [{ n: 1, id: 'task-a#1', agent: 'codex', model: 'gpt-5.4', lifecycle: 'failed', state: 'failed', startedAt: '2026-12-15T10:00:00.000Z', endedAt: '2026-12-15T10:02:00.000Z' }] },
    { id: 'task-c', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Add pricing integration tests', agent: 'pi', model: 'claude-sonnet-4-5', lifecycle: 'completed', state: 'completed', attempt: 1, attemptId: 'task-c#1', startedAt: '2026-12-15T10:06:00.000Z', endedAt: '2026-12-15T10:09:00.000Z', dependsOn: ['task-a'], attempts: [] },
    { id: 'task-r', objectiveId: 'plan-demo-pricing', project: 'demo-app', label: 'Independent review of pricing table', agent: 'pi', model: 'kimi-k2', lifecycle: 'completed', state: 'completed', attempt: 1, attemptId: 'task-r#1', startedAt: '2026-12-15T10:07:00.000Z', endedAt: '2026-12-15T10:09:30.000Z', dependsOn: [], reviewOf: { taskId: 'task-a', attemptId: 'task-a#2' }, attempts: [] }
  ],
  gates: [],
  coordination: { handoffs: [{ id: 'demo-app/plan-demo-pricing/corr-1', objectiveId: 'plan-demo-pricing', project: 'demo-app', objective: 'Fix the pricing page', lastAt: '2026-12-15T10:08:00.000Z' }], recent: [], hermes: { observed: true, state: 'active', stateLabel: 'Coordinating', tone: 'ok', detail: 'recorded' }, jev: { observed: true, state: 'accepted', stateLabel: 'Accepted', tone: 'ok', detail: 'recorded check' } }
});
async function view(pg) { return pg.evaluate(() => ({ visible: [...document.querySelectorAll('[data-rt-node]')].filter((n) => n.getClientRects().length && getComputedStyle(n).opacity !== '0').map((n) => n.dataset.rtNode), all: [...document.querySelectorAll('[data-rt-node]')].map((n) => n.dataset.rtNode + ':' + Math.round(parseFloat(getComputedStyle(n).opacity) * 100)), toggles: [...document.querySelectorAll('[data-rt-toggle]')].map((t) => t.innerText.replace(/\s+/g, ' ')), panels: [...document.querySelectorAll('#arch-runtree')].map((m) => /Hermes/.test(m.innerText) && /Decision/i.test(m.innerText))[0], summary: (document.querySelector('#arch-runtree') || {}).innerText.replace(/\s+/g, ' ').slice(0, 120) })); }
for (const rm of ['no-preference']) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: rm });
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => errs.push(rm + ' ' + e.message));
  await pg.goto('http://127.0.0.1:7617/', { waitUntil: 'load' }); await pg.waitForTimeout(600); await pg.click('#tabbtn-architecture'); await pg.waitForTimeout(400);
  await pg.evaluate((s) => { LIVE.applySnapshot(execStore(), s); setFleetView('runtree'); renderArchitecture(); }, mk({ noFail: true, aRun: true }));
  await pg.waitForTimeout(500);
  console.log(rm, 'BEFORE', JSON.stringify(await view(pg)));
  if (rm === 'no-preference') console.log('MOUNT TEXT:', (await pg.evaluate(() => document.querySelector('#arch-runtree').innerText)).replace(/\s+/g, ' ').slice(0, 700));
  await pg.evaluate((s) => { const st = execStore(); const snap = { ...s, revision: 2, seq: 2 }; LIVE.applySnapshot(st, snap); renderArchitecture(); }, mk({ noFail: true }));
  const samples = [];
  for (const ms of [60, 200, 400, 700, 1200]) { await pg.waitForTimeout(ms === 60 ? 60 : ms - samples.length * 0); samples.push(await view(pg)); }
  console.log(rm, 'SETTLE t+60..', JSON.stringify(samples[0].all), samples[0].toggles);
  console.log(rm, 'SETTLE mid  ', JSON.stringify(samples[2].all), samples[2].toggles);
  console.log(rm, 'STATUSES', JSON.stringify(await pg.evaluate(() => (RUNTREE.tree.nodes||[]).map((n) => n.id + '=' + n.status))));
  console.log(rm, 'SETTLE end  ', JSON.stringify(samples[4].visible), samples[4].toggles, 'orchestration panels present:', samples[4].panels, '|', samples[4].summary);
  await ctx.close();
}
console.log('errors', errs.slice(0, 5)); await b.close(); srv.close();
