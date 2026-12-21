// OUTAGE 73983, CHECK 73993: after Continue the sign-in finds any visible password box (Ascend's #password or Henry
// Schein One's, named otherwise), and presses Continue once more when the first press was not taken. Local pages only.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { passwordAfterContinue } from '../src/session.ts';

let browser: Browser;
let page: Page;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });
const fresh = async (html: string) => { await page?.close(); page = await browser.newPage(); await page.setContent(html); };

test("Ascend's own form: Continue shows #password", async () => {
  await fresh(`<input id="continue" type="button" value="Continue"
    onclick="document.getElementById('password').style.display='inline'">
    <input id="password" type="password" style="display:none">`);
  const box = await passwordAfterContinue(page, () => true, 5000, 1000);
  assert.ok(box);
  assert.equal(await box!.getAttribute('id'), 'password');
});

test("Henry Schein One's page: a password box with another name is found", async () => {
  await fresh(`<input id="continue" type="button" value="Continue"
    onclick="document.body.insertAdjacentHTML('beforeend', '<p>Welcome</p><input name=username value=vida><input name=pw_hs1 type=password>')">`);
  const box = await passwordAfterContinue(page, () => false, 5000, 1000);
  assert.ok(box);
  assert.equal(await box!.getAttribute('name'), 'pw_hs1');
});

test('a first Continue the page did not take is pressed once more', async () => {
  await fresh(`<input id="continue" type="button" value="Continue"
    onclick="window.n=(window.n||0)+1; if (window.n>1) document.getElementById('password').style.display='inline'">
    <input id="password" type="password" style="display:none">`);
  const box = await passwordAfterContinue(page, () => true, 5000, 500);
  assert.ok(box);
  assert.equal(await page.evaluate(() => (window as unknown as { n: number }).n), 2);
});

test('no box at all: null, after one more press', async () => {
  await fresh(`<input id="continue" type="button" value="Continue" onclick="window.n=(window.n||0)+1">`);
  assert.equal(await passwordAfterContinue(page, () => true, 1500, 300), null);
  assert.equal(await page.evaluate(() => (window as unknown as { n: number }).n), 2);
});
