// The deep walk's never-click list (scripts/crawl-deep.ts): forms may open, nothing is kept, sent or destroyed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEVER_DEEP } from '../scripts/crawl-deep.ts';

test('the deep walk never presses what keeps, sends, destroys or leaves', () => {
  for (const l of ['Save', 'Save and Close', 'Delete', 'Log Out', 'Sign Out', 'OK', 'Yes', 'Confirm', 'Send', 'Post', 'Print', 'Download', 'Export', 'Apply Payment', 'Check In', 'Void', 'Submit', 'Continue', 'Sign', 'Text', 'Email', 'Imaging', 'Go To Imaging'])
    assert.ok(NEVER_DEEP.test(l), l);
});

test('it may open menus, tabs and the forms behind New / Add / Edit', () => {
  for (const l of ['New Appointment', 'Add Insurance', 'Edit', 'Ledger', 'Chart', 'Treatment Plan', 'Perio', 'Documents', 'Family', 'Reports', 'Settings', 'Close'])
    assert.ok(!NEVER_DEEP.test(l), l);
});
