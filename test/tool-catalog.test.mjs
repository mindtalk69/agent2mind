import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_CATALOG, resolveEffective, listState } from '../src/tool-catalog.mjs';

test('catalog offers exactly the four scoped tools with actionable metadata', () => {
  assert.deepEqual(TOOL_CATALOG.map((tool) => tool.id), ['rtk', 'jcodemunch', 'tokeneconomizer', 'skills']);
  for (const tool of TOOL_CATALOG) {
    assert.deepEqual(Object.keys(tool).sort(), ['id', 'label', 'icon', 'kind', 'scopeDefault', 'defaultOn', 'install', 'verify'].sort());
    assert.ok(['project', 'agent', 'user'].includes(tool.scopeDefault));
    for (const key of ['label', 'icon', 'kind', 'install', 'verify']) assert.ok(tool[key].trim());
  }
});

test('fresh projects enable only RTK using catalog defaults', () => {
  assert.deepEqual(listState().map(({ id, enabled, source }) => ({ id, enabled, source })), [
    { id: 'rtk', enabled: true, source: 'catalog-default' },
    { id: 'jcodemunch', enabled: false, source: 'catalog-default' },
    { id: 'tokeneconomizer', enabled: false, source: 'catalog-default' },
    { id: 'skills', enabled: false, source: 'catalog-default' }
  ]);
});

test('boolean overrides resolve agent then project then catalog, including explicit off', () => {
  for (const toolId of ['rtk', 'jcodemunch', 'tokeneconomizer', 'skills']) {
    for (const agentOverride of [true, false, undefined]) {
      for (const projectDefault of [true, false, undefined]) {
        const state = resolveEffective(toolId, { agentOverride, projectDefault });
        const enabled = agentOverride !== undefined ? agentOverride
          : projectDefault !== undefined ? projectDefault : toolId === 'rtk';
        const source = agentOverride !== undefined ? 'agent-override'
          : projectDefault !== undefined ? 'project-default' : 'catalog-default';
        assert.equal(state.enabled, enabled);
        assert.equal(state.source, source);
        assert.ok(state.reason.length > 0);
      }
    }
  }
});

test('native agents stay disabled even with explicit enablement', () => {
  for (const tool of TOOL_CATALOG) {
    assert.deepEqual(resolveEffective(tool.id, { native: true, agentOverride: true, projectDefault: true }), {
      enabled: false, source: 'native', reason: 'app-managed'
    });
  }
});

test('listState resolves per-tool maps without changing inputs or later results', () => {
  const projectDefaults = Object.freeze({ rtk: false, jcodemunch: true, skills: true });
  const agentOverrides = Object.freeze({ rtk: true, jcodemunch: false, skills: undefined });
  const rows = listState({ projectDefaults, agentOverrides });
  assert.deepEqual(rows.map(({ enabled, source }) => ({ enabled, source })), [
    { enabled: true, source: 'agent-override' },
    { enabled: false, source: 'agent-override' },
    { enabled: false, source: 'catalog-default' },
    { enabled: true, source: 'project-default' }
  ]);
  rows[0].defaultOn = false;
  assert.equal(resolveEffective('rtk').enabled, true);
});

test('unknown tool IDs fail explicitly', () => {
  for (const id of ['herdr', 't3', 'missing', 'toString']) {
    assert.throws(() => resolveEffective(id), /unknown tool/i);
  }
});
