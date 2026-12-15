// The NV part of a clinical note and the newest finished note (decisions 2729-2732; TEST 72486's shapes).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newestNv, nvPart } from '../src/nv.ts';

test("the NV part: the heading and the lines under it up to the first blank line, nothing after", () => {
  assert.equal(nvPart('Exam.\n\nNV:\nUl fills and clean. \n\nAdditional Notes:\n x'), 'NV:\nUl fills and clean.');
  assert.equal(nvPart('NV:\nFull upper and lower extractions'), 'NV:\nFull upper and lower extractions');
  assert.equal(nvPart('NV: #14 EXT + UL fills\nnext line\n\nrest'), 'NV: #14 EXT + UL fills\nnext line');
  assert.equal(nvPart('<p>Exam</p><p>NV:</p><p>LR fills/SRP</p><p></p><p>Additional Notes:</p>'), 'NV:\nLR fills/SRP');
  assert.equal(nvPart('nv:<br>#30 ext<br><br>x'), 'nv:\n#30 ext');
  assert.equal(nvPart('NV:\n\nUR fills\n\nAdditional'), 'NV:\nUR fills');   // one empty line under the heading
  assert.equal(nvPart('No next visit line'), null);
  assert.equal(nvPart('NV:\n\n\nAdditional Notes:'), null);                 // a heading with nothing under it
  assert.equal(nvPart(undefined), null);
});

test('the newest finished clinical note decides; drafts and other rows are passed over', () => {
  const rows = [
    { type: 'ClinicalNote', created: 300, isDraft: true, text: 'NV:\nDraft' },
    { type: 'Procedure', created: 500, text: 'NV:\nnot a note' },
    { type: 'ClinicalNote', created: 200, isDraft: false, text: 'NV:\nUl fills and clean.' },
    { type: 'ClinicalNote', created: 100, isDraft: false, text: 'NV:\nFull upper and lower extractions' }];
  assert.equal(newestNv(rows), 'NV:\nUl fills and clean.');
  // the newest finished note has no NV: none, an older note's NV is not used
  assert.equal(newestNv([...rows, { type: 'ClinicalNote', created: 250, isDraft: false, text: 'Seen for pain.' }]), null);
  assert.equal(newestNv({ content: rows }), 'NV:\nUl fills and clean.');
  assert.equal(newestNv(null), null);
});
