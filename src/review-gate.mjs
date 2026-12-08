import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { advisoryReviewers, pickReviewers } from './review-policy.mjs';
import { parseVerdict, verdictPathFor } from './review-verdict.mjs';
import { roleConfig } from './role-config.mjs';

const execGit = promisify(execFile);
const safeName = (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, '-');

export async function reviewedRefsFor(job, { exec = execGit, delayMs = 250 } = {}) {
  const git = async (args) => {
    const failure = ({ code, stdout, stderr, message }, cause) => {
      const status = code == null ? 'failed' : `exited ${code}`;
      const output = String(stderr ?? '').trim() || String(stdout ?? '').trim() || message || 'no commit hash in git output';
      return new Error(`cannot resolve reviewed implementation commit: git ${args[0]} ${status}: ${output.split(/\r?\n/).at(-1)}`, { cause });
    };
    const run = () => exec('git', ['-C', job.task.projectRoot, ...args], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024
    });
    const valid = (result) => {
      const { stdout, exitCode = 0 } = result;
      const ref = String(stdout ?? '').trim();
      return exitCode === 0 && /^[0-9a-f]{7,40}$/i.test(ref) ? ref : null;
    };
    let result;
    try {
      result = await run();
    } catch (error) {
      throw failure(error, error);
    }
    const ref = valid(result);
    if (ref) return ref;
    // Retry once only on a transient empty output (resolved, exit 0, nothing
    // on stdout), as seen on a busy host. Anything else — a rejection, a
    // nonzero exit, or non-empty non-hash output — fails exactly as before.
    const { stdout: firstOut, exitCode: firstCode = 0 } = result;
    if (firstCode !== 0 || String(firstOut ?? '').trim() !== '') throw failure({ ...result, code: firstCode });
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    try {
      result = await run();
    } catch (error) {
      throw failure(error, error);
    }
    const retried = valid(result);
    if (retried) return retried;
    const { stdout = '', stderr = '', exitCode = 0 } = result;
    const out = String(stdout ?? '');
    const err = String(stderr ?? '');
    const parts = [`stdout ${Buffer.byteLength(out)} bytes`, `stderr ${Buffer.byteLength(err)} bytes`];
    if (out) parts.push(`stdout head ${JSON.stringify(out.slice(0, 80))}`);
    if (err) parts.push(`stderr head ${JSON.stringify(err.slice(0, 80))}`);
    throw new Error(
      `cannot resolve reviewed implementation commit: git ${args[0]} exited ${exitCode}: ${parts.join(', ')}`,
      { cause: result }
    );
  };
  const head = await git(['rev-parse', '--verify', `refs/heads/${job.steps.dispatch.branch}^{commit}`]);
  const base = await git(['merge-base', '--', head, job.task.base || 'HEAD']);
  return { base, head };
}

export function preferredReviewerLane(lanes, roles, implementer) {
  const role = roleConfig(roles.roles || roles, 'reviewer');
  // Walk the role's primary model first, then its fallback list in order:
  // the first candidate with a usable lane decides which reviewer goes first.
  const candidates = [role, ...role.fallback];
  for (const candidate of candidates) {
    const match = lanes.find((lane) => lane.model === candidate.model
      && (!lane.provider || lane.provider === candidate.provider)
      && lane.advisory !== true
      && lane.agent !== implementer);
    if (match) return match;
  }
  return null;
}

export function reviewersFor(job, { lanes = [], roles = {}, profile, dedicatedSelected = false } = {}) {
  const implementer = job.steps?.dispatch?.agent;
  const input = { task: job.task, lanes, implementer };
  const profileName = profile && !profile.implicit ? { profile: profile.name } : {};
  let dedicated;
  let fallbackReason;
  if (profile?.mode === 'dedicated' && !dedicatedSelected) {
    const selfReview = profile.agent === implementer;
    dedicated = !selfReview && lanes.find((lane) => lane.agent === profile.agent && lane.model === profile.model
      && lane.advisory !== true && lane.enabled !== false && lane.ready !== false
      && Array.isArray(lane.capabilities) && lane.capabilities.includes('review'));
    if (!dedicated) {
      const why = selfReview ? 'agent implemented the task' : 'no matching eligible review lane';
      const reason = `dedicated reviewer ${profile.agent}/${profile.model} unavailable: ${why}`;
      if (profile.fallback !== 'lanes') {
        return { ...pickReviewers({ ...input, lanes: [] }), ...profileName, advisory: [], reasons: [reason], hold: true };
      }
      fallbackReason = reason;
    }
  }
  const preferred = dedicated || preferredReviewerLane(lanes, roles, implementer);
  const selection = pickReviewers({ ...input, reviewerRole: preferred?.agent,
    // The picker deduplicates by agent. Keep the exact configured model for the dedicated agent.
    lanes: dedicated ? [dedicated, ...lanes.filter((lane) => lane.agent !== dedicated.agent)] : lanes });
  if (dedicated) selection.reviewers[0].why = 'dedicated reviewer profile';
  if (fallbackReason) selection.reasons.push(fallbackReason);
  // Review IDs are per agent and attempt. A selected blocking lane takes priority.
  const advisory = advisoryReviewers(lanes, implementer)
    .filter(({ agent }) => !selection.reviewers.some((reviewer) => reviewer.agent === agent));
  return { ...selection, advisory, ...profileName, ...(fallbackReason && { fallbackReason }) };
}

