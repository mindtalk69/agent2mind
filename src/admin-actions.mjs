// Dashboard admin actions — a fixed allowlist, run as the dashboard's own
// account (orca under systemd). Nothing here uses sudo or accepts a command,
// path or argument from the browser: a request names an action id and, for a
// write, carries the confirmation and the preview token it is applying.
//
// Root-only operations (restarting agent2mind.service itself) stay on the
// existing root path unit in src/service.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';
import { injectInstructions, parseInstructionFile } from './hermes-instructions.mjs';
import { runtimeAudit, runtimeAuditText } from './hermes-runtime.mjs';
import { redactSecrets } from './strategy.mjs';

export const PREVIEW_TTL_MS = 15 * 60 * 1000;
export const INSTRUCTIONS_FILE = path.join(P.ROOT, 'docs', 'hermes-supervisor-instructions.txt');
const GATEWAY_UNIT = /^[A-Za-z0-9_.@:-]+$/.test(process.env.A2M_SERVICE_HERMES_UNIT || '') ? process.env.A2M_SERVICE_HERMES_UNIT : 'hermes-gateway.service';

export const ADMIN_ACTIONS = Object.freeze([
  { id: 'hermes-runtime', label: 'Audit Hermes runtime', kind: 'read', detail: 'credential · MCP connected · tool called · used in assessment; prints no secrets' },
  { id: 'hermes-instructions-preview', label: 'Preview Hermes instructions', kind: 'read', detail: 'dry run of docs/hermes-supervisor-instructions.txt against this account\'s profile' },
  { id: 'hermes-instructions-apply', label: 'Apply Hermes instructions', kind: 'write', requires: 'hermes-instructions-preview', detail: 'writes agent.coding_instructions with a 600 backup; only the previewed change' },
  { id: 'hermes-gateway-restart', label: 'Restart Hermes gateway', kind: 'write', detail: `systemctl --user restart ${GATEWAY_UNIT} for this account` }
]);

export function serviceAccount() {
  const info = os.userInfo();
  return { user: info.username, uid: info.uid, home: info.homedir, hermesHome: path.join(info.homedir, '.hermes') };
}

export function defaultAdminLog() {
  return process.env.AGENT2MIND_ADMIN_LOG || path.join(P.STATE_DIR, 'admin-actions.jsonl');
}

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

function planInstructions({ configFile, instructionsFile }) {
  const raw = fs.readFileSync(configFile, 'utf8');
  const { entries, supersedes } = parseInstructionFile(fs.readFileSync(instructionsFile, 'utf8'));
  let result;
  let createKey = false;
  try { result = injectInstructions(raw, entries, { remove: supersedes }); }
  catch (e) {
    if (!/coding_instructions/.test(e.message)) throw e;
    // The profile has an agent block but no list yet: create it, and say so.
    result = injectInstructions(raw, entries, { remove: supersedes, createKey: true });
    createKey = true;
  }
  return { raw, result, createKey, token: sha(raw + '\n' + JSON.stringify([result.added, result.removed])) };
}

