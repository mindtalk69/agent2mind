#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as defaultSleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createAssessmentStore } from '../src/assessment.mjs';
import { providerKeyFile, readProviderKey } from '../src/provider-vault.mjs';
import { parseVerdict, validateVerdict } from '../src/review-verdict.mjs';
import { createA2AAdapter } from '../src/runtimes/a2a.mjs';

const SEVERITIES = ['blocking', 'should-fix', 'note'];
const PROVIDER_OVERLOAD = /(?:^|[^0-9])503(?:[^0-9]|$)|UNAVAILABLE|high demand|overloaded/i;

function countsFor(verdict) {
  const counts = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0]));
  for (const finding of Array.isArray(verdict?.findings) ? verdict.findings : []) {
    if (finding && Object.hasOwn(counts, finding.severity)) counts[finding.severity]++;
  }
  return counts;
}

function errorText(value) {
  if (value instanceof Error) return value.message;
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

function markdownText(value) {
  return String(value ?? '')
    .replaceAll('\\', '\\\\')
    .replaceAll('|', '\\|')
    .replaceAll('\r', ' ')
    .replaceAll('\n', ' ');
}

function formatCounts(counts) {
  return `blocking ${counts.blocking}; should-fix ${counts['should-fix']}; note ${counts.note}`;
}

function safeLabel(label) {
  const value = String(label ?? '');
  if (!value || value === '.' || value === '..' || path.basename(value) !== value || value.includes('\\')) {
    throw new Error('label must be a non-empty filename component');
  }
  return value;
}

function cliVerdicts(job) {
  return (job.steps?.reviewGate?.verdicts || []).map((entry, index) => {
    const verdict = entry?.verdict;
    return {
      reviewer: verdict?.reviewer || entry?.reviewer || entry?.jobId || `reviewer-${index + 1}`,
      verdict: verdict?.verdict || 'unknown',
      counts: countsFor(verdict)
    };
  });
}

async function readBrief(job) {
  const brief = job.task?.brief;
  if (typeof brief !== 'string' || !brief) throw new Error('task brief path is missing');
  const briefFile = path.isAbsolute(brief) ? brief : path.resolve(job.task.projectRoot || '', brief);
  return fs.readFile(briefFile, 'utf8');
}

function callFailure(result, fallback) {
  const { error, detail } = result ?? {};
  return { state: 'failed', error: error || (detail ? undefined : fallback), detail };
}

function terminalStatus(status) {
  if (status && status.ok === false) {
    return { ...callFailure(status, 'status_failed'), artifacts: status.artifacts || [] };
  }
  if (!status || typeof status !== 'object') {
    return { state: 'failed', error: 'status_invalid', artifacts: [] };
  }
  return status;
}

async function poll(adapter, ref, { sleep, pollMs, maxPolls }) {
  let status = { state: 'running', artifacts: [] };
  const polls = Math.max(0, Math.floor(Number(maxPolls)));
  for (let index = 0; index < polls; index++) {
    status = terminalStatus(await adapter.status({ ref }));
    if (status.state !== 'running') return status;
    if (index + 1 < polls) await sleep(pollMs);
  }
  return { state: 'timeout', artifacts: Array.isArray(status.artifacts) ? status.artifacts : [] };
}

async function runOne({ job, adapter, lane, outDir, label, now, sleep, pollMs, maxPolls, retries, retryDelayMs }) {
  const taskId = job?.task?.id || job?.taskId || job?.id || 'unknown-task';
  const started = now();
  const cli = cliVerdicts(job);
  const row = {
    assessmentId: job?.id || null,
    taskId,
    durationSeconds: 0,
    attempts: 0,
    state: 'failed',
    error: null,
    verdict: null,
    valid: false,
    counts: countsFor(null),
    findings: [],
    cli,
    savedArtifacts: []
  };

  try {
    const gate = job?.steps?.reviewGate;
    if (!gate) throw new Error(`assessment ${job?.id || taskId} is missing steps.reviewGate`);
    const reportBase = `a2a-pilot-${taskId}-${label}`;
    const reportPath = `tasks/reviews/${reportBase}.md`;
    const expectedArtifacts = new Set([`${reportBase}.md`, `${reportBase}.verdict.json`]);
    const task = {
      id: `a2a-pilot-${taskId}`,
      objective: `Pilot review of ${taskId} over A2A`,
      taskType: 'review',
      projectRoot: job.task.projectRoot,
      briefText: await readBrief(job),
      reviewOf: { base: gate.base, head: gate.head, reportPath }
    };
    let status;
    for (let attempt = 0; ; attempt++) {
      row.attempts++;
      const dispatched = await adapter.dispatch({ task, lane, job });
      status = !dispatched || dispatched.ok === false
        ? callFailure(dispatched, 'dispatch_failed')
        : await poll(adapter, dispatched.ref, { sleep, pollMs, maxPolls });
      row.state = status.state || 'unknown';
      const message = row.state === 'done' ? '' : [status.error, status.detail].filter(Boolean).map(errorText).join(': ');
      row.error = message.slice(0, 300) || null;
      const retry = row.state === 'failed' && attempt < retries && PROVIDER_OVERLOAD.test(message);
      if (!retry) break;
      await sleep(retryDelayMs * 2 ** attempt);
    }
    for (const artifact of Array.isArray(status.artifacts) ? status.artifacts : []) {
      if (typeof artifact?.path !== 'string' || !artifact.path) continue;
      const basename = path.basename(artifact.path);
      if (!expectedArtifacts.has(basename)) continue;
      await fs.writeFile(path.join(outDir, basename), artifact.text == null ? '' : String(artifact.text));
      row.savedArtifacts.push(basename);
      if (basename === `${reportBase}.verdict.json`) {
        const parsed = parseVerdict(String(artifact.text ?? ''));
        const validation = parsed.verdict && validateVerdict(parsed.verdict);
        row.valid = Boolean(parsed.ok && validation?.ok);
        row.verdict = parsed.verdict?.verdict || null;
        row.counts = countsFor(parsed.verdict);
        row.findings = Array.isArray(parsed.verdict?.findings) ? parsed.verdict.findings : [];
      }
    }
  } catch (error) {
    row.state = 'failed';
    row.error = errorText(error);
  } finally {
    row.durationSeconds = Math.max(0, Number(((now() - started) / 1000).toFixed(3)));
  }
  return row;
}

function reportMarkdown(rows, label) {
  const header = [
    `# A2A pilot comparison: ${markdownText(label)}`,
    '',
    '| Task | A2A duration (s) | Attempts | A2A verdict | A2A findings | Verdict valid | CLI gate verdicts and findings |',
    '|---|---:|---:|---|---|---|---|'
  ];
  const body = rows.map((row) => {
    const a2a = row.error
      ? `${row.state}: ${row.error}`
      : row.verdict || row.state;
    const cli = row.cli.length
      ? row.cli.map((item) =>
        `${item.reviewer}: ${item.verdict} (${formatCounts(item.counts)})`).join('<br>')
      : 'none';
    return `| ${markdownText(row.taskId)} | ${row.durationSeconds.toFixed(3)} | ${row.attempts} | ${markdownText(a2a)} | ${markdownText(formatCounts(row.counts))} | ${row.valid ? 'yes' : 'no'} | ${markdownText(cli).replaceAll('&lt;br&gt;', '<br>')} |`;
  });
  const findings = [];
  for (const row of rows) {
    for (const finding of row.findings) {
      if (!finding || !['blocking', 'should-fix'].includes(finding.severity)) continue;
      findings.push(`- **${markdownText(finding.id)}** (${markdownText(finding.severity)}) — ${markdownText(row.taskId)} — ${markdownText(finding.file)}:${markdownText(finding.line ?? '-')} — ${markdownText(finding.summary)}`);
    }
  }
  return [
    ...header,
    ...body,
    '',
    '## A2A blocking and should-fix findings',
    '',
    ...(findings.length ? findings : ['_None._']),
    ''
  ].join('\n');
}

export async function compare({
  jobs, adapter, lane, outDir, label, now = Date.now, sleep = defaultSleep, pollMs = 2000, maxPolls = 300,
  retries = 2, retryDelayMs = 60000
}) {
  const outputDirectory = path.resolve(outDir);
  const safe = safeLabel(label);
  await fs.mkdir(outputDirectory, { recursive: true });
  const rows = [];
  for (const job of jobs || []) {
    rows.push(await runOne({
      job, adapter, lane, outDir: outputDirectory, label: safe, now, sleep, pollMs, maxPolls, retries, retryDelayMs
    }));
  }
  const reportFile = path.join(outputDirectory, `a2a-pilot-compare-${safe}.md`);
  await fs.writeFile(reportFile, reportMarkdown(rows, safe));
  return { rows, reportFile };
}

export function buildAdapterOptions({ url, endpoint, tokenRef }, readKey = readProviderKey) {
  if (tokenRef === undefined) return { endpoints: { [endpoint]: { url } } };
  providerKeyFile(tokenRef);
  return { endpoints: { [endpoint]: { url, tokenRef } }, resolveToken: (ref) => readKey(ref) };
}

function usage() {
  return 'Usage: node scripts/a2a-pilot-compare.mjs --url <http://127.0.0.1:port> --endpoint <name> --label <text> --out <dir> [--retries <n>] [--token-ref <vault id>] <assessment-id>...';
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        url: { type: 'string' },
        endpoint: { type: 'string' },
        label: { type: 'string' },
        out: { type: 'string' },
        retries: { type: 'string' },
        'token-ref': { type: 'string' }
      }
    });
  } catch (error) {
    console.error(`${error.message}\n${usage()}`);
    return 1;
  }
  const { url, endpoint, label, out, retries: retryArg, 'token-ref': tokenRef } = parsed.values;
  const retries = retryArg === undefined ? undefined : Number(retryArg);
  if (retryArg !== undefined && (!/^\d+$/.test(retryArg) || !Number.isSafeInteger(retries))) {
    console.error(`--retries must be a non-negative integer\n${usage()}`);
    return 1;
  }
  if (!url || !endpoint || !label || !out || !parsed.positionals.length) {
    console.error(usage());
    return 1;
  }
  let adapterOptions;
  try {
    adapterOptions = buildAdapterOptions({ url, endpoint, tokenRef });
  } catch (error) {
    console.error(`--token-ref: ${error.message}\n${usage()}`);
    return 1;
  }

  const store = createAssessmentStore();
  const jobs = [];
  for (const id of parsed.positionals) {
    const job = store.get(id);
    if (!job) {
      console.error(`assessment ${id}: not found`);
      return 2;
    }
    if (!job.steps?.reviewGate) {
      console.error(`assessment ${id}: missing steps.reviewGate`);
      return 2;
    }
    jobs.push(job);
  }

  try {
    const adapter = createA2AAdapter(adapterOptions);
    const result = await compare({
      jobs, adapter, lane: { runtime: 'a2a', a2a: endpoint }, outDir: out, label, retries
    });
    console.log(result.reportFile);
    return 0;
  } catch (error) {
    console.error(errorText(error));
    return 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
