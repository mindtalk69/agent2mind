import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as P from './paths.mjs';
import { dispatcherBranches, probeBin } from './scan.mjs';
import { envVar, runEnvVar, runTemplate } from './agents.mjs';
import { ORCA_AGENT } from './orca-deploy.mjs';
import { compose } from './strategy.mjs';
import { HEADLESS } from './headless.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
const flagRe = (id) => new RegExp(`^\\s*${String(id).replace(/[^a-z0-9_-]/gi, '')}\\)`, 'm');
const pass = (id, label, detail) => ({ id, label, status: 'pass', detail });
const warn = (id, label, detail, step) => ({ id, label, status: 'warn', detail, step });
const fail = (id, label, detail, step) => ({ id, label, status: 'fail', detail, step });
const skip = (id, label, detail) => ({ id, label, status: 'skip', detail });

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
      : [`# no advertised catalog was found for ${a.id}`, `# check ${a.bin || a.id} --help / its provider config, then choose a model`]
  };
}
function dispatcherStep(a, run) {
  if (!run) {
    return {
      id: 'dispatcher',
      title: `Register a run template for ${a.id}`,
      why: `agent-dispatch needs ${runEnvVar(a.id)} to launch this CLI.`,
      commands: [`# register ${a.id} with a headless.run argv prefix, then Apply and verify with a live test`]
    };
  }
  return {
    id: 'dispatcher',
    title: 'Install the generic dispatcher fallback once',
    why: `agent-dispatch needs generic run-template support to read ${runEnvVar(a.id)}.`,
    commands: [
      `node tools/patch-dispatcher.mjs --agent generic --out ~/agent-dispatch.new`,
      `sudo cp -p /usr/local/bin/agent-dispatch /usr/local/bin/agent-dispatch.bak.$(date +%Y%m%d-%H%M%S)`,
      `sudo install -m 755 ~/agent-dispatch.new /usr/local/bin/agent-dispatch`,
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

function runLiveCommand(bin, args, options) {
  return execFileSync('bash', [
    '-c', '[ -f "$1" ] && . "$1"; shift; exec "$@"', 'a2m-live', P.ENV_FILE, bin, ...args
  ], options);
}

export function liveCheck(run, flags, runLive = runLiveCommand) {
  const label = 'live headless test';
  if (!Array.isArray(run) || !run.length) return fail('live', label, 'no run template is configured');
  let cwd;
  try {
    cwd = fs.mkdtempSync(path.join(tmpdir(), 'a2m-headless-'));
    const [bin, ...prefix] = run;
    const prompt = 'Reply with exactly: OK';
    let args;
    if (prefix.includes('{flags}') || prefix.includes('{prompt}')) {
      args = [];
      for (const token of prefix) {
        if (token === '{flags}') args.push(...flags);
        else if (token === '{prompt}') args.push(prompt);
        else args.push(token);
      }
      if (!prefix.includes('{prompt}')) args.push(prompt);
    } else {
      args = [...prefix, ...flags, prompt];
    }
    const output = String(runLive(bin, args, { cwd, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }));
    // Kilo can exit 0 on provider errors, so require OK on stdout as well.
    const result = output.includes('OK') ? pass('live', label, 'the CLI exited successfully and returned OK')
      : fail('live', label, 'stdout did not contain OK');
    return { ...result, output: output.slice(0, 200) };
  } catch (error) {
    const output = String(error?.stdout || error?.stderr || error?.message || error).slice(0, 200);
    return { ...fail('live', label, 'the live command could not complete successfully'), output };
  } finally {
    if (cwd) fs.rmSync(cwd, { recursive: true, force: true });
  }
}

// Verify stays read-only and sends no prompt unless live is explicitly requested.
export function verifyAgent(agent, { strategy = {}, probe = null, dispatcher = null, orcaId = null, live = false, runLive = runLiveCommand } = {}) {
  const checks = [];
  const steps = [];
  const a = agent || {};
  const s = strategy || {};
  const isA2a = a.runtime === 'a2a';
  const headless = { ...HEADLESS[a.id], ...a.headless };
  const runProbe = isA2a || !a.ready ? { found: false } : (probe || probeBin(a.bin, { helpArgs: headless.helpArgs }));
  const selected = String(s.model || a.model?.value || '').trim();
  const advertised = Array.isArray(a.advertised) ? a.advertised : [];

  if (isA2a) {
    // An A2A agent has no CLI binary to probe; its readiness is its configured endpoint.
    for (const [id, label] of [['binary', 'binary'], ['cli', 'CLI startup'], ['flag', 'model flag'], ['headless', 'headless command']]) {
      checks.push(skip(id, label, 'A2A agent: no CLI binary'));
    }
    checks.push(a.ready
      ? pass('a2a-endpoint', 'A2A endpoint', 'the configured endpoint is ready')
      : fail('a2a-endpoint', 'A2A endpoint', a.note || 'the A2A endpoint is not ready'));
  } else {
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

    if (Array.isArray(headless.required) && typeof headless.command === 'string') {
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
  }

  if (!isA2a) {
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
  }

  if (!a.flag) checks.push(skip('model', 'model', 'vendor-managed; model lives in the vendor profile'));
  else if (!selected) { checks.push(fail('model', 'model', 'no model is selected')); steps.push(modelStep(a, selected, advertised)); }
  else if (!advertised.length) checks.push(warn('model', 'model', `${selected} selected; no advertised catalog to compare`));
  else if (!advertised.includes(selected)) { checks.push(fail('model', 'model', `${selected} is not advertised by ${a.bin || a.id}`)); steps.push(modelStep(a, selected, advertised)); }
  else checks.push(pass('model', 'model', `${selected} is advertised by ${a.bin || a.id}`));

  const dispatchRaw = dispatcher == null ? read(P.DISPATCH) : String(dispatcher);
  // Callers may supply just a branch fragment instead of a full dispatcher.
  const dispatchSource = dispatcher != null && /^\s*[a-z][a-z0-9_-]*\)/.test(dispatchRaw)
    ? `run_agent() {\n${dispatchRaw}\n}` : dispatchRaw;
  const { ids: branches, generic } = dispatcherBranches(dispatchSource);
  const run = runTemplate(a);
  if (isA2a) {
    // Dispatch goes through the runtime adapter's a2a runtime, not a CLI branch or run template.
    checks.push(a.dispatchable !== false
      ? pass('dispatcher', 'dispatcher', 'the runtime adapter dispatches this agent over A2A')
      : fail('dispatcher', 'dispatcher', `${a.id} is marked dispatch unsupported in the roster`));
  } else if (dispatcher == null && !dispatchRaw) {
    checks.push(warn('dispatcher', 'dispatcher', `no dispatcher text is available at ${P.DISPATCH}`));
  } else if (branches.has(a.id) && a.dispatchable !== false) {
    checks.push(pass('dispatcher', 'dispatcher', `agent-dispatch has a ${a.id}) branch`));
    const flagsVar = envVar(a.id);
    const branchLine = dispatchRaw.split('\n').find((l) => flagRe(a.id).test(l)) || '';
    if (new RegExp(`\\b${flagsVar}\\b`).test(branchLine)) {
      checks.push(pass('dispatcher-flags', 'dispatcher flags', `${flagsVar} is passed through the ${a.id}) branch`));
    } else {
      checks.push(warn('dispatcher-flags', 'dispatcher flags', `the ${a.id}) branch never reads ${flagsVar}; a model or flags set here would not reach ${a.bin}`));
      steps.push(flagsStep(a, flagsVar));
    }
  } else if (branches.has(a.id)) {
    checks.push(fail('dispatcher', 'dispatcher', `${a.id} is marked dispatch unsupported in the roster`));
  } else if (generic && run) {
    checks.push(pass('dispatcher', 'dispatcher', `agent-dispatch can run ${runEnvVar(a.id)} from env.sh`));
  } else {
    checks.push(fail('dispatcher', 'dispatcher', `no ${a.id}) branch in agent-dispatch and ${run ? 'the generic fallback is missing' : 'no run template is configured'}`));
    steps.push(dispatcherStep(a, run));
  }

  if (live) checks.push(isA2a
    ? skip('live', 'live headless test', 'A2A dispatch does not use a CLI run template')
    : liveCheck(run, compose({ ...s, id: a.id }).split(/\s+/).filter(Boolean), runLive));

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
    summary: failures ? `${failures} blocking check(s)` : warnings ? `${warnings} warning(s)` : live ? 'all checks passed' : 'all static checks passed',
    checks, manual: steps, context7,
    note: live ? 'Live verification checks for an OK response from the configured command.'
      : 'Static checks only. They do not prove authentication or a model response; run a tiny live task before marking verified.'
  };
}
