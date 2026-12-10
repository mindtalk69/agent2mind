import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const CSS_SRC = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');

// projectRolesCell / projectRolesPending / relDispatchTime are pure, so the
// tests evaluate them from the app.js source text instead of booting the
// dashboard. onProjectRoleChange is extracted the same way with its globals
// (fetch, S, renderProjects, toast) injected as parameters.
function loadRolesCell() {
  const start = APP_SRC.indexOf('const PROJECT_ROLES = [');
  assert.ok(start !== -1, 'PROJECT_ROLES found in app.js');
  const end = APP_SRC.indexOf('\nlet ownerProfilesFlight', start);
  assert.ok(end !== -1, 'roles cell body bounded');
  return new Function(`${APP_SRC.slice(start, end)}; return { projectRolesCell, projectRolesPending, relDispatchTime };`)();
}
const { projectRolesCell, projectRolesPending, relDispatchTime } = loadRolesCell();

function loadRoleHandler() {
  const start = APP_SRC.indexOf('async function onProjectRoleChange(e)');
  assert.ok(start !== -1, 'onProjectRoleChange found in app.js');
  const endMark = "\ndocument.addEventListener('change', onProjectRoleChange);";
  const end = APP_SRC.indexOf(endMark, start);
  assert.ok(end !== -1, 'role handler body bounded');
  const src = APP_SRC.slice(start, end);
  return (fetch, S, renderProjects, toast) =>
    new Function('fetch', 'S', 'renderProjects', 'toast', `${src}; return onProjectRoleChange;`)(fetch, S, renderProjects, toast);
}
const makeHandler = loadRoleHandler();

const ROLE_PROFILES = {
  orchestrator: {
    profiles: {
      default: { agent: 'claude', provider: 'p1', model: 'm1' },
      'gpt-lead': { agent: 'codex', provider: 'p1', model: 'm2' },
    },
    default: 'default',
  },
  decision: {
    profiles: {
      default: { provider: 'jev' },
      'jev-strict': { provider: 'jev', fallback: [] },
    },
    default: 'default',
  },
  reviewer: {
    profiles: {
      default: { mode: 'lanes' },
      'rev-deep': { mode: 'dedicated', agent: 'codex' },
    },
    default: 'senior',
  },
};

// The <select> tag plus its trailing saved-value badge (if any) for one key.
function selectChunk(html, key) {
  const at = html.indexOf(`data-project-role="${key}"`);
  assert.ok(at !== -1, `${key} select rendered`);
  const tagStart = html.lastIndexOf('<select', at);
  const tagEnd = html.indexOf('</select>', at);
  const after = html.slice(tagEnd);
  const badgeEnd = after.startsWith('</select><span class="role-saved"')
    ? after.indexOf('</span>') + '</span>'.length
    : '</select>'.length;
  return html.slice(tagStart, tagEnd + badgeEnd);
}

test('O select marks the strategy value', () => {
  const html = projectRolesCell({ name: 'proj', fleet: {} }, { policy: { orchestrator: 'gpt-lead' } }, ROLE_PROFILES);
  assert.ok(html.includes('<option value="gpt-lead" selected>'), 'strategy profile selected');
  assert.ok(selectChunk(html, 'orchestrator').includes('<option value="">default (default)</option>'), 'blank default option present');
  assert.ok(!selectChunk(html, 'orchestrator').includes('<option value="" selected>'), 'blank option not selected when a strategy profile is set');
  assert.ok(html.includes('aria-label="Orchestrator profile for proj"'), 'orchestrator aria-label names the project');
  assert.ok(html.includes('data-role-project="proj"'), 'select carries the project name');
});

