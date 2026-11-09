import fs from 'node:fs';
import * as P from './paths.mjs';
import { probeBin } from './scan.mjs';
import { envVar } from './agents.mjs';
import { ORCA_AGENT } from './orca-deploy.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const flagRe = (id) => new RegExp(`^\\s*${String(id).replace(/[^a-z0-9_-]/gi, '')}\\)`, 'm');
const pass = (id, label, detail) => ({ id, label, status: 'pass', detail });
const warn = (id, label, detail, step) => ({ id, label, status: 'warn', detail, step });
const fail = (id, label, detail, step) => ({ id, label, status: 'fail', detail, step });
const skip = (id, label, detail) => ({ id, label, status: 'skip', detail });

import { HEADLESS } from './headless.mjs';

function installStep(a) {
  return {
    id: 'install',
    title: `Install or link ${a.bin} for the orca account`,
    why: `${a.bin} is not executable in the service PATH, so neither the dashboard nor agent-dispatch can launch it.`,
    commands: [
      `command -v ${a.bin}`,
      `# install ${a.bin} under /home/orca (user prefix), not as mlk and not with sudo`,
      `sudo systemctl restart agent2mind`,
      `# then re-run Verify`
    ]
  };
}
function flagStep(a) {
  return {
    id: 'flag',
    title: `Confirm the model flag for ${a.id}`,
    why: `The configured flag ${a.flag || '(none)'} was not found in ${a.bin} --help.`,
    commands: [
      `${a.bin} --help | head -80`,
      `# use Context7/Hermes for the CLI's current model flag`,
      `# update the model flag in Fleet, then Apply`
    ]
  };
}
function modelStep(a, selected, advertised) {
  return {
    id: 'model',
    title: `Select an advertised model for ${a.id}`,
    why: `The selected model ${selected || '(none)'} is not in the agent's advertised catalog.`,
    commands: advertised.length
      ? [`# advertised models: ${advertised.join(' ')}`, `# Fleet -> ${a.id} -> model -> choose one -> Apply`]
      : [`# no advertised catalog was found for ${a.id}`, `# check ${a.bin} --help / its provider config, then choose a model`]
  };
}
function dispatcherStep(a) {
  return {
    id: 'dispatcher',
    title: `Add a dispatcher branch for ${a.id}`,
    why: `agent-dispatch has no ${a.id}) branch, so automatic dispatch cannot start this CLI.`,
    commands: [
      `sudoedit /usr/local/bin/agent-dispatch`,
      `# add a ${a.id}) branch under run_agent(); use the CLI's real headless command`,
      ...(a.headless ? [`# headless contract: ${a.headless.command}`] : []),
      `# or keep the shared file untouched: node tools/patch-dispatcher.mjs --out ~/bin/agent-dispatch`,
      `sudo bash -n /usr/local/bin/agent-dispatch`,
      `sudo systemctl restart agent2mind`,
      `# then re-run Verify`
    ]
  };
}
function flagsStep(a, flagsVar) {
  return {
    id: 'dispatcher-flags',
    title: `Pass ${flagsVar} through the ${a.id}) branch`,
    why: `The ${a.id}) branch in agent-dispatch never reads ${flagsVar}, so a model or flags chosen in agent2mind never reach ${a.bin}.`,
    commands: [
      `sudoedit /usr/local/bin/agent-dispatch`,
      `# ${a.id}) branch: reference \${${flagsVar}:-} the way the other branches do`,
      `sudo bash -n /usr/local/bin/agent-dispatch`,
      `# then re-run Verify`
    ]
  };
}
function orcaStep(a) {
  return {
    id: 'orca',
    title: `Orca has no launch id for ${a.id}`,
    why: `The CLI may work manually, but Orca Deploy cannot start it until Orca exposes an agent id.`,
    commands: [
      `orca agent-context --json | grep -i ${a.id} || true`,
      `# manual fallback: run the CLI in the project yourself`
    ]
  };
}

function headlessStep(a, h, missing = []) {
  return {
    id: 'headless',
    title: `Use the documented headless command for ${a.id}`,
    why: missing.length
      ? `The ${a.id} subcommand help is missing: ${missing.join(', ')}. Top-level --help is not enough for headless use.`
      : `The ${a.id} headless contract is available; use the documented command.`,
    commands: [
      `${a.bin} ${(h.helpArgs || ['--help']).join(' ')}`,
      ...(h.env || []).map((e) => `export ${e}`),
      h.command.replace('$prompt', '"Say exactly: ok"'),
      `# docs: ${h.docs}`
    ]
  };
}