export function reviewTaskFor(job, reviewer, { advisory } = {}) {
  const task = job.task;
  const date = (job.steps?.completion?.completedAt || job.createdAt).slice(0, 10);
  // Include the implementation attempt, so recovery never reuses an old review.
  const attempt = createHash('sha256').update(`${job.id}:${job.run}`).digest('hex').slice(0, 16);
  const reportPath = `tasks/reviews/${safeName(task.id)}-${safeName(reviewer.agent)}-review-${date}-${attempt}.md`;
  const id = `review-${attempt}-${safeName(reviewer.agent)}`;
  const verdictPath = verdictPathFor(reportPath);
  const reviewOf = { assessmentId: job.id, run: job.run, agent: reviewer.agent, model: reviewer.model,
    taskId: task.id, reportPath, base: job.steps.reviewGate?.base, head: job.steps.reviewGate?.head,
    ...(advisory === true && { advisory: true }) };
  const instructions = [
    `# Independently review ${task.id}: ${task.objective}`,
    `Implementation branch: ${job.steps.dispatch.branch}`,
    `Reviewed base: ${reviewOf.base}\nReviewed head: ${reviewOf.head}\nReview exactly this diff: git diff ${reviewOf.base} ${reviewOf.head}`,
    `Original deliverable: ${task.deliverable}`,
    `Original Files: ${(task.files || []).join(', ')}`,
    `Original acceptance criteria:\n${(task.acceptance || []).map((item) => `- ${item}`).join('\n')}`,
    `Original verification: ${task.verify}`,
    `Original constraints:\n${(task.constraints || []).join('\n')}`,
    `Inspect the implementation diff and surrounding context. Write only ${verdictPath} using docs/review-verdict.md: task=${task.id}, reviewer=${reviewer.agent}/${reviewer.model}, base=${reviewOf.base}, head=${reviewOf.head}.`,
    'Write the verdict from your own findings; never copy another verdict file.',
    'Use the optional per-finding `details` field for a multi-line string and the optional top-level `notes` string for review-wide prose.',
    'Record checks performed and unverified areas. Follow .agents/skills/karpathy-guidelines/SKILL.md. Do not merge or push.'
  ].join('\n\n');
  return {
    id, project: task.project, projectRoot: task.projectRoot,
    objective: `Independently review ${task.id}: ${task.objective}`, deliverable: verdictPath,
    acceptance: [...task.acceptance], files: [verdictPath], verify: `node -e 'JSON.parse(require("node:fs").readFileSync(${JSON.stringify(verdictPath)}, "utf8"))'`,
    taskType: 'review', capabilities: ['review'], impact: 'routine', base: job.steps.dispatch.branch,
    dependsOn: [task.id], constraints: ['Independent review; never edit implementation files'],
    authorization: { by: 'hermes (review gate)', dispatch: true }, channel: 'local', reviewOf,
    brief: path.join(task.projectRoot, 'tasks', `${id}.md`), briefText: instructions
  };
}

export function renderReviewReport(verdict) {
  const sections = [
    `# Review of ${verdict.task}`,
    `- Reviewer: ${verdict.reviewer}\n- Base: ${verdict.base}\n- Head: ${verdict.head}`,
    `Verdict: ${verdict.verdict}`,
    '## Findings'
  ];
  if (!verdict.findings.length) sections.push('No findings.');
  for (const { id, severity, file, line, summary, details } of verdict.findings) {
    sections.push(`### ${id} — ${summary} (${severity})`, line === null ? file : `${file}:${line}`);
    if (typeof details === 'string' && details.trim()) sections.push(details);
  }
  for (const [heading, items] of [['Checks', verdict.checks], ['Unverified', verdict.unverified]]) {
    sections.push(`## ${heading}`, items.map((item) => `- ${item}`).join('\n') || 'None.');
  }
  sections.push('## Notes', typeof verdict.notes === 'string' && verdict.notes.trim() ? verdict.notes : 'None.');
  return sections.join('\n\n') + '\n';
}