test('D and R render from their profiles with default first', () => {
  const html = projectRolesCell({ name: 'proj', fleet: {} }, { policy: {} }, ROLE_PROFILES);
  for (const [key, first] of [['decision', 'default (default)'], ['reviewer', 'default (senior)']]) {
    const chunk = selectChunk(html, key);
    assert.ok(chunk.includes(`<option value="" selected>${first}</option>`), `${key} default option first with the default name`);
    assert.ok(chunk.includes('<option value="" selected>'), `${key} blank option selected when strategy is default`);
  }
  assert.ok(html.indexOf('<option value="">default (default)</option>') < html.indexOf('<option value="jev-strict"'), 'D default option precedes profile names');
  assert.ok(html.indexOf('<option value="">default (senior)</option>') < html.indexOf('<option value="rev-deep"'), 'R default option precedes profile names');
  assert.ok(html.includes('aria-label="Decision profile for proj"'), 'decision aria-label names the project');
  assert.ok(html.includes('aria-label="Reviewer profile for proj"'), 'reviewer aria-label names the project');
});

test('saved fleet value appears in the pending badge title', () => {
  const html = projectRolesCell(
    { name: 'proj', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: 'gpt-lead' } },
    ROLE_PROFILES,
  );
  assert.ok(!html.includes('owner-badge'), 'old owner badge markup is gone');
  assert.ok(!selectChunk(html, 'orchestrator').includes('role-saved'), 'no saved badge when values match');
  const pending = projectRolesCell(
    { name: 'proj', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: null } },
    ROLE_PROFILES,
  );
  const chunk = selectChunk(pending, 'orchestrator');
  assert.ok(chunk.includes('role-saved'), 'saved badge rendered when pending');
  assert.ok(chunk.includes('title="Saved fleet: gpt-lead — pending Apply"'), 'badge title names the saved fleet value');
});

test('pending marker appears only when strategy and fleet differ', () => {
  const same = projectRolesCell(
    { name: 'proj', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: 'gpt-lead' } },
    ROLE_PROFILES,
  );
  assert.ok(!same.includes('pending'), 'no pending marker when values match');
  const diff = projectRolesCell(
    { name: 'proj', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: null } },
    ROLE_PROFILES,
  );
  assert.ok(selectChunk(diff, 'orchestrator').includes('class="pending"'), 'pending class when values differ');
  assert.ok(diff.includes('pending Apply'), 'pending title names Apply');
  for (const [strategy, fleet] of [[undefined, null], [null, ''], ['', undefined], [null, null]]) {
    const html = projectRolesCell({ name: 'p', fleet: { policy: { orchestrator: fleet } } }, { policy: { orchestrator: strategy } }, ROLE_PROFILES);
    assert.ok(!html.includes('pending'), `null/undefined/'' count as equal (${String(strategy)} vs ${String(fleet)})`);
  }
});

test('pending is per key and the dot needs only one pending key', () => {
  const html = projectRolesCell(
    { name: 'p', fleet: { policy: { orchestrator: 'gpt-lead', decision: 'jev-strict', reviewer: null } } },
    { policy: { orchestrator: 'gpt-lead', decision: null, reviewer: null } },
    ROLE_PROFILES,
  );
  assert.ok(!selectChunk(html, 'orchestrator').includes('pending'), 'matching O select stays clean');
  assert.ok(selectChunk(html, 'decision').includes('class="pending"'), 'differing D select gets pending');
  assert.ok(selectChunk(html, 'decision').includes('title="Saved fleet: jev-strict — pending Apply"'), 'D badge names its fleet value');
  assert.ok(!selectChunk(html, 'reviewer').includes('pending'), 'matching R select stays clean');
  assert.equal(projectRolesPending(
    { name: 'p', fleet: { policy: { orchestrator: 'gpt-lead' } } },
    { policy: { orchestrator: 'gpt-lead' } },
  ), false, 'no dot when every key matches');
  assert.equal(projectRolesPending(
    { name: 'p', fleet: { policy: { decision: 'jev-strict' } } },
    { policy: {} },
  ), true, 'dot when one key differs');
  assert.equal(projectRolesPending({ name: 'p', fleet: {} }, {}), false, 'no dot when nothing is set');
  assert.ok(APP_SRC.includes('<i class="pending-dot" aria-hidden="true"></i>'), 'name dot wired in renderProjects');
  assert.ok(APP_SRC.includes('title="Roles pending Apply"'), 'row title wired in renderProjects');
});