export function createAdminActions({
  account = serviceAccount(),
  instructionsFile = INSTRUCTIONS_FILE,
  log = defaultAdminLog(),
  spawnImpl = spawnSync,
  audit = runtimeAudit,
  now = () => Date.now()
} = {}) {
  const previews = new Map(); // token -> { at }
  const last = new Map();     // action -> result summary
  let busy = null;
  const configFile = path.join(account.hermesHome, 'config.yaml');

  const record = (entry) => {
    const row = { at: new Date(now()).toISOString(), account: account.user, ...entry };
    last.set(entry.action, row);
    try {
      fs.mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
      fs.appendFileSync(log, JSON.stringify(row) + '\n', { mode: 0o600 });
    } catch { /* the in-memory result is still returned */ }
    return row;
  };

  const handlers = {
    'hermes-runtime': () => {
      const r = audit({ home: account.home, hermesHome: account.hermesHome });
      return { ok: true, summary: `${r.instructions.policyLinesPresent}/${r.instructions.policyLines} policy lines; assessment tools ${r.agent2mindMcp.hasAssessmentTools ? 'yes' : 'no'}; AA credential ${r.facts.credentialConfigured.value ? 'yes' : 'no'}`, output: runtimeAuditText(r), data: r };
    },
    'hermes-instructions-preview': () => {
      const plan = planInstructions({ configFile, instructionsFile });
      const nothing = !plan.result.added.length && !plan.result.removed.length;
      if (!nothing) previews.set(plan.token, { at: now() });
      const lines = [
        `${configFile}: ${plan.result.added.length} to add, ${plan.result.removed.length} superseded to remove, ${plan.result.skipped} already present${plan.createKey ? ' (creates agent.coding_instructions)' : ''}`,
        ...plan.result.removed.map((t) => '  - ' + t),
        ...plan.result.added.map((t) => '  + ' + t)
      ];
      return { ok: true, summary: nothing ? 'already up to date' : `${plan.result.added.length} to add, ${plan.result.removed.length} to remove`, output: lines.join('\n'), previewToken: nothing ? null : plan.token, upToDate: nothing };
    },
    'hermes-instructions-apply': ({ previewToken }) => {
      const seen = previewToken && previews.get(previewToken);
      if (!seen || now() - seen.at > PREVIEW_TTL_MS) return { ok: false, status: 409, error: 'preview_required', summary: 'run Preview first (a preview is valid for 15 minutes)' };
      const plan = planInstructions({ configFile, instructionsFile });
      if (plan.token !== previewToken) return { ok: false, status: 409, error: 'preview_stale', summary: 'the profile or instructions changed since the preview; preview again' };
      const backup = backupFile(configFile);
      fs.writeFileSync(configFile, plan.result.text);
      previews.delete(previewToken);
      return { ok: true, summary: `added ${plan.result.added.length}, removed ${plan.result.removed.length}; backup ${backup}; restart the Hermes gateway to load them`, output: `backup ${backup}`, backup };
    },
    'hermes-gateway-restart': () => {
      const env = { ...process.env, XDG_RUNTIME_DIR: `/run/user/${account.uid}`, DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${account.uid}/bus` };
      const run = spawnImpl('systemctl', ['--user', 'restart', GATEWAY_UNIT], { encoding: 'utf8', timeout: 60000, env });
      const show = spawnImpl('systemctl', ['--user', 'show', GATEWAY_UNIT, '--property=ActiveState,ActiveEnterTimestamp', '--no-pager'], { encoding: 'utf8', timeout: 5000, env });
      const state = String((show && show.stdout) || '').trim().replace(/\n/g, ' · ');
      if (run.error || run.status !== 0) {
        const why = run.error ? run.error.message : String(run.stderr || '').trim().split('\n').slice(-2).join(' ');
        return { ok: false, status: 502, error: 'restart_failed', summary: `${GATEWAY_UNIT} did not restart for ${account.user}: ${why}`.slice(0, 400), output: state };
      }
      return { ok: true, summary: `${GATEWAY_UNIT} restarted for ${account.user}${state ? ' · ' + state : ''}; run the audit in ~20s to confirm MCP registration`, output: state };
    }
  };

  return {
    account,
    list() {
      return ADMIN_ACTIONS.map((a) => ({ ...a, last: last.get(a.id) || null }));
    },
    run(id, { confirm = false, previewToken = null } = {}) {
      const action = ADMIN_ACTIONS.find((a) => a.id === id);
      if (!action) return { ok: false, status: 404, error: 'unknown_action', allowed: ADMIN_ACTIONS.map((a) => a.id) };
      if (action.kind === 'write' && confirm !== true) return { ok: false, status: 400, error: 'confirmation_required', summary: `${action.label} changes this account's Hermes setup; confirm it` };
      if (busy) return { ok: false, status: 409, error: 'busy', summary: `${busy} is still running` };
      busy = id;
      try {
        let out;
        try { out = handlers[id]({ previewToken }); }
        catch (e) { out = { ok: false, status: 500, error: e.code || 'action_failed', summary: String((e && e.message) || e).slice(0, 300) }; }
        const output = out.output ? redactSecrets(String(out.output)).slice(0, 20000) : '';
        const row = record({ action: id, ok: !!out.ok, error: out.error || null, summary: out.summary || '' });
        const { data, ...rest } = out;
        return { ...rest, output, action: id, at: row.at, account: account.user };
      } finally { busy = null; }
    }
  };
}
