import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EMPTY, SignInGuard, cleared, counted, etDay, recorded, stopped, verdict } from '../src/guard.ts';

const at = (s: string) => new Date(s);
const MIN = 60 * 1000;

test('a fresh guard lets a sign-in through', () => {
  assert.deepEqual(verdict(EMPTY, at('2026-11-19T19:00:00Z')), { ok: true });
});

test('after a failure, the one retry waits 15 minutes', () => {
  const t0 = at('2026-11-19T19:00:00Z');
  const s = recorded(EMPTY, false, 'rejected', t0);
  assert.equal(s.stopped, null);
  const early = verdict(s, new Date(t0.getTime() + 14 * MIN));
  assert.equal(early.ok, false);
  assert.deepEqual(verdict(s, new Date(t0.getTime() + 15 * MIN)), { ok: true });
});

test('a second failure in a row stops sign-in until a person clears it', () => {
  const t0 = at('2026-11-19T19:00:00Z');
  let s = recorded(EMPTY, false, 'rejected', t0);
  s = recorded(s, false, 'rejected', new Date(t0.getTime() + 16 * MIN));
  assert.ok(s.stopped);
  assert.equal(verdict(s, new Date(t0.getTime() + 600 * MIN)).ok, false);
  s = cleared(s, new Date(t0.getTime() + 601 * MIN));
  assert.deepEqual(verdict(s, new Date(t0.getTime() + 601 * MIN)), { ok: true });
  // after the clear, one new failure is not yet two in a row
  s = recorded(s, false, 'rejected', new Date(t0.getTime() + 602 * MIN));
  assert.equal(s.stopped, null);
});

test('a success between failures resets the count in a row', () => {
  const t0 = at('2026-11-19T14:00:00Z');
  let s = recorded(EMPTY, false, 'stuck', t0);
  s = recorded(s, true, 'signed in', new Date(t0.getTime() + 20 * MIN));
  s = recorded(s, false, 'stuck', new Date(t0.getTime() + 40 * MIN));
  assert.equal(s.stopped, null);
});

test('three failed sign-ins in an Eastern day stop it; a person clearing it opens it again (Dewayne 13:48 ET 2026-12-21)', () => {
  const t0 = at('2026-11-19T14:00:00Z');       // 09:00 ET
  let s = EMPTY;
  // three failures an hour apart, each 15-minute hold lifted by its own time, no clear: the day's cap stops it
  for (let i = 0; i < 3; i++) s = { ...recorded(s, false, 'rejected: wrong password', new Date(t0.getTime() + i * 60 * MIN)), stopped: null };
  assert.equal(verdict(s, new Date(t0.getTime() + 5 * 60 * MIN)).ok, false);
  // the next Eastern day is open again
  assert.deepEqual(verdict(s, at('2026-11-20T06:00:00Z')), { ok: true });   // 01:00 ET on the 20th
  // a person's clear the same day opens it
  s = cleared(s, new Date(t0.getTime() + 4 * 60 * MIN));
  assert.equal(verdict(s, new Date(t0.getTime() + 5 * 60 * MIN)).ok, true);
});

test('the day is the Eastern day', () => {
  assert.equal(etDay(at('2026-11-20T03:30:00Z')), '2026-11-19');   // 22:30 ET on the 19th
  assert.equal(etDay(at('2026-11-20T05:30:00Z')), '2026-11-20');
});

test('a code prompt stops at once and is marked as one', () => {
  const s = stopped(EMPTY, 'Ascend asked for a sign-in code', true, at('2026-11-19T19:00:00Z'));
  assert.equal(s.stopped?.code_prompt, true);
  assert.equal(verdict(s, at('2026-11-20T19:00:00Z')).ok, false);
});

test('the file keeps the state across restarts, and a broken file counts as stopped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  const g = new SignInGuard(dir);
  g.record(false, 'rejected', at('2026-11-19T19:00:00Z'));
  assert.equal(new SignInGuard(dir).state().attempts.length, 1);
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(dir, 'signin-guard.json'), '{not json');
  assert.equal(new SignInGuard(dir).check().ok, false);
});

test('a person clearing the guard lifts the 15-minute hold and the daily cap for the failures before it', () => {
  const now = new Date('2026-12-21T18:40:00Z');
  const s = { attempts: [{ at: '2026-12-21T18:30:00Z', ok: false, why: 'rejected' }], stopped: null, cleared_at: null };
  assert.equal(verdict(s, now).ok, false);
  assert.equal(verdict(cleared(s, new Date('2026-12-21T18:39:00Z')), now).ok, true);
  const three = { attempts: [1, 2, 3].map((i) => ({ at: `2026-12-21T1${i}:00:00Z`, ok: false, why: 'rejected' })), stopped: null, cleared_at: null };
  assert.equal(verdict(three, now).ok, false);
  assert.equal(verdict(cleared(three, new Date('2026-12-21T18:39:00Z')), now).ok, true);
});

// decision 2793: only a password Ascend rejects counts
test('a failure that is not a rejected password never holds, stops or caps sign-in', () => {
  const t0 = at('2026-12-21T14:00:00Z');
  let s = EMPTY;
  for (let i = 0; i < 10; i++) s = recorded(s, false, 'stuck: no password box', new Date(t0.getTime() + i * MIN), false);
  assert.equal(s.stopped, null);
  assert.deepEqual(verdict(s, new Date(t0.getTime() + 10 * MIN)), { ok: true });
});

test('a failure that does not count neither adds to nor breaks a run of rejected passwords', () => {
  const t0 = at('2026-12-21T14:00:00Z');
  let s = recorded(EMPTY, false, 'rejected: wrong password', t0);
  s = recorded(s, false, 'stuck: page did not load', new Date(t0.getTime() + 16 * MIN), false);
  assert.equal(s.stopped, null);
  // the 15-minute hold still runs from the rejected password, not the page failure
  assert.equal(verdict(s, new Date(t0.getTime() + 14 * MIN)).ok, false);
  s = recorded(s, false, 'rejected: wrong password', new Date(t0.getTime() + 20 * MIN));
  assert.ok(s.stopped);
});

test('recorded marks a failure as counting by default, a success never', () => {
  const t0 = at('2026-12-21T14:00:00Z');
  assert.equal(recorded(EMPTY, false, 'rejected', t0).attempts[0].counts, true);
  assert.equal(recorded(EMPTY, false, 'stuck', t0, false).attempts[0].counts, false);
  assert.equal(recorded(EMPTY, true, 'signed in', t0).attempts[0].counts, undefined);
});

test('rows from before the change count only when they were a rejected password', () => {
  assert.equal(counted({ at: '2026-12-21T12:33:00Z', ok: false, why: 'stuck: no password box within 60 s' }), false);
  assert.equal(counted({ at: '2026-12-21T12:33:00Z', ok: false, why: 'rejected: Wrong email or password' }), true);
  assert.equal(counted({ at: '2026-12-21T12:33:00Z', ok: true, why: 'signed in' }), false);
});

test('the guard file passes counts through record', () => {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  const g = new SignInGuard(dir);
  const t0 = at('2026-12-21T14:00:00Z');
  g.record(false, 'stuck', t0, false);
  g.record(false, 'stuck', new Date(t0.getTime() + MIN), false);
  assert.equal(g.check(new Date(t0.getTime() + 2 * MIN)).ok, true);
});
