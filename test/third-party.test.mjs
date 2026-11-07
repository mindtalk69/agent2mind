import test from 'node:test';
import assert from 'node:assert/strict';
import { THIRD_PARTY, thirdPartyText, thirdPartyPayload } from '../src/third-party.mjs';

test('every third-party tool carries credit, source and licence', () => {
  assert.ok(THIRD_PARTY.length >= 3);
  for (const t of THIRD_PARTY) {
    assert.ok(t.credit, `${t.id} credit`);
    assert.match(t.source, /^https:\/\/github\.com\//);
    assert.ok(t.license, `${t.id} licence`);
    assert.match(t.licenseUrl, /^https:\/\//);
    assert.ok(t.commercial, `${t.id} commercial terms`);
    assert.ok(t.install, `${t.id} install`);
  }
  const jcm = THIRD_PARTY.find((t) => t.id === 'jcodemunch-mcp');
  assert.match(jcm.commercial, /paid licen[cs]e/i);
});

test('the notice names each source and says it is not legal advice', () => {
  const text = thirdPartyText();
  for (const t of THIRD_PARTY) {
    assert.ok(text.includes(t.source), `missing ${t.source}`);
    assert.ok(text.includes(t.credit), `missing credit for ${t.id}`);
  }
  assert.match(text, /not legal advice/i);
  assert.match(text, /does not bundle, control, warrant or support/i);
});

test('the API payload uses the same manifest', () => {
  const p = thirdPartyPayload();
  assert.equal(p.tools.length, THIRD_PARTY.length);
  assert.match(p.notice, /acceptance/i);
});
