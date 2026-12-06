import fs from 'node:fs';
import path from 'node:path';
import { createGateway, withDecisionLock } from './a2a-gateway.mjs';
import { readProjectFleet } from './assessment.mjs';
import { recordCoordination } from './coordination.mjs';
import { checkTaskPaths } from './mcp-guard.mjs';
import { resolveOwner } from './orchestrator-owner.mjs';
import * as P from './paths.mjs';
import { redactSecrets } from './strategy.mjs';

const fail = (error) => ({ ok: false, error });
const nonempty = (value) => typeof value === 'string' && value.trim().length > 0;
const cleanText = (value) => redactSecrets(value.trim()).slice(0, 2000);
// GW1 constructs the agent-card URL even when only its proposal store is used.
const proposalStore = (stateDir, now) => createGateway({ stateDir, now, baseUrl: 'http://127.0.0.1' }).proposals;

export function parseBrief(text) {
  const files = [];
  const acceptance = [];
  let objective = '';
  let verify = '';
  let section;
  let filesSeen = false;
  let verifySeen = false;
  let fence;
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker && marker[1][0] === fence.marker[0] && marker[1].length >= fence.marker.length && !marker[2].trim()) {
        if (fence.lines) verify = fence.lines.join('\n').trim();
        fence = undefined;
      } else {
        fence.lines?.push(line);
      }
      continue;
    }
    if (marker) {
      const capture = section === 'verify' && !verifySeen;
      fence = { marker: marker[1], lines: capture ? [] : null };
      if (capture) verifySeen = true;
      if (section === 'files') section = undefined;
      continue;
    }
    if (line.trimEnd() === 'Files:' && !filesSeen) {
      section = 'files';
      filesSeen = true;
      continue;
    }
    const heading = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)\s*$/);
    if (heading) {
      const [, level, title] = heading;
      if (level === '#' && title.startsWith('Task:') && !objective) objective = title.slice(5).trim();
      if (level.length <= 2 || section === 'files') {
        section = level === '##' && title === 'How to verify' ? 'verify'
          : level === '##' && title === 'Acceptance criteria' ? 'acceptance' : undefined;
      }
      continue;
    }
    if (section === 'files' && line.trim()) {
      const bullet = line.match(/^\s*[-*+]\s+(\S.*?)\s*$/);
      if (bullet) {
        // A brief can use Markdown inline code to quote a path.
        files.push(bullet[1].replace(/^`(.+)`$/, '$1'));
      } else {
        section = undefined;
      }
    }
    if (section === 'acceptance') {
      const item = line.match(/^\s*-\s+\[ \]\s+(\S.*?)\s*$/);
      if (item) acceptance.push(item[1]);
    }
  }
  if (!files.length) return { error: 'brief must have a Files: bullet list' };
  if (!verify) return { error: 'brief must have a nonempty fenced block under ## How to verify' };
  if (!objective) return { error: 'brief must have a nonempty # Task: title' };
  if (!acceptance.length) return { error: 'brief must have a - [ ] item under ## Acceptance criteria' };
  return { files, verify, objective, acceptance };
}

function tenantRoot(project, projectRoots) {
  // Match the gateway's tenant lookup: the first registered directory by name.
  if (!nonempty(project) || path.basename(project) !== project || project === '.' || project === '..') return null;
  for (const parent of projectRoots) {
    const projectRoot = path.resolve(parent, project);
    try {
      if (!fs.lstatSync(projectRoot).isDirectory()) continue;
    } catch {
      continue;
    }
    const checked = checkTaskPaths({ projectRoot }, { roots: [parent] });
    if (checked.ok) return checked.projectRoot;
  }
  return null;
}

function proposalOwner(projectRoot) {
  try {
    const fleet = projectRoot && readProjectFleet(projectRoot);
    if (fleet?.ok) return resolveOwner(fleet.policy).agent || 'claude';
  } catch { /* an unreadable fleet uses the legacy owner */ }
  return 'claude';
}

function withPendingProposal({ taskId, by, stateDir, now }, decide) {
  if (by !== undefined && (!nonempty(by) || /^hermes/i.test(by.trim()))) return fail('only the Orchestrator can decide A2A proposals');
  const proposals = proposalStore(stateDir, now);
  const proposal = proposals.get(taskId);
  if (!proposal) return fail('unknown A2A proposal');
  if (proposal.state !== 'proposed') return fail('A2A proposal must be in state proposed');

  return withDecisionLock(stateDir, (refreshLock) => {
    const pending = proposals.get(taskId);
    if (pending?.state !== 'proposed') return fail('A2A proposal must be in state proposed');
    return decide(proposals, pending, refreshLock);
  }, { onBusy: () => fail('an A2A proposal decision is already in progress') });
}