test('a null profile list hides only that role', () => {
  assert.equal(projectRolesCell({ name: 'p', fleet: {} }, {}, null), '', 'null profiles render nothing');
  assert.equal(projectRolesCell({ name: 'p', fleet: {} }, {}, undefined), '', 'undefined profiles render nothing');
  const html = projectRolesCell({ name: 'p', fleet: {} }, { policy: {} }, { ...ROLE_PROFILES, decision: null });
  assert.ok(!html.includes('data-project-role="decision"'), 'failed D list hides only its select');
  assert.ok(html.includes('data-project-role="orchestrator"'), 'O select still rendered');
  assert.ok(html.includes('data-project-role="reviewer"'), 'R select still rendered');
});

test('roles cell escapes names', () => {
  const profiles = {
    orchestrator: { profiles: { '<x>': {} }, default: 'd"ef' },
    decision: null,
    reviewer: null,
  };
  const html = projectRolesCell(
    { name: 'a<b', fleet: { policy: { orchestrator: 'f"oo' } } },
    { policy: {} },
    profiles,
  );
  assert.ok(!html.includes('a<b'), 'project name escaped');
  assert.ok(html.includes('a&lt;b'), 'escaped project name present');
  assert.ok(!html.includes('<x>'), 'profile name escaped');
  assert.ok(html.includes('&lt;x&gt;'), 'escaped profile name present');
  assert.ok(html.includes('default (d&quot;ef)'), 'default name escaped');
  assert.ok(html.includes('title="Saved fleet: f&quot;oo — pending Apply"'), 'fleet value escaped in the badge title');
  assert.ok(html.includes('aria-label="Orchestrator profile for a&lt;b"'), 'aria-label escaped');
});

test('relDispatchTime formats the merged runs column', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  assert.equal(relDispatchTime(null, now), '—', 'missing date renders an em dash');
  assert.equal(relDispatchTime('', now), '—', 'empty date renders an em dash');
  assert.equal(relDispatchTime('not-a-date', now), '—', 'unparseable date renders an em dash');
  assert.equal(relDispatchTime('2026-12-10T11:59:30Z', now), 'just now', 'sub-minute is just now');
  assert.equal(relDispatchTime('2026-12-10T11:55:00Z', now), '5m ago', 'minutes');
  assert.equal(relDispatchTime('2026-12-10T10:00:00Z', now), '2h ago', 'hours');
  assert.equal(relDispatchTime('2026-12-06', now), '4d ago', 'day-granularity routing-log date resolves to days');
});

test('runs column and header order', () => {
  const theadAt = APP_SRC.indexOf('<thead><tr><th><label class="chk"><input type="checkbox" data-projects-all');
  assert.ok(theadAt !== -1, 'projects thead found');
  const thead = APP_SRC.slice(theadAt, theadAt + 700);
  const order = ['all projects', '<th>stack</th>', '<th>runs</th>', '<th>agents</th>', '<th>Roles</th>', '<th>lanes</th>', '<th>docs</th>', '<th>gaps</th>', '<th>map</th>'];
  let at = -1;
  for (const h of order) {
    const next = thead.indexOf(h, at);
    assert.ok(next > at, `header ${h} follows the previous header`);
    at = next;
  }
  assert.ok(!thead.includes('<th>dispatches</th>') && !thead.includes('<th>last</th>'), 'dispatches/last merged into runs');
  assert.ok(APP_SRC.includes('${p.dispatches}<span class="runs-last"'), 'runs cell shows the count with the last time under it');
  assert.ok(APP_SRC.includes('relDispatchTime(p.lastDispatch)'), 'runs cell formats the last dispatch relatively');
  assert.ok(APP_SRC.includes('font-variant-numeric:tabular-nums'), 'runs cell keeps tabular numerals');
});

test('roles CSS stacks the selects on narrow screens', () => {
  assert.ok(CSS_SRC.includes('select[data-project-role].pending'), 'pending select styled');
  assert.ok(CSS_SRC.includes('.role-saved'), 'saved badge styled');
  assert.ok(CSS_SRC.includes('.pending-dot'), 'name dot styled');
  assert.ok(CSS_SRC.includes('.project-roles{flex-direction:column'), 'roles cell stacks vertically at 700px');
});

