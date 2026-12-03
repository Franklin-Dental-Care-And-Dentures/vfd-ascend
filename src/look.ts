// look_test_patient: a look-only read of the made-up patient Test Testerson's own records, exactly as Ascend stores
// them, to find where staff record a pre-authorization approval and a lab case's arrival (APPROVALs 62591, 62595).
// It never takes a patient from its caller: it finds Test Testerson itself (last name Testerson, first name Test,
// born 1980-01-01, exactly one such record) and refuses if that is not exactly one record. Only GET, only paths under
// that patient's own /patient/{id}/ (or a fixed list of that patient's treatment reads), never a write, over the
// link's one signed-in session (no second sign-in). Not in the tool list Vida's engine is given; called by name only.
import type { Caller } from './patients.ts';
import { dobOf } from './lookup.ts';

export const TEST_PATIENT = { first: 'Test', last: 'Testerson', dob: '1980-01-01' };
export const DEFAULT_READS = ['treatment2/procedures', 'treatment2/case', 'treatment2/visit'];

const rowsOf = (j: unknown): any[] => (Array.isArray(j) ? j : Array.isArray((j as any)?.data) ? (j as any).data : []);
const same = (a: unknown, b: string) => String(a ?? '').trim().toLowerCase() === b.toLowerCase();

// The one Test Testerson record's id, or an error naming why not.
export async function testPatientId(s: Caller): Promise<string> {
  const q = new URLSearchParams({ term: TEST_PATIENT.last, startFrom: '0', showInactive: 'false' });
  const hits = rowsOf((await s.call('GET', `/patient/smartIndex?${q}`)).json).filter((r) =>
    r?.id != null && same(r.firstName, TEST_PATIENT.first) && same(r.lastName, TEST_PATIENT.last)
    && dobOf(r.dateOfBirth) === TEST_PATIENT.dob);
  if (hits.length !== 1) throw new Error(`expected exactly one Test Testerson record, found ${hits.length}`);
  return String(hits[0].id);
}

// A sub-path of the patient's own records: letters, digits, / _ - and a query of the same; no '..', no leading '/'.
export function cleanSub(sub: unknown): string {
  const s = String(sub ?? '').trim();
  if (!/^[A-Za-z0-9_\-/]+(\?[A-Za-z0-9_\-=&]*)?$/.test(s) || s.includes('..') || s.startsWith('/')) {
    throw new Error('a read is a path under the test patient\'s own /patient/{id}/, letters, digits, / _ - only');
  }
  return s;
}

export async function lookTestPatient(s: Caller, a: Record<string, unknown>): Promise<Record<string, unknown>> {
  const subs = Array.isArray(a.reads) && a.reads.length ? a.reads.map(cleanSub) : DEFAULT_READS;
  if (subs.length > 8) throw new Error('at most 8 reads a call');
  const id = await testPatientId(s);
  const reads: Record<string, unknown> = {};
  for (const sub of subs) {
    const r = await s.call('GET', `/patient/${id}/${sub}`);
    reads[sub] = { status: r.status, json: r.json };
  }
  return { ok: true, patient: 'Test Testerson', patient_id: id, reads };
}
