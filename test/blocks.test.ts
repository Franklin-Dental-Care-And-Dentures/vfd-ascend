// Times staff blocked for Vida (decisions 2809, 2810): never offered, booked or moved into; the last list read stands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Block, blockOn, blockReader, parseBlocks } from '../src/blocks.ts';
import { clearOf } from '../src/booking.ts';

const day: Block = { id: 1, date: '2027-01-09', from: '', to: '', message: 'We hold a free dental clinic that day.' };
const morning: Block = { id: 2, date: '2027-01-12', from: '08:00', to: '12:00', message: '' };
const found = (date: string, time: string) => ({ opening: { start: `${date}T${time}`, date, time, weekday: '', days_out: 9 }, slot: {} as any });

test('a whole day, and the hours of a part day, are blocked; a visit that would run into the block too', () => {
  const b = [day, morning];
  assert.equal(blockOn(b, '2027-01-09', '08:00', 30)?.id, 1);
  assert.equal(blockOn(b, '2027-01-09', '16:00', 30)?.id, 1);
  assert.equal(blockOn(b, '2027-01-12', '11:30', 30)?.id, 2);
  assert.equal(blockOn(b, '2027-01-12', '12:00', 30), undefined);
  assert.equal(blockOn(b, '2027-01-12', '07:30', 30), undefined);
  assert.equal(blockOn(b, '2027-01-12', '07:30', 60)?.id, 2);
  assert.equal(blockOn(b, '2027-01-11', '09:00', 60), undefined);
});

test('openings in a blocked time are taken out, and the day is reported with its message', () => {
  const skipped: Block[] = [];
  const left = clearOf([found('2027-01-09', '09:00'), found('2027-01-09', '10:00'), found('2027-01-11', '09:00')], [day, morning], 30, skipped);
  assert.deepEqual(left.map((x) => x.opening.start), ['2027-01-11T09:00']);
  assert.deepEqual(skipped, [day]);
});

test('the last list stands when the service cannot be read, after a restart too; an empty list opens the day again', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'blocks-')), 'blocks.json');
  let answer: () => Promise<unknown> = async () => ({ ok: true, blocks: [day] });
  const quiet = () => {};
  const read = blockReader(() => answer(), file, quiet);
  assert.equal((await read()).length, 1);
  answer = async () => { throw new Error('down'); };
  assert.equal((await read()).length, 1);
  answer = async () => ({ ok: true, blocks: [{ id: 3, date: 'soon' }] });
  assert.equal((await read()).length, 1, 'an unreadable answer is not an empty one');
  assert.equal((await blockReader(async () => { throw new Error('down'); }, file, quiet)()).length, 1, 'after a restart');
  answer = async () => ({ ok: true, blocks: [] });
  assert.equal((await read()).length, 0);
});

test('a list with a bad row is refused whole', () => {
  for (const bad of [{ ...day, from: '12:00', to: '' }, { ...day, from: '12:00', to: '09:00' }, { ...day, date: '1/9' }, { ...day, message: 5 }])
    assert.throws(() => parseBlocks({ ok: true, blocks: [bad] }));
});