// Change-handler harness: a fake select plus injected fetch/S/renderProjects/toast.
function fakeSel({ key = 'decision', project = 'proj', value = '', prev = '' } = {}) {
  const el = {
    value,
    dataset: { projectRole: key, roleProject: project, prevValue: prev },
    getAttribute: () => null,
    closest: (s) => (s === '[data-project-role]' ? el : null),
  };
  return el;
}
function fakeFetch(body, ok = true, status = 200) {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method, body: opts.body ? JSON.parse(opts.body) : undefined });
    return { ok, status, json: async () => body };
  };
  return { fetch, calls };
}

test('change handler posts to the endpoint for each key', async () => {
  for (const key of ['orchestrator', 'decision', 'reviewer']) {
    const { fetch, calls } = fakeFetch({ ok: true });
    const S = { strategy: { projects: {} } };
    let renders = 0;
    const toasts = [];
    const sel = fakeSel({ key, project: 'proj', value: 'x-lead', prev: '' });
    await makeHandler(fetch, S, () => { renders += 1; }, (m) => toasts.push(m))({ target: sel });
    assert.equal(calls.length, 1, `one POST for ${key}`);
    assert.equal(calls[0].url, `/api/projects/proj/${key}`, `${key} endpoint`);
    assert.deepEqual(calls[0].body, { profile: 'x-lead' }, `${key} profile posted`);
    assert.equal(S.strategy.projects.proj.policy[key], 'x-lead', `${key} strategy updated`);
    assert.equal(renders, 1, 're-render on success');
    assert.deepEqual(toasts, [], 'no toast on success');
  }
});

test('change handler posts null for the default option', async () => {
  const { fetch, calls } = fakeFetch({ ok: true });
  const S = { strategy: { projects: { proj: { policy: { decision: 'jev-strict' } } } } };
  let renders = 0;
  const sel = fakeSel({ key: 'decision', project: 'proj', value: '', prev: 'jev-strict' });
  await makeHandler(fetch, S, () => { renders += 1; }, () => {})({ target: sel });
  assert.deepEqual(calls[0].body, { profile: null }, 'default option posts null');
  assert.equal(S.strategy.projects.proj.policy.decision, null, 'strategy reset to default');
  assert.equal(renders, 1, 're-render on success');
});

test('change handler restores the value and toasts error/errors[0] on a 400', async () => {
  for (const [body, want] of [
    [{ ok: false, error: 'unknown profile' }, 'unknown profile'],
    [{ ok: false, errors: ['first problem', 'second problem'] }, 'first problem'],
  ]) {
    const { fetch, calls } = fakeFetch(body, false, 400);
    const S = { strategy: { projects: { proj: { policy: {} } } } };
    let renders = 0;
    const toasts = [];
    const sel = fakeSel({ key: 'reviewer', project: 'proj', value: 'bogus', prev: 'rev-deep' });
    await makeHandler(fetch, S, () => { renders += 1; }, (m) => toasts.push(m))({ target: sel });
    assert.equal(calls.length, 1, 'one POST attempted');
    assert.equal(sel.value, 'rev-deep', 'previous value restored');
    assert.deepEqual(toasts, [want], `toast shows ${JSON.stringify(want)}`);
    assert.equal(renders, 0, 'no re-render on failure');
    assert.ok(!('reviewer' in S.strategy.projects.proj.policy), 'strategy untouched on failure');
  }
});

test('change handler ignores other changes and unknown keys', async () => {
  const { fetch, calls } = fakeFetch({ ok: true });
  const S = { strategy: { projects: {} } };
  await makeHandler(fetch, S, () => {}, () => {})({ target: { closest: () => null } });
  assert.equal(calls.length, 0, 'no POST for non-role changes');
  const sel = fakeSel({ key: 'bogus', project: 'proj', value: 'x' });
  await makeHandler(fetch, S, () => {}, () => {})({ target: sel });
  assert.equal(calls.length, 0, 'no POST for unknown role keys');
});
