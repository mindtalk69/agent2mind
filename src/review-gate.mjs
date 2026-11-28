import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pickReviewers } from './review-policy.mjs';
import { parseVerdict, verdictPathFor } from './review-verdict.mjs';
import { roleConfig } from './role-config.mjs';

const execGit = promisify(execFile);
const safeName = (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, '-');

export function reviewersFor(job, { lanes = [], roles = {} } = {}) {
  const role = roleConfig(roles.roles || roles, 'reviewer');
  const preferred = lanes.find((lane) => lane.model === role.model
    && (!lane.provider || lane.provider === role.provider));
  return pickReviewers({ task: job.task, lanes, implementer: job.steps?.dispatch?.agent,
    reviewerRole: preferred?.agent });
}

export function reviewTaskFor(job, reviewer) {
  const task = job.task;
  const date = (job.steps?.completion?.completedAt || job.createdAt).slice(0, 10);
  const reportPath = `tasks/reviews/${safeName(task.id)}-${safeName(reviewer.agent)}-review-${date}.md`;
  // Include the implementation attempt, so recovery never reuses an old review.
  const attempt = createHash('sha256').update(`${job.id}:${job.run}`).digest('hex').slice(0, 16);
  const id = `review-${attempt}-${safeName(reviewer.agent)}`;
  const files = [reportPath, verdictPathFor(reportPath)];
  const reviewOf = { assessmentId: job.id, run: job.run, agent: reviewer.agent, model: reviewer.model,
    taskId: task.id, reportPath };
  const instructions = [
    `# Independently review ${task.id}: ${task.objective}`,
    `Implementation branch: ${job.steps.dispatch.branch}`,
    `Original base: ${task.base || 'the implementation branch merge-base'}`,
    `Original deliverable: ${task.deliverable}`,
    `Original Files: ${(task.files || []).join(', ')}`,
    `Original acceptance criteria:\n${(task.acceptance || []).map((item) => `- ${item}`).join('\n')}`,
    `Original verification: ${task.verify}`,
    `Original constraints:\n${(task.constraints || []).join('\n')}`,
    `Inspect the implementation diff and surrounding context. Write only these files:\n${files.map((file) => `- ${file}`).join('\n')}`,
    `Write ${files[1]} using docs/review-verdict.md: task=${task.id}, reviewer=${reviewer.agent}/${reviewer.model}, base/head are the reviewed Git SHAs.`,
    'Write the verdict from your own findings; never copy another verdict file.',
    'For every finding use a Markdown heading: ### <id> — <summary> (<severity>). Severity must be blocking, should-fix, or note. Include exactly the same finding ids and severities in the JSON. State explicitly when there are no findings.',
    'Record checks performed and unverified areas. Follow .agents/skills/karpathy-guidelines/SKILL.md. Do not merge or push.'
  ].join('\n\n');
  return {
    id, project: task.project, projectRoot: task.projectRoot,
    objective: `Independently review ${task.id}: ${task.objective}`, deliverable: files.join(' and '),
    acceptance: [...task.acceptance], files, verify: `node -e 'JSON.parse(require("node:fs").readFileSync(${JSON.stringify(files[1])}, "utf8"))'`,
    taskType: 'review', capabilities: ['review'], impact: 'routine', base: job.steps.dispatch.branch,
    dependsOn: [task.id], constraints: ['Independent review; never edit implementation files'],
    authorization: { by: 'hermes (review gate)', dispatch: true }, channel: 'local', reviewOf,
    brief: path.join(task.projectRoot, 'tasks', `${id}.md`), briefText: instructions
  };
}

// Match declared finding entries, including headings and bold list entries used
// by existing reports. Section headings provide severity when an entry omits it.
// An id with no recognizable severity fails closed rather than disappearing.
export function consistent(reportMd, verdict) {
  if (typeof reportMd !== 'string' || !reportMd.trim() || !Array.isArray(verdict?.findings)) return false;
  const findings = new Map();
  let section = null;
  let fenced = false;
  for (const line of reportMd.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    if (/^\s*#\s/.test(line)) { section = null; continue; }
    const heading = /^\s*#{2,6}\s+(.+)$/.exec(line);
    const entry = heading?.[1] || /^\s*[-*+]\s+(.+)$/.exec(line)?.[1];
    if (!entry) continue;
    const clean = entry.replace(/[*`]/g, '').trim();
    const id = /^\[?([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-?\d+)\]?(?=\s|[:.)—–-]|$)/i.exec(clean)?.[1];
    const explicit = (id
      ? /[([][^)\]]*?\b(blocking|should[- ]fix|note)\b[^)\]]*[)\]]/i
      : /\b(blocking|should[- ]fix|note)\b/i).exec(clean)?.[1]?.toLowerCase().replace(' ', '-');
    if (!id) {
      if (heading) {
        const group = /^(blocking|should[- ]fix|notes?)(?:\s+findings)?\s*$/i.test(clean);
        if ((section || explicit) && !group && !/^\s*#{1,2}\s/.test(line)) return false;
        section = explicit || (/\bnotes\b/i.test(clean) ? 'note' : /^findings$/i.test(clean) ? 'findings' : null);
      }
      continue;
    }
    const severity = explicit || section || (/^B\d+$/.test(id) ? 'blocking' : /^S\d+$/.test(id) ? 'should-fix' : /^N\d+$/.test(id) ? 'note' : null);
    if (!severity || findings.has(id)) return false;
    findings.set(id, severity);
  }
  return findings.size === verdict.findings.length
    && verdict.findings.every((finding) => findings.get(finding.id) === finding.severity);
}

export async function readVerdicts(reviewJobs, { exec = execGit } = {}) {
  return Promise.all(reviewJobs.map(async (job) => {
    try {
      const { stdout } = await exec('git', ['-C', job.task.projectRoot, 'worktree', 'list', '--porcelain', '-z'], {
        encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024
      });
      const record = stdout.split('\0\0').map((entry) => entry.split('\0'))
        .find((fields) => fields.includes(`branch refs/heads/${job.steps.dispatch.branch}`));
      const worktree = record?.find((field) => field.startsWith('worktree '))?.slice(9);
      if (!worktree) throw new Error('review branch worktree missing');
      const reportPath = job.task.reviewOf.reportPath;
      // Both artifacts must be regular files within this review's worktree,
      // including after symlink resolution. Never trust a root-checkout copy.
      const root = await fs.realpath(worktree);
      const read = async (relative) => {
        if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) throw new Error('invalid review path');
        const file = await fs.realpath(path.join(root, relative));
        if (!file.startsWith(root + path.sep) || !(await fs.stat(file)).isFile()) throw new Error('review file outside worktree or not a regular file');
        return fs.readFile(file, 'utf8');
      };
      const [reportMd, raw] = await Promise.all([read(reportPath), read(verdictPathFor(reportPath))]);
      const parsed = parseVerdict(raw);
      const errors = [...parsed.errors];
      if (parsed.ok) {
        const expected = job.task.reviewOf;
        if (parsed.verdict.task !== expected.taskId) errors.push('verdict task does not match implementation');
        if (parsed.verdict.reviewer !== `${expected.agent}/${expected.model}`) errors.push('verdict reviewer does not match assigned reviewer');
        if (!consistent(reportMd, parsed.verdict)) errors.push('report/verdict findings inconsistent');
      }
      return { jobId: job.id, ...parsed, ok: errors.length === 0, reportMd, errors };
    } catch (error) {
      return { jobId: job.id, ok: false, verdict: null, errors: [`cannot read review files: ${error.message}`] };
    }
  }));
}
