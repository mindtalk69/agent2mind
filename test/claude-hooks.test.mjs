import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createClaudeMonitor, normalizeHookEvent, toolTarget, mergeHookSettings, removeHookSettings,
  planHookInstall, applyHookInstall, HOOK_EVENTS, QUIET_AFTER_MS, MAX_SESSIONS
} from '../src/claude-hooks.mjs';

const base = { session_id: 'abc-123', cwd: '/home/u/projects/demo' };
const COMMAND = 'node "/r/plugin/agent2mind-monitor/scripts/hook.mjs"';

test('only Claude Code hook payloads are accepted', () => {
  assert.equal(normalizeHookEvent(null), null);
  assert.equal(normalizeHookEvent([]), null);
  assert.equal(normalizeHookEvent({ ...base, hook_event_name: 'Nope' }), null);
  assert.equal(normalizeHookEvent({ hook_event_name: 'Stop', session_id: 'bad id!' }), null);
  assert.equal(normalizeHookEvent({ ...base, hook_event_name: 'Stop' }).project, 'demo');
  const m = createClaudeMonitor();
  assert.equal(m.ingest({ hello: 'world' }).accepted, false);
  assert.equal(m.summary().observed, false);
});

test('prompt text, command arguments and full paths are never kept', () => {
  const m = createClaudeMonitor();
  m.ingest({ ...base, hook_event_name: 'UserPromptSubmit', prompt: 'my password is hunter2', transcript_path: '/home/u/.claude/t.jsonl' });
  m.ingest({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'curl -H "Authorization: Bearer sk-secret" https://x' } });
  const during = JSON.stringify(m.summary());
  m.ingest({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: '/home/u/private/app.js', new_string: 'TOKEN=abc' }, tool_response: 'sk-secret' });
  const text = during + JSON.stringify(m.summary());
  for (const secret of ['hunter2', 'sk-secret', 'TOKEN=abc', '/home/u/private', 'Authorization', 't.jsonl']) {
    assert.equal(text.includes(secret), false, secret + ' must not be stored');
  }
  assert.equal(toolTarget('Bash', { command: 'npm test --token=x' }), 'npm');
  assert.equal(toolTarget('Bash', { command: 'TOKEN=abc npm test' }), '', 'an inline assignment is not a command name');
  assert.equal(toolTarget('Edit', { file_path: 'C:\\a\\b\\c.mjs' }), 'c.mjs');
});

test('a session follows the reported lifecycle', () => {
  const m = createClaudeMonitor();
  const state = () => m.summary().sessions[0];
  m.ingest({ ...base, hook_event_name: 'UserPromptSubmit' });
  assert.equal(state().state, 'working');
  m.ingest({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: '/x/y.md' } });
  assert.equal(state().activity, 'Running Read');
  assert.equal(state().target, 'y.md');
  m.ingest({ ...base, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: '/x/y.md' } });
  assert.equal(state().tools, 1);
  assert.equal(state().recentTools[0].tool, 'Read');
  m.ingest({ ...base, hook_event_name: 'SubagentStop' });
  assert.equal(state().subagents, 1);
  m.ingest({ ...base, hook_event_name: 'Notification' });
  assert.equal(state().state, 'waiting');
  m.ingest({ ...base, hook_event_name: 'Stop' });
  assert.equal(state().state, 'idle');
  m.ingest({ ...base, hook_event_name: 'SessionEnd' });
  assert.equal(state().state, 'ended');
  assert.equal(m.summary().observed, true);
});

test('a working session with no events becomes unknown, not working', () => {
  const m = createClaudeMonitor();
  const t0 = new Date('2026-11-13T10:00:00Z');
  m.ingest({ ...base, hook_event_name: 'UserPromptSubmit' }, { now: t0 });
  assert.equal(m.summary({ now: new Date(t0.getTime() + 1000) }).sessions[0].state, 'working');
  const later = m.summary({ now: new Date(t0.getTime() + QUIET_AFTER_MS + 1000) });
  assert.equal(later.sessions[0].state, 'unknown');
  assert.equal(later.counts.working, 0);
  assert.equal(later.counts.unknown, 1);
});

test('the summary is stable between events and the session list is bounded', () => {
  const m = createClaudeMonitor();
  const t0 = new Date('2026-11-13T10:00:00Z');
  m.ingest({ ...base, hook_event_name: 'Stop' }, { now: t0 });
  assert.equal(
    JSON.stringify(m.summary({ now: new Date(t0.getTime() + 1000) })),
    JSON.stringify(m.summary({ now: new Date(t0.getTime() + 60000) }))
  );
  for (let i = 0; i < MAX_SESSIONS + 15; i++) {
    m.ingest({ session_id: 's' + i, cwd: '/p', hook_event_name: 'Stop' }, { now: new Date(t0.getTime() + i * 1000) });
  }
  assert.equal(m.size(), MAX_SESSIONS);
});

test('installing hooks keeps other hooks, is idempotent and removable', () => {
  const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  const start = { model: 'x', hooks: { PreToolUse: [other] } };
  const once = mergeHookSettings(start, { command: COMMAND });
  assert.deepEqual(mergeHookSettings(once, { command: COMMAND }), once);
  assert.equal(once.model, 'x');
  assert.deepEqual(once.hooks.PreToolUse[0], other);
  assert.equal(once.hooks.PreToolUse.length, 2);
  assert.equal(once.hooks.PreToolUse[1].matcher, '*');
  assert.equal('matcher' in once.hooks.Stop[0], false);
  for (const event of HOOK_EVENTS) assert.ok(once.hooks[event].length >= 1, event);
  assert.deepEqual(removeHookSettings(once), start);
  assert.deepEqual(start, { model: 'x', hooks: { PreToolUse: [other] } }, 'the input is not mutated');
});

test('the installer writes with a backup and refuses invalid JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-hooks-'));
  const file = path.join(dir, '.claude', 'settings.local.json');
  const fresh = planHookInstall(file, { command: COMMAND });
  assert.equal(fresh.exists, false);
  assert.equal(applyHookInstall(fresh).backup, null);
  assert.equal(planHookInstall(file, { command: COMMAND }).changed, false);
  const removal = planHookInstall(file, { remove: true });
  const removed = applyHookInstall(removal);
  assert.ok(removed.backup && fs.existsSync(removed.backup));
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
  fs.writeFileSync(file, '{ not json');
  assert.match(planHookInstall(file, { command: COMMAND }).error, /not valid JSON/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ not json', 'an unreadable file is left alone');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the plugin hook list matches the events the server accepts', () => {
  const hooks = JSON.parse(fs.readFileSync(new URL('../plugin/agent2mind-monitor/hooks/hooks.json', import.meta.url), 'utf8')).hooks;
  assert.deepEqual(Object.keys(hooks).sort(), [...HOOK_EVENTS].sort());
  for (const entries of Object.values(hooks)) assert.match(entries[0].hooks[0].command, /CLAUDE_PLUGIN_ROOT\}\/scripts\/hook\.mjs/);
});
