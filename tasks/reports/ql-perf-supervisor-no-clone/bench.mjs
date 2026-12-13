import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : null;
}

const repoRoot = path.resolve(argValue('--repo') || path.resolve(import.meta.dirname, '../../..'));
const ticks = Number(argValue('--ticks') || 50);
const sourceAssessments = argValue('--assessments') || path.join(os.homedir(), '.config', 'agent2mind', 'assessments.jsonl');
const sourcePlans = argValue('--plans') || path.join(os.homedir(), '.config', 'agent2mind', 'plans.jsonl');

let cloneCalls = 0;
const originalStructuredClone = globalThis.structuredClone;
globalThis.structuredClone = function countingStructuredClone(value, options) {
  cloneCalls += 1;
  return originalStructuredClone(value, options);
};

const { createAssessor, createAssessmentStore } = await import(pathToFileURL(path.join(repoRoot, 'src', 'assessment.mjs')).href);
const { createPlanStore } = await import(pathToFileURL(path.join(repoRoot, 'src', 'plan.mjs')).href);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-sup-bench-'));
try {
  const assessmentsCopy = path.join(tmpDir, 'assessments.jsonl');
  fs.copyFileSync(sourceAssessments, assessmentsCopy);
  fs.chmodSync(assessmentsCopy, 0o444);

  const plansCopy = path.join(tmpDir, 'plans.jsonl');
  if (fs.existsSync(sourcePlans)) {
    fs.copyFileSync(sourcePlans, plansCopy);
    fs.chmodSync(plansCopy, 0o444);
  }

  const store = createAssessmentStore({ file: assessmentsCopy });
  const planStore = createPlanStore({ file: plansCopy });
  const fixedNow = Date.now();
  const assessor = createAssessor({
    store,
    planStore,
    planIntake: true,
    now: () => fixedNow,
    readCaps: () => ({ generatedAt: new Date(fixedNow).toISOString(), agents: [] }),
    readProviderCredits: () => null,
    readRegistrySnapshot: () => null,
    readRegistryVersion: () => null,
    readFleet: () => ({ ok: false, error: 'stubbed' }),
    readEvents: () => [],
    readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'advisory' } } }),
    readVerdicts: async () => [],
    readProcessLines: () => [],
    readRunStatus: async () => ({ state: 'running' }),
    readStatus: async () => ({ state: 'running' }),
    dispatch: async () => ({ ok: false, error: 'stubbed' }),
    assess: async () => ({ ok: false, error: 'stubbed' }),
    exec: async () => ({ stdout: '', stderr: '' }),
    record: () => ({}),
    inbox: () => {},
    routingLog: () => {}
  });

  // Warm up the store cache once so steady-state ticks are measured without initial JSONL parse.
  const warmupStart = performance.now();
  const warmupClonesBefore = cloneCalls;
  await assessor.tick();
  const warmupMs = performance.now() - warmupStart;
  const warmupClones = cloneCalls - warmupClonesBefore;

  cloneCalls = 0;
  const durations = [];
  for (let i = 0; i < ticks; i += 1) {
    const start = performance.now();
    await assessor.tick();
    durations.push(performance.now() - start);
  }
  const measuredCloneCalls = cloneCalls;

  const sorted = [...durations].sort((a, b) => a - b);
  const sum = durations.reduce((acc, x) => acc + x, 0);
  const meanMs = sum / durations.length;
  const p95Index = Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1);
  const p95Ms = sorted[p95Index];

  const result = {
    repoRoot,
    ticks,
    jobs: store.list().length,
    plans: planStore.list().length,
    warmup: { ms: Number(warmupMs.toFixed(3)), structuredCloneCalls: warmupClones },
    meanMs: Number(meanMs.toFixed(3)),
    p95Ms: Number(p95Ms.toFixed(3)),
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
    totalMs: Number(sum.toFixed(3)),
    structuredCloneCalls: measuredCloneCalls,
    durationsMs: durations.map((d) => Number(d.toFixed(3)))
  };
  console.log(JSON.stringify(result, null, 2));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
