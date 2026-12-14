import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : null;
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function sha256File(filePath) {
  const hash = createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function summarize(durations, structuredCloneCalls, storeListCalls, warmup) {
  const sorted = [...durations].sort((a, b) => a - b);
  const totalMs = durations.reduce((acc, x) => acc + x, 0);
  const meanMs = totalMs / durations.length;
  const p95Index = Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1);
  return {
    warmup,
    meanMs: Number(meanMs.toFixed(3)),
    p95Ms: Number(sorted[p95Index].toFixed(3)),
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
    totalMs: Number(totalMs.toFixed(3)),
    structuredCloneCalls,
    storeListCalls,
    durationsMs: durations.map((d) => Number(d.toFixed(3)))
  };
}

async function runSingle() {
  let cloneCalls = 0;
  const originalStructuredClone = globalThis.structuredClone;
  globalThis.structuredClone = function countingStructuredClone(value, options) {
    cloneCalls += 1;
    return originalStructuredClone(value, options);
  };

  const repoRoot = path.resolve(argValue('--repo'));
  const role = argValue('--role') || 'head';
  const ticks = Number(argValue('--ticks') || 50);
  const assessmentsPath = argValue('--assessments');
  const plansPath = argValue('--plans');
  const deliveriesPath = argValue('--deliveries');
  const metadata = JSON.parse(argValue('--metadata'));

  const { createAssessor, createAssessmentStore, startAssessmentSupervisor } =
    await import(pathToFileURL(path.join(repoRoot, 'src', 'assessment.mjs')).href);
  const { createPlanStore } =
    await import(pathToFileURL(path.join(repoRoot, 'src', 'plan.mjs')).href);

  const fixedNow = Date.now();
  const makeHarness = () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `a2m-sup-bench-${role}-`));
    const workAssessments = path.join(workDir, 'assessments.jsonl');
    const workPlans = path.join(workDir, 'plans.jsonl');
    const workDeliveries = path.join(workDir, 'assessment-deliveries.jsonl');
    fs.copyFileSync(assessmentsPath, workAssessments);
    fs.chmodSync(workAssessments, 0o600);
    fs.copyFileSync(plansPath, workPlans);
    fs.chmodSync(workPlans, 0o600);
    fs.copyFileSync(deliveriesPath, workDeliveries);
    fs.chmodSync(workDeliveries, 0o600);

    const store = createAssessmentStore({ file: workAssessments });
    const planStore = createPlanStore({ file: workPlans });
    let listCalls = 0;
    const origList = store.list.bind(store);
    store.list = (...args) => {
      listCalls += 1;
      return origList(...args);
    };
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
    return {
      store,
      planStore,
      assessor,
      getListCalls: () => listCalls,
      resetCounts: () => {
        cloneCalls = 0;
        listCalls = 0;
      },
      cleanup: () => fs.rmSync(workDir, { recursive: true, force: true })
    };
  };

  const measureCycles = async (harness, step) => {
    harness.resetCounts();
    const warmupStart = performance.now();
    await step();
    const warmupMs = performance.now() - warmupStart;
    const warmup = {
      ms: Number(warmupMs.toFixed(3)),
      structuredCloneCalls: cloneCalls,
      storeListCalls: harness.getListCalls()
    };

    harness.resetCounts();
    const durations = [];
    for (let i = 0; i < ticks; i += 1) {
      const start = performance.now();
      await step();
      durations.push(performance.now() - start);
    }
    return summarize(durations, cloneCalls, harness.getListCalls(), warmup);
  };

  // Phase 1: inner assessor.tick()
  const innerHarness = makeHarness();
  let innerTick;
  let jobsCount;
  let plansCount;
  try {
    innerTick = await measureCycles(innerHarness, () => innerHarness.assessor.tick());
    jobsCount = typeof innerHarness.store.view === 'function'
      ? innerHarness.store.view().length
      : innerHarness.store.list().length;
    plansCount = innerHarness.planStore.list().length;
  } finally {
    innerHarness.cleanup();
  }

  // Phase 2: full supervisor cycle (startAssessmentSupervisor().kick() = tick + watcher refresh)
  const supHarness = makeHarness();
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, delay, ...args) => {
    if (delay === 4000) return { unref() {} };
    return originalSetTimeout(fn, delay, ...args);
  };
  let supervisor;
  try {
    supervisor = startAssessmentSupervisor({
      assessor: supHarness.assessor,
      intervalMs: 60 * 60 * 1000,
      watch: () => ({ on() {}, close() {} })
    });
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }

  let supervisorCycle;
  try {
    supervisorCycle = await measureCycles(supHarness, () => supervisor.kick());
  } finally {
    supervisor.stop();
    supHarness.cleanup();
  }

  const result = {
    role,
    repoRoot,
    ...metadata,
    ticks,
    jobs: jobsCount,
    plans: plansCount,
    innerTick,
    supervisorCycle
  };
  console.log(JSON.stringify(result, null, 2));
}

