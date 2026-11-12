// Hermes runtime audit — four separate facts, never inferred from docs:
// credential configured · MCP connected · evidence tool called · evidence
// used in an assessment. Shared by the CLI and the dashboard admin actions.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';
import { createAssessmentStore } from './assessment.mjs';
import { aaKeyInfo } from './keys.mjs';
import { readInstructionLines } from './hermes-instructions.mjs';

export function runtimeAudit({ home = P.HOME, hermesHome = path.join(home, '.hermes') } = {}) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  const user = process.env.USER || null;
  let cfgText = '';
  let cfgError = null;
  try { cfgText = fs.readFileSync(path.join(hermesHome, 'config.yaml'), 'utf8'); } catch (e) { cfgError = e.code || 'unreadable'; }
  const key = aaKeyInfo({ home });
  const ps = spawnSync('ps', ['-u', String(uid ?? ''), '-o', 'pid=,lstart=,args='], { encoding: 'utf8' }).stdout || '';
  const gateways = ps.split('\n')
    .filter((l) => /\.hermes/.test(l) && /python3 -I -c|gateway run/.test(l) && !/mcp_death_supervisor|kernel_runner/.test(l))
    .map((l) => l.trim().replace(/\s+/g, ' ').slice(0, 60));
  const logFile = path.join(hermesHome, 'logs', 'agent.log');
  let log = '';
  try { log = fs.readFileSync(logFile, 'utf8').slice(-4_000_000); } catch {}
  const registered = (server) => {
    const re = new RegExp(`MCP server '${server}'[^\\n]*registered (\\d+) tool`, 'g');
    let m; let last = null;
    while ((m = re.exec(log))) last = { tools: Number(m[1]), at: log.slice(Math.max(0, m.index - 200), m.index).split('\n').pop().slice(0, 23) };
    return last;
  };
  const sessionsDir = path.join(hermesHome, 'sessions');
  let aaCalls = 0;
  let assessCalls = 0;
  try {
    for (const name of fs.readdirSync(sessionsDir)) {
      let raw = '';
      try { raw = fs.readFileSync(path.join(sessionsDir, name), 'utf8'); } catch { continue; }
      aaCalls += (raw.match(/"(?:name|tool_name)"\s*:\s*"mcp__artificial_analysis__[a-z_]+"/g) || []).length;
      assessCalls += (raw.match(/"(?:name|tool_name)"\s*:\s*"mcp__agent2mind__assessment_submit"/g) || []).length;
    }
  } catch {}
  const store = createAssessmentStore();
  const used = store.list().flatMap((j) => (((j.steps || {}).evidence && j.steps.evidence.records) || [])
    .filter((r) => r.source === 'artificial-analysis' && r.status !== 'unavailable')
    .map((r) => ({ assessmentId: j.id, status: r.status, fetchedAt: r.fetchedAt })));
  const instructions = readInstructionLines(cfgText);
  let wanted = [];
  try { wanted = fs.readFileSync(path.join(P.ROOT, 'docs', 'hermes-supervisor-instructions.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')); } catch {}
  const aaReg = registered('artificial-analysis');
  const a2mReg = registered('agent2mind');
  return {
    account: { user, uid, home, hermesHome },
    gateways,
    config: { readable: !cfgError, error: cfgError, hasArtificialAnalysis: /^\s{2}artificial-analysis\s*:/m.test(cfgText), hasAgent2mind: /^\s{2}agent2mind\s*:/m.test(cfgText) },
    facts: {
      credentialConfigured: { value: key.found, source: key.source || null },
      mcpConnected: { value: !!aaReg, detail: aaReg, from: logFile },
      evidenceToolCalled: { value: aaCalls > 0, calls: aaCalls, from: sessionsDir },
      evidenceUsedInAssessment: { value: used.length > 0, records: used.length, latest: used.slice(-1)[0] || null, from: store.file }
    },
    agent2mindMcp: { registered: a2mReg, hasAssessmentTools: a2mReg ? a2mReg.tools >= 12 : false, assessmentSubmitCalls: assessCalls },
    instructions: { entries: instructions.length, policyLines: wanted.length, policyLinesPresent: wanted.filter((l) => instructions.includes(l)).length }
  };
}


export function runtimeAuditText(r) {
  const yes = (v) => (v ? 'yes' : 'NO ');
  return [
    `account   ${r.account.user} (uid ${r.account.uid})  hermes home ${r.account.hermesHome}`,
    `gateway   ${r.gateways.length ? r.gateways.join('\n          ') : 'none running for this account'}`,
    `config    ${r.config.readable ? 'readable' : 'unreadable: ' + r.config.error}; artificial-analysis ${yes(r.config.hasArtificialAnalysis)}; agent2mind ${yes(r.config.hasAgent2mind)}`,
    `AA        credential configured  ${yes(r.facts.credentialConfigured.value)} ${r.facts.credentialConfigured.source || ''}`,
    `          MCP connected          ${yes(r.facts.mcpConnected.value)} ${r.facts.mcpConnected.detail ? r.facts.mcpConnected.detail.tools + ' tools at ' + r.facts.mcpConnected.detail.at : ''}`,
    `          evidence tool called   ${yes(r.facts.evidenceToolCalled.value)} ${r.facts.evidenceToolCalled.calls} call(s) by the Hermes LLM in sessions`,
    `          used in assessment     ${yes(r.facts.evidenceUsedInAssessment.value)} ${r.facts.evidenceUsedInAssessment.records} record(s) in ${r.facts.evidenceUsedInAssessment.from}`,
    `agent2mind MCP  ${r.agent2mindMcp.registered ? r.agent2mindMcp.registered.tools + ' tools at ' + r.agent2mindMcp.registered.at : 'not registered in this log'}; assessment tools ${yes(r.agent2mindMcp.hasAssessmentTools)} (restart the gateway after an MCP upgrade)`,
    `instructions    ${r.instructions.entries} coding_instructions; ${r.instructions.policyLinesPresent}/${r.instructions.policyLines} canonical policy lines present`
  ].join('\n');
}
