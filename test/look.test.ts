// look_test_patient reads only the made-up Test Testerson's own records, by GET, and refuses anything else.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanSub, DEFAULT_READS, lookTestPatient, testPatientId } from '../src/look.ts';

const TT = { id: 777, firstName: 'Test', lastName: 'Testerson', dateOfBirth: '1980-01-01' };
function fake(rows: unknown[]) {
  const calls: string[] = [];
  return {
    calls,
    async call(method: 'GET' | 'POST', path: string) {
      calls.push(`${method} ${path}`);
      if (path.startsWith('/patient/smartIndex')) return { status: 200, json: rows };
      return { status: 200, json: { path } };
    },
  };
}

test('finds the one Test Testerson by name and birth date', async () => {
  assert.equal(await testPatientId(fake([TT, { id: 5, firstName: 'Tess', lastName: 'Testerson', dateOfBirth: '1980-01-01' }])), '777');
});

test('refuses when there is not exactly one Test Testerson', async () => {
  await assert.rejects(testPatientId(fake([])), /exactly one/);
  await assert.rejects(testPatientId(fake([TT, { ...TT, id: 778 }])), /found 2/);
  await assert.rejects(testPatientId(fake([{ ...TT, dateOfBirth: '1981-01-01' }])), /found 0/);
});

test('reads only GET under that patient, the default reads when none are named', async () => {
  const f = fake([TT]);
  const out = await lookTestPatient(f, {});
  assert.equal(out.patient_id, '777');
  assert.deepEqual(Object.keys(out.reads as object), DEFAULT_READS);
  assert.ok(f.calls.every((c) => c.startsWith('GET ')));
  assert.deepEqual(f.calls.slice(1), DEFAULT_READS.map((r) => `GET /patient/777/${r}`));
});

test('a named read stays under the patient; anything else is refused before any call', async () => {
  const f = fake([TT]);
  const out = await lookTestPatient(f, { reads: ['labCase?status=ALL'] });
  assert.deepEqual(f.calls.slice(1), ['GET /patient/777/labCase?status=ALL']);
  assert.ok((out.reads as any)['labCase?status=ALL']);
  for (const bad of ['../123/treatment2/case', '/patient/5/x', 'a b', 'x;y', 'http://evil', '']) {
    assert.throws(() => cleanSub(bad));
  }
  const g = fake([TT]);
  await assert.rejects(lookTestPatient(g, { reads: ['../5'] }));
  assert.equal(g.calls.length, 0);
  await assert.rejects(lookTestPatient(fake([TT]), { reads: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] }), /at most 8/);
});