function runCoordinator() {
  const defaultHeadRepo = path.resolve(import.meta.dirname, '../../..');
  const headRepo = path.resolve(argValue('--head-repo') || defaultHeadRepo);
  const baseRef = argValue('--base-ref') || 'main';
  const explicitBaseRepo = argValue('--base-repo');
  const ticks = Number(argValue('--ticks') || 50);
  const outDir = path.resolve(argValue('--out-dir') || import.meta.dirname);
  const sourceAssessments = path.resolve(
    argValue('--assessments') || path.join(os.homedir(), '.config', 'agent2mind', 'assessments.jsonl')
  );
  const sourcePlans = path.resolve(
    argValue('--plans') || path.join(os.homedir(), '.config', 'agent2mind', 'plans.jsonl')
  );
  const sourceDeliveries = path.resolve(
    argValue('--deliveries') || path.join(path.dirname(sourceAssessments), 'assessment-deliveries.jsonl')
  );

  const baseCommit = execFileSync('git', ['-C', headRepo, 'rev-parse', baseRef], { encoding: 'utf8' }).trim();
  const headCommit = execFileSync('git', ['-C', headRepo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const headDirty = execFileSync('git', ['-C', headRepo, 'status', '--porcelain'], { encoding: 'utf8' }).trim().length > 0;
  const commandLine = process.argv.join(' ');

  const snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-sup-bench-snap-'));
  let baseExtractDir = null;

  try {
    const snapAssessments = path.join(snapshotDir, 'assessments.jsonl');
    fs.copyFileSync(sourceAssessments, snapAssessments);
    fs.chmodSync(snapAssessments, 0o444);

    const snapPlans = path.join(snapshotDir, 'plans.jsonl');
    if (fs.existsSync(sourcePlans)) {
      fs.copyFileSync(sourcePlans, snapPlans);
    } else {
      fs.writeFileSync(snapPlans, '');
    }
    fs.chmodSync(snapPlans, 0o444);

    const snapDeliveries = path.join(snapshotDir, 'assessment-deliveries.jsonl');
    if (fs.existsSync(sourceDeliveries)) {
      fs.copyFileSync(sourceDeliveries, snapDeliveries);
    } else {
      fs.writeFileSync(snapDeliveries, '');
    }
    fs.chmodSync(snapDeliveries, 0o444);

    // Compute hashes before freezing the snapshot directory.
    const snapshot = {
      dir: snapshotDir,
      assessments: {
        source: sourceAssessments,
        bytes: fs.statSync(snapAssessments).size,
        sha256: sha256File(snapAssessments)
      },
      plans: {
        source: fs.existsSync(sourcePlans) ? sourcePlans : null,
        bytes: fs.statSync(snapPlans).size,
        sha256: sha256File(snapPlans)
      },
      deliveries: {
        source: fs.existsSync(sourceDeliveries) ? sourceDeliveries : null,
        bytes: fs.statSync(snapDeliveries).size,
        sha256: sha256File(snapDeliveries)
      }
    };
    fs.chmodSync(snapshotDir, 0o555);

    let baseRepo = explicitBaseRepo ? path.resolve(explicitBaseRepo) : null;
    if (!baseRepo) {
      baseExtractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-sup-bench-base-'));
      execFileSync('bash', ['-lc', `git -C ${JSON.stringify(headRepo)} archive ${JSON.stringify(baseRef)} | tar -x -C ${JSON.stringify(baseExtractDir)}`], {
        stdio: 'inherit'
      });
      baseRepo = baseExtractDir;
    }

    const metadata = {
      baseRef,
      baseCommit,
      headCommit,
      headDirty,
      nodeVersion: process.version,
      commandLine,
      snapshot
    };

    const runChild = (role, repoPath) => {
      const stdout = execFileSync(process.execPath, [
        import.meta.filename,
        '--single',
        '--role', role,
        '--repo', repoPath,
        '--ticks', String(ticks),
        '--assessments', snapAssessments,
        '--plans', snapPlans,
        '--deliveries', snapDeliveries,
        '--metadata', JSON.stringify(metadata)
      ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
      return JSON.parse(stdout);
    };

    const baseResult = runChild('base', baseRepo);
    const headResult = runChild('head', headRepo);

    fs.mkdirSync(outDir, { recursive: true });
    const baseOut = path.join(outDir, 'base.json');
    const headOut = path.join(outDir, 'head.json');
    fs.writeFileSync(baseOut, JSON.stringify(baseResult, null, 2) + '\n');
    fs.writeFileSync(headOut, JSON.stringify(headResult, null, 2) + '\n');

    console.log(JSON.stringify({
      baseOut,
      headOut,
      baseCommit,
      headCommit,
      headDirty,
      nodeVersion: process.version,
      ticks,
      base: {
        innerTick: { meanMs: baseResult.innerTick.meanMs, p95Ms: baseResult.innerTick.p95Ms, structuredCloneCalls: baseResult.innerTick.structuredCloneCalls, storeListCalls: baseResult.innerTick.storeListCalls },
        supervisorCycle: { meanMs: baseResult.supervisorCycle.meanMs, p95Ms: baseResult.supervisorCycle.p95Ms, structuredCloneCalls: baseResult.supervisorCycle.structuredCloneCalls, storeListCalls: baseResult.supervisorCycle.storeListCalls }
      },
      head: {
        innerTick: { meanMs: headResult.innerTick.meanMs, p95Ms: headResult.innerTick.p95Ms, structuredCloneCalls: headResult.innerTick.structuredCloneCalls, storeListCalls: headResult.innerTick.storeListCalls },
        supervisorCycle: { meanMs: headResult.supervisorCycle.meanMs, p95Ms: headResult.supervisorCycle.p95Ms, structuredCloneCalls: headResult.supervisorCycle.structuredCloneCalls, storeListCalls: headResult.supervisorCycle.storeListCalls }
      }
    }, null, 2));
  } finally {
    try { fs.chmodSync(snapshotDir, 0o700); } catch {}
    fs.rmSync(snapshotDir, { recursive: true, force: true });
    if (baseExtractDir) fs.rmSync(baseExtractDir, { recursive: true, force: true });
  }
}

if (hasFlag('--single')) {
  await runSingle();
} else {
  runCoordinator();
}