function recordDecision(record, { taskId, project, caller, state, updatedAt }, by) {
  try {
    const result = record({
      type: 'objective.proposal.decided', taskId, project, correlationId: taskId,
      actor: by, status: state, at: updatedAt, data: { taskId, project, caller }
    });
    if (result?.ok === true) return;
  } catch {
    // The decision is already saved. A notification failure cannot undo it.
  }
  try { fs.writeSync(process.stderr.fd, 'could not record the A2A proposal decision in the coordination log\n'); } catch {}
}

export function approveProposal({
  taskId, brief, note = '', by, stateDir = P.STATE_DIR, projectRoots = P.PROJECT_ROOTS,
  assessor, record = recordCoordination, now = () => new Date()
}) {
  return withPendingProposal({ taskId, by, stateDir, now }, (proposals, pending, refreshLock) => {
    if (pending.closed) return fail('a closed A2A proposal cannot be approved');
    const { project, caller, skill } = pending;
    const projectRoot = tenantRoot(project, projectRoots);
    if (!projectRoot) return fail('A2A proposal project is not registered');
    if (!nonempty(brief)) return fail('a brief is required');
    if (typeof note !== 'string') return fail('an approval note must be text');
    const checked = checkTaskPaths({ projectRoot, brief }, { roots: projectRoots });
    if (!checked.ok) return fail(checked.errors.join('; '));

    let text;
    try {
      text = fs.readFileSync(checked.brief, 'utf8');
    } catch {
      return fail('could not read the A2A proposal brief');
    }
    const parsed = parseBrief(text);
    if (parsed.error) return fail(parsed.error);
    const { objective, acceptance, files, verify } = parsed;
    const skillPrefix = project + '/';
    const capability = typeof skill === 'string' && skill.startsWith(skillPrefix) ? skill.slice(skillPrefix.length) : '';
    const decider = by ?? proposalOwner(projectRoot);
    const pkg = {
      id: taskId, project, projectRoot: checked.projectRoot, objective, deliverable: objective,
      acceptance, files, verify, taskType: 'core', capabilities: [capability || 'core'],
      impact: 'high', brief: checked.brief, base: 'main', channel: 'a2a', source: { a2a: taskId, caller },
      authorization: { by: decider, dispatch: true, at: now().toISOString(), note }
    };
    if (proposals.get(taskId)?.state !== 'proposed') return fail('A2A proposal must be in state proposed');
    if (!refreshLock()) return fail('the A2A proposal decision lock expired before submission');
    const submitted = assessor.submit(pkg, { channel: 'a2a' });
    if (!submitted.ok) return fail(submitted.detail || submitted.error);
    const assessmentId = submitted.job.id;
    const proposal = proposals.update(taskId, { state: 'approved', brief: checked.brief, assessmentId });
    recordDecision(record, proposal, decider);
    return { ok: true, proposal, assessmentId };
  });
}

export function rejectProposal({ taskId, note, by, stateDir = P.STATE_DIR, projectRoots = P.PROJECT_ROOTS, record = recordCoordination, now }) {
  return withPendingProposal({ taskId, by, stateDir, now }, (proposals, pending) => {
    if (!nonempty(note)) return fail('a rejection note is required');
    const decider = by ?? proposalOwner(tenantRoot(pending.project, projectRoots));
    const proposal = proposals.update(taskId, { state: 'rejected', reason: cleanText(note) });
    recordDecision(record, proposal, decider);
    return { ok: true, proposal };
  });
}

export function setProposalText({ taskId, question, summary, mergeCommit, closeFailed, stateDir = P.STATE_DIR, now }) {
  const texts = [question, summary, closeFailed].filter((value) => value !== undefined);
  if (texts.length !== 1 || !nonempty(texts[0])) return fail('provide one nonempty question, summary, or close-failed reason');
  if (summary !== undefined && (typeof mergeCommit !== 'string' || !/^[a-f0-9]{40}$/i.test(mergeCommit))) {
    return fail('a summary requires a 40-hex merge commit (--merged)');
  }
  if (summary === undefined && mergeCommit !== undefined) return fail('--merged requires a summary');
  const proposals = proposalStore(stateDir, now);
  if (closeFailed !== undefined) {
    const proposal = proposals.get(taskId);
    if (!proposal) return fail('unknown A2A proposal');
    if (proposal.state !== 'approved') {
      return fail('close-failed applies to approved proposals; use reject for a proposal that was never approved');
    }
  }
  const text = cleanText(texts[0]);
  const patch = question !== undefined ? { question: text }
    : summary !== undefined ? { summary: text, mergeCommit }
    : { reason: text, closed: 'failed' };
  const proposal = proposals.update(taskId, patch);
  return proposal ? { ok: true, proposal } : fail('unknown A2A proposal');
}