// Static, deterministic verification. It never sends a model prompt; the
// operator gets explicit copyable steps for anything agent2mind cannot do.
export function verifyAgent(agent, { strategy = {}, probe = null, dispatcher = null, orcaId = null } = {}) {
  const checks = [];
  const steps = [];
  const a = agent || {};
  const s = strategy || {};
  const headless = a.headless || HEADLESS[a.id] || null;
  const runProbe = a.ready ? (probe || probeBin(a.bin, { helpArgs: headless ? (headless.helpArgs || ['--help']) : ['--help'] })) : { found: false };
  const selected = String(s.model || a.model?.value || '').trim();
  const advertised = Array.isArray(a.advertised) ? a.advertised : [];

  if (a.ready && a.binPath) checks.push(pass('binary', 'binary', a.binPath));
  else { checks.push(fail('binary', 'binary', `${a.bin || a.id} is not on the service PATH`)); steps.push(installStep(a)); }

  if (!a.ready) checks.push(skip('cli', 'CLI startup', 'cannot run --help until the binary is installed'));
  else if (runProbe && runProbe.found) {
    checks.push(runProbe.version
      ? pass('cli', 'CLI startup', `${runProbe.version} responds to --version`)
      : warn('cli', 'CLI startup', '--version returned no value; --help may still work'));
  } else {
    checks.push(fail('cli', 'CLI startup', '--help / --version did not run'));
    steps.push({ id: 'cli', title: `Run ${a.bin} --help manually`, why: 'The CLI did not return help/version output.', commands: [`${a.bin} --help`, `${a.bin} --version`] });
  }

  if (!a.flag) checks.push(skip('flag', 'model flag', 'vendor-managed; no model flag is expected'));
  else if (!runProbe || !runProbe.modelFlag) { checks.push(fail('flag', 'model flag', `${a.flag} was not found in --help`)); steps.push(flagStep(a)); }
  else checks.push(pass('flag', 'model flag', `${runProbe.modelFlag} found in --help`));

  if (headless) {
    const help = String(runProbe.help || '');
    const missing = headless.required.filter((f) => !help.includes(f));
    if (!runProbe.found) {
      checks.push(skip('headless', 'headless command', 'cannot inspect the subcommand help until the binary is installed'));
    } else if (missing.length) {
      checks.push(fail('headless', 'headless command', `subcommand help is missing ${missing.join(', ')}`));
      steps.push(headlessStep(a, headless, missing));
    } else {
      checks.push(pass('headless', 'headless command', headless.command));
    }
  } else {
    checks.push(skip('headless', 'headless command', 'no curated headless contract for this CLI'));
  }

  if (a.research && a.research.status !== 'fixed') {
    const why = a.research.error || 'headless documentation was not found';
    checks.push(warn('research', 'headless research', why));
    steps.push({
      id: 'research',
      title: `Find the headless command for ${a.id}`,
      why,
      commands: [
        `${a.bin} --help`,
        `# Context7 / web evidence: ${a.research.docs || 'no documentation URL recorded'}`,
        `# then update the headless contract before verifying`
      ]
    });
  } else {
    checks.push(a.research && a.research.status === 'fixed'
      ? pass('research', 'headless research', `${a.research.source || 'research'} found a documented command`)
      : skip('research', 'headless research', 'not researched'));
  }

  if (!a.flag) checks.push(skip('model', 'model', 'vendor-managed; model lives in the vendor profile'));
  else if (!selected) { checks.push(fail('model', 'model', 'no model is selected')); steps.push(modelStep(a, selected, advertised)); }
  else if (!advertised.length) checks.push(warn('model', 'model', `${selected} selected; no advertised catalog to compare`));
  else if (!advertised.includes(selected)) { checks.push(fail('model', 'model', `${selected} is not advertised by ${a.bin}`)); steps.push(modelStep(a, selected, advertised)); }
  else checks.push(pass('model', 'model', `${selected} is advertised by ${a.bin}`));

  const dispatchRaw = dispatcher == null ? read(P.DISPATCH) : String(dispatcher);
  const hasBranch = flagRe(a.id).test(dispatchRaw);
  if (hasBranch && a.dispatchable !== false) {
    checks.push(pass('dispatcher', 'dispatcher', `agent-dispatch has a ${a.id}) branch`));
    const flagsVar = envVar(a.id);
    const branchLine = dispatchRaw.split('\n').find((l) => flagRe(a.id).test(l)) || '';
    if (new RegExp(`\\b${flagsVar}\\b`).test(branchLine)) {
      checks.push(pass('dispatcher-flags', 'dispatcher flags', `${flagsVar} is passed through the ${a.id}) branch`));
    } else {
      checks.push(warn('dispatcher-flags', 'dispatcher flags', `the ${a.id}) branch never reads ${flagsVar}; a model or flags set here would not reach ${a.bin}`));
      steps.push(flagsStep(a, flagsVar));
    }
  } else {
    checks.push(fail('dispatcher', 'dispatcher', a.dispatchable === false ? 'no dispatcher branch; agent-dispatch cannot schedule it' : `no ${a.id}) branch in agent-dispatch`));
    steps.push(dispatcherStep(a));
  }

  const supported = orcaId === null ? !!ORCA_AGENT[a.id] : !!orcaId;
  if (supported) checks.push(pass('orca', 'Orca deploy', `agent id ${ORCA_AGENT[a.id] || orcaId}`));
  else { checks.push(warn('orca', 'Orca deploy', 'no Orca agent id; Deploy will skip it')); steps.push(orcaStep(a)); }

  const failures = checks.filter((c) => c.status === 'fail').length;
  const warnings = checks.filter((c) => c.status === 'warn').length;
  const context7 = steps.filter((x) => ['flag', 'cli', 'model', 'headless'].includes(x.id)).map((x) => ({
    library: a.id,
    query: `${a.bin} CLI ${x.id === 'model' ? 'model list/model flag' : x.id === 'flag' ? 'model flag' : 'authentication'} documentation`
  }));
  return {
    agent: a.id, model: selected || null, checkedAt: new Date().toISOString(),
    ok: failures === 0, status: failures ? 'blocked' : warnings ? 'needs_attention' : 'ready',
    summary: failures ? `${failures} blocking check(s)` : warnings ? `${warnings} warning(s)` : 'all static checks passed',
    checks, manual: steps, context7,
    note: 'Static checks only. They do not prove authentication or a model response; run a tiny live task before marking verified.'
  };
}
