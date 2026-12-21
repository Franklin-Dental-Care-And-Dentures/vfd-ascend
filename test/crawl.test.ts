// The crawler's pure parts (scripts/crawl-menus.ts): ids masked, values never kept, acting labels never clicked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTING_PATH, NEVER, NEVER_TOGGLE, cleanLabel, maskPath, routeKey, shape } from '../scripts/crawl-menus.ts';

test('record ids are masked in paths and routes', () => {
  assert.equal(maskPath('/pm/patient/19000015261708/ledger'), '/pm/patient/:id/ledger');
  assert.equal(maskPath('/x/3f2b1c9a-1234-4abc-9def-0123456789ab'), '/x/:id');
  assert.equal(routeKey('https://live19.dentrixascend.com/pm#/patient/123456/chart?tab=2'), '/pm#/patient/:id/chart');
});

test('a JSON shape keeps names and types, never values', () => {
  const s = JSON.stringify(shape({ name: 'Jane Doe', dob: '1980-01-01', visits: [{ amount: 120.5 }], ok: true, x: null }));
  assert.equal(s, '{"name":"string","dob":"string","visits":[{"amount":"number"}],"ok":"boolean","x":"null"}');
  assert.ok(!s.includes('Jane') && !s.includes('1980') && !s.includes('120'));
});

test('labels that read like data are dropped', () => {
  assert.equal(cleanLabel('  Day Sheet '), 'Day Sheet');
  assert.equal(cleanLabel('Call 937-555-0100'), '');
  assert.equal(cleanLabel('jane@example.com'), '');
  assert.equal(cleanLabel('Seen 12/21'), '');
});

test('acting labels and paths are never clicked or fetched', () => {
  for (const l of ['Log Out', 'Delete', 'Save', 'Post Payment', 'Send', 'Print', 'New Patient', 'Check In', 'Close Day'])
    assert.ok(NEVER.test(l), l);
  for (const l of ['Reports', 'Ledger', 'Day Sheet', 'Production Summary', 'Settings', 'Insurance Aging'])
    assert.ok(!NEVER.test(l), l);
  assert.ok(NEVER_TOGGLE.test('Sign out') && !NEVER_TOGGLE.test('Schedule'));
  assert.ok(ACTING_PATH.test('/pm/logout') && !ACTING_PATH.test('/pm/reports/production'));
});

test('report mode lets through only named report reads', async () => {
  const { reportPostAllowed, RUN_LABEL } = await import('../scripts/crawl-menus.ts');
  assert.ok(reportPostAllowed('/auditReport/grid'));
  assert.ok(reportPostAllowed('/daySheetReport') && reportPostAllowed('/paymentAnalysis'));
  assert.ok(!reportPostAllowed('/patientHealth/create') && !reportPostAllowed('/agedReceivables/create') && !reportPostAllowed('/recare/grid/'));
  assert.ok(reportPostAllowed('/pentaho/api/repos/%3Apublic%3ACommon%20Reports%3AX.xanalyzer/service/ajax/initRequest'));
  for (const p of ['/agedReceivables/cancel', '/patient/lite/', '/v2/form/onboard', '/logger/error', '/modules/v1/organization/user-accounts', '/insuranceClaim/attachmentsValidation', '/report/delete'])
    assert.ok(!reportPostAllowed(p), p);
  assert.ok(ACTING_PATH.test('/x/reset') && !ACTING_PATH.test('/agedReceivables/preset'));
  assert.ok(RUN_LABEL.test('Run Report') && !RUN_LABEL.test('Save') && !RUN_LABEL.test('Run Batch'));
});
