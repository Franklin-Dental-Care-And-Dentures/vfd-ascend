import { test } from 'node:test';
import assert from 'node:assert/strict';
import { midnight } from '../src/booking.ts';
import { keepToday, waitingToday } from '../src/today.ts';

const day = '2027-01-05', at = (h: number, m = 0) => midnight(day) + (h * 60 + m) * 60_000;
const visit = (id: number, h: number, status: string, pid = id, extra = {}) => ({ id, startDateTime: at(h), status, patient: { id: pid }, other: 'fills', title: 'x', ...extra });
function ascend(rows: any[]) {
  const asked: string[] = [];
  return { asked, call: async (m: string, path: string) => { assert.equal(m, 'GET', 'only looked at'); asked.push(path);
    if (path.startsWith('/appointmentREST/')) return { json: { appointments: rows } } as any;
    return { json: { firstName: 'Sample', lastName: `Caller ${path.split('/').at(-1)}`, phones: [{ type: 'HOME', number: '5135550199' }, { type: 'MOBILE', number: '5135550100' }] } } as any; } };
}

test('only visits of today still to come that nobody confirmed, earliest first, a left message told apart', async () => {
  const a = ascend([visit(3, 14, 'LEFTMESSAGE'), visit(1, 9, 'UNCONFIRMED'), visit(2, 11, 'UNCONFIRMED'), visit(4, 13, 'CONFIRMED'), visit(5, 13, 'CANCELLEDBYOFF'),
    visit(6, 15, 'UNCONFIRMED', 6, { removedFromCalendar: true }), { ...visit(7, 9, 'UNCONFIRMED'), startDateTime: at(33) }]);
  const r = await waitingToday(a, at(10), new Map());
  assert.equal(r.date, day);
  assert.deepEqual(r.visits.map((v) => [v.id, v.time, v.left_message]), [['2', '11:00', false], ['3', '14:00', true]]);
  assert.deepEqual(r.visits[0], { id: '2', time: '11:00', name: 'Sample Caller 2', phone: '5135550100', visit: 'fills', left_message: false });
  assert.ok(a.asked[0].endsWith(`date=${midnight(day)}`));
});

test('a record is asked for once a day; nothing is sent at night or on Sunday; a failure names nobody', async () => {
  const a = ascend([visit(2, 16, 'UNCONFIRMED')]); const sent: any[] = [], said: string[] = []; let now = at(9), code = 200;
  const k = keepToday(a, async (path, body) => { sent.push([path, body]); return { status: code, body: null }; }, () => now, (m) => said.push(m));
  assert.equal(await k.tick(), true); now = at(9, 10); assert.equal(await k.tick(), true);
  assert.equal(a.asked.filter((p) => p.startsWith('/patient/')).length, 1);
  assert.equal(sent[0][0], '/api/today'); assert.equal(sent[1][1].visits.length, 1);
  now = at(6); assert.equal(await k.tick(), false); now = at(17); assert.equal(await k.tick(), false);
  now = midnight('2027-01-10') + 10 * 3600_000; assert.equal(await k.tick(), false);
  assert.equal(sent.length, 2);
  now = at(10); code = 500; assert.equal(await k.tick(), false);
  assert.equal(said.length, 1); assert.ok(!/Sample|555/.test(said[0]));
});