// Match declared finding entries, including headings and bold list entries used
// by existing reports. Section headings provide severity when an entry omits it.
// An id with no recognizable severity fails closed rather than disappearing.
export function consistent(reportMd, verdict) {
  if (typeof reportMd !== 'string' || !reportMd.trim() || !Array.isArray(verdict?.findings)) return false;
  const findings = new Map();
  let section = null;
  let sectionLevel = 0;
  let inFinding = false;
  let declaredAbsence = null;
  let fenced = false;
  const severityTerm = '(?:blocking|should[- ]fix|note)';
  const severityList = `${severityTerm}(?:(?:, ${severityTerm})*,? (?:or|and) ${severityTerm}|(?: findings and no ${severityTerm})+)?`;
  const absence = new RegExp(`^(?:(?:there (?:are|were) )?no (?:(${severityList}) )?findings|none)(?:[.!;](.*))?$`, 'is');
  const countWords = 'one two three four five six seven eight nine ten'.split(' ');
  const countSummary = new RegExp(`^(\\d+|${countWords.join('|')}) (${severityTerm})s?, (no ${severityList} findings)(?:[.:](.*))?$`, 'is');
  const severityWords = new RegExp(severityTerm, 'gi');
  const term = `\\b${severityTerm}\\b`;
  const sep = '\\s*(?:,\\s*(?:(?:or|and)\\s+)?|(?:or|and)\\s+)';
  const negated = new RegExp(`\\bno\\s+${term}(?:${sep}${term})*\\s+(?:findings|issues|items)\\b`, 'gi');
  // A severity word outside a negated list or a token with both a letter and a
  // digit hides a finding. A severity list can introduce permitted notes.
  const hidesFinding = (text, allowNote = false) => {
    const plain = text.replace(/[*`]/g, '');
    const stripped = plain.replace(negated, '');
    return /\b(?:blocking|should[- ]fix)\b/i.test(stripped)
      || (!allowNote && /\bnotes?\b/i.test(stripped))
      || /\b(?=[\w-]*[A-Za-z])(?=[\w-]*\d)[\w-]+\b/.test(plain);
  };
  // Parse one or more leading absence sentences on a line and collect every
  // declared severity; any unqualified sentence ("No findings.", "None.") covers all.
  const parseAbsence = (text) => {
    let rest = text;
    let matched = false;
    let all = false;
    const severities = new Set();
    while (rest) {
      const match = absence.exec(rest);
      if (!match) break;
      matched = true;
      if (!match[1]) all = true;
      else for (const word of match[1].toLowerCase().match(severityWords)) severities.add(word.replace(' ', '-'));
      rest = (match[2] || '').trim();
    }
    return matched ? { severities: all ? null : severities, trailing: rest } : null;
  };
  for (const line of reportMd.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (section && !inFinding) return false;
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const heading = /^\s*(#{1,6})\s+(.+)$/.exec(line);
    // ID-shaped check bullets are not declarations of findings.
    const entry = heading?.[2] || (section && /^\s*[-*+]\s+(.+)$/.exec(line)?.[1]);
    const clean = (entry || line.replace(/^\s*\|\s*/, '')).replace(/[*`]/g, '').trim();
    const id = /^\[?([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-?\d+)\]?(?=\s|[|:.),;!'—–-]|$)/i.exec(clean)?.[1];
    // The declaration may be leading absence sentences of a prose line.
    // Lines inside a finding body are detail and never declare absence.
    const summary = section && !heading && !inFinding && !/^\s*\|/.test(line) ? countSummary.exec(clean) : null;
    const absenceText = summary ? `${summary[3]}. ${summary[4] ?? ''}` : clean;
    const declared = !heading && !inFinding ? parseAbsence(absenceText) : null;
    const absentSeverities = declared?.severities ?? null;
    const allowTrailingNote = absentSeverities?.size === 2 && !absentSeverities.has('note');
    const trailing = declared?.trailing;
    const absenceDeclared = !!declared && !hidesFinding(trailing, allowTrailingNote);
    if (summary) {
      const [, rawCount, rawSeverity] = summary;
      const count = /^\d/.test(rawCount) ? Number(rawCount) : countWords.indexOf(rawCount.toLowerCase()) + 1;
      const severity = rawSeverity.toLowerCase().replace(' ', '-');
      if (!absenceDeclared || !absentSeverities || absentSeverities.has(severity)
          || verdict.findings.filter((finding) => finding.severity === severity).length !== count) return false;
    }
    if (!heading && absenceDeclared && absentSeverities
        && verdict.findings.some((finding) => absentSeverities.has(finding.severity))) return false;
    if (section && !heading) {
      // A qualified declaration still allows structured entries for other severities.
      if (declaredAbsence === 'all' || (declaredAbsence && !entry)) {
        // Reject Markdown block syntax and check for findings outside a count summary.
        const allowNote = absenceDeclared && allowTrailingNote && declaredAbsence !== 'all' && !declaredAbsence.has('note');
        if (/^\s*(?:[|>]|(?:[-*+]|\d+[.)])(?:\s|$)|(?:-{2,}|={2,}|\*{3,}|_{3,})\s*$)/.test(line)
            || hidesFinding(summary ? trailing : clean, allowNote)) return false;
      }
      if (absenceDeclared && declaredAbsence !== 'all') {
        declaredAbsence = !absentSeverities || absentSeverities.size === 3 ? 'all' : absentSeverities;
      }
    }
    if (!entry) {
      // An ID at the start of prose or a table row is another finding,
      // not detail belonging to the previous entry. Unsupported forms fail closed.
      if (section && id) return false;
      // Prose may explain a declared finding, summarize a clean review, or declare a severity absent.
      if (section && !inFinding && !declaredAbsence && line.trim()) return false;
      continue;
    }
    const group = heading && /^(blocking|should[- ]fix|notes?)(?:\s+(?:findings|issues))?(?:\s*\([^)]*\))?\s*:?$/i.exec(clean)?.[1];
    const generic = heading && /^(?:review )?findings\s*:?$/i.test(clean);
    if (heading?.[1].length === 1 && !group && !generic) {
      section = null;
      inFinding = false;
      declaredAbsence = null;
      continue;
    }
    const explicit = /[([]\s*(blocking|should[- ]fix|note)\s*[)\]]/i.exec(clean)?.[1]?.toLowerCase().replace(' ', '-');
    if (!id) {
      if (heading) {
        if (!group && !generic && (explicit || section && heading[1].length > sectionLevel)) return false;
        section = group ? group.toLowerCase().replace(' ', '-').replace(/^notes$/, 'note') : generic ? 'findings' : null;
        sectionLevel = heading[1].length;
        inFinding = false;
        declaredAbsence = null;
      } else if (!inFinding && !absenceDeclared) {
        return false;
      }
      continue;
    }
    const severity = explicit || (section !== 'findings' && section) || (/^B\d+$/i.test(id) ? 'blocking' : /^S\d+$/i.test(id) ? 'should-fix' : /^N\d+$/i.test(id) ? 'note' : null);
    if (declaredAbsence === 'all' || declaredAbsence?.has(severity) || !severity || findings.has(id)) return false;
    findings.set(id, severity);
    inFinding = true;
    declaredAbsence = null;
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
      // Review artifacts must be regular files within this review's worktree,
      // including after symlink resolution. Never trust a root-checkout copy.
      const root = await fs.realpath(worktree);
      const read = async (relative, { optional = false } = {}) => {
        if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) throw new Error('invalid review path');
        const candidate = path.join(root, relative);
        if (optional) {
          // Only an absent entry is optional. A dangling symlink still fails the read.
          try { await fs.lstat(candidate); }
          catch (error) {
            if (error.code === 'ENOENT') return undefined;
            throw error;
          }
        }
        const file = await fs.realpath(candidate);
        if (!file.startsWith(root + path.sep) || !(await fs.stat(file)).isFile()) throw new Error('review file outside worktree or not a regular file');
        return fs.readFile(file, 'utf8');
      };
      const [legacyReport, raw] = await Promise.all([read(reportPath, { optional: true }), read(verdictPathFor(reportPath))]);
      let reportMd = legacyReport;
      const parsed = parseVerdict(raw);
      const mismatch = (field) => `verdict ${field} does not match reviewed implementation`;
      const errors = parsed.errors.map((error) => {
        const shaError = /^(base|head) must be a 7-40 character git SHA$/.exec(error);
        return shaError ? mismatch(shaError[1]) : error;
      });
      if (parsed.ok) {
        const expected = job.task.reviewOf;
        if (parsed.verdict.task !== expected.taskId) errors.push('verdict task does not match implementation');
        if (parsed.verdict.reviewer !== `${expected.agent}/${expected.model}`) errors.push('verdict reviewer does not match assigned reviewer');
        for (const field of ['base', 'head']) {
          const sha = expected[field];
          if (typeof sha !== 'string' || !sha.toLowerCase().startsWith(parsed.verdict[field].toLowerCase())) {
            errors.push(mismatch(field));
          }
        }
        if (legacyReport === undefined) reportMd = renderReviewReport(parsed.verdict);
        else if (!consistent(legacyReport, parsed.verdict)) errors.push('report/verdict findings inconsistent');
      }
      return { jobId: job.id, ...parsed, ok: errors.length === 0, reportMd, errors };
    } catch (error) {
      return { jobId: job.id, ok: false, verdict: null, errors: [`cannot read review files: ${error.message}`] };
    }
  }));
}
