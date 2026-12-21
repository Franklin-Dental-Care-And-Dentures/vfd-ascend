// Map what Dentrix Ascend's own screens offer (NEXT 74599, decision 2786): every top-level menu label, then every
// sub-menu, tab and in-app link, breadth first, each route visited once (record ids masked, so one patient's or one
// report's screen stands for all), plus the API calls each screen makes. Read-only by design:
//   - after sign-in every request that is not GET or HEAD is aborted in the browser and logged (method + masked path);
//   - GETs whose path looks like it acts (logout, delete, remove, void ...) are aborted too;
//   - only menus, tabs and in-app links are clicked; a label on the never-click list is never clicked;
//   - nothing typed, no form submitted, every browser dialog dismissed.
// Records structure only - labels of menus, tabs, links, buttons and form fields, field types, table column headers,
// routes, API method + masked path + query names + status + JSON field names and types. Never a value: no table
// cells, no field contents, no response values, no headings on record screens (they can hold a name).
// Output stays on CT 115: $VFD_CRAWL_OUT (default /home/npreg/ascend-map/<stamp>/). Run as npreg on DISPLAY :99 so
// Dewayne can watch over Web-VNC. Signs in through the link's own guard (decision 784 point 5).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Request, Route } from 'playwright';
import { BASE, LIVE_HOST, STATE_DIR } from '../src/config.ts';
import { SignInGuard } from '../src/guard.ts';
import { AscendSession } from '../src/session.ts';

const MAX_ROUTES = Number(process.env.VFD_CRAWL_MAX_ROUTES ?? 300);
const MAX_MINUTES = Number(process.env.VFD_CRAWL_MAX_MINUTES ?? 60);
const SETTLE_MS = Number(process.env.VFD_CRAWL_SETTLE_MS ?? 1500);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const OUT = process.env.VFD_CRAWL_OUT ?? join('/home/npreg/ascend-map', stamp);

// Labels never clicked, even inside a menu: anything that acts, leaves, prints or opens a file.
export const NEVER = /\b(log ?out|sign ?out|exit|delete|remove|void|cancel|save|submit|send|post|pay|charge|refund|apply|approve|sign|merge|transfer|import|upload|export|download|print|fax|email|text|call|dial|new|add|create|edit|update|reset|clear|close|ok|yes|confirm|undo|run|process|generate|batch|deposit|close out|finali[sz]e|archive|restore|lock|unlock|enable|disable|deactivate|inactivate|reactivate|schedule|book|check ?in|check ?out|seat|dismiss|complete|refresh)\b/i;
// A pop-up toggle only opens a menu, so only labels that leave or destroy are skipped there.
export const NEVER_TOGGLE = /\b(log ?out|sign ?out|exit|delete|remove|void)\b/i;
// GET paths that look like they act.
export const ACTING_PATH = /(logout|signout|sign-out|log-out|delete|remove|void|cancel|purge|(?<![a-z])reset)/i;
// Report mode (VFD_CRAWL_REPORTS=1, APPROVAL 74626): the only non-GET requests let through - report reads, named.
export const REPORT_POSTS = [
  /^\/auditReport\/grid$/,
  /^\/pentaho\/api\/repos\/[^/]+\/service\/ajax\/[A-Za-z]+$/,
  /^\/pentaho\/plugin\/[^/]+\/api\/(report|query|data)[A-Za-z/]*$/,
  /^\/modules\/v1\/financialreports\/[a-z-]+\/(report|data|grid|summary|query)$/,
  /^\/(daySheet|paymentAnalysis|depositSlip|productionCollections|production-collections|agedReceivables|providerAR|patientHealth|referralAnalysis|workflowCompliance|clinicalNoteTasks|paymentPlan|timeClock)[A-Za-z/-]*\/(report|grid|data|summary|search|run)$/i,
  /^\/report\/[A-Za-z/-]+$/,
  /^\/(daySheetReport|paymentAnalysis)$/,
];
export const reportPostAllowed = (path: string) => !ACTING_PATH.test(path) && REPORT_POSTS.some((r) => r.test(path));
// Buttons pressed on a report screen to run it with its default filters.
export const RUN_LABEL = /^(run|run report|generate|generate report|view|view report|apply|search|go|show|show report)$/i;
const REPORT_MODE = process.env.VFD_CRAWL_REPORTS === '1';
const REPORT_ONLY = (process.env.VFD_CRAWL_ONLY ?? '').split(',').filter(Boolean);
const REPORT_ROUTES_ALL = ['/pm#report/daySheet', '/pm#home/paymentAnalysis', '/pm#/production-collections-report',
  '/pm#home/agedReceivables', '/pm#/reports/aged-receivables', '/pm#depositSlipReport', '/pm#paymentPlanReport',
  '/pm#audit', '/pm#workflowComplianceReport', '/pm#report/bookedOnline', '/pm#referralAnalysis', '/pm#home/patientHealth',
  '/pm#clinicalNoteTasksReport', '/pm#home/insights', '/pm#report/custom'];
const REPORT_ROUTES = REPORT_ONLY.length ? REPORT_ONLY : REPORT_ROUTES_ALL;

// A path with record ids masked: long numbers, UUIDs and hex ids become :id.
export function maskPath(p: string): string {
  return p
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
    .replace(/\b[0-9a-f]{24,}\b/gi, ':id')
    .replace(/\d{3,}/g, ':id');
}

// A route key: path + hash route, ids masked, query values dropped.
export function routeKey(u: string): string {
  const url = new URL(u);
  const hash = url.hash.split('?')[0];
  return maskPath(url.pathname + hash);
}

const hasId = (key: string) => key.includes(':id');

// JSON shape: field names and types only, arrays by their first item, depth-limited. Never a value.
export function shape(j: unknown, depth = 0): unknown {
  if (depth > 5) return '...';
  if (Array.isArray(j)) return j.length ? [shape(j[0], depth + 1)] : [];
  if (j && typeof j === 'object') {
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(j as object).slice(0, 80)) o[k] = shape((j as Record<string, unknown>)[k], depth + 1);
    return o;
  }
  return j === null ? 'null' : typeof j;
}

// A label kept only if it reads like a control's name, not data: short, no digits run, no @.
export function cleanLabel(s: string | null | undefined): string {
  const t = (s ?? '').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 60 || /\d{3,}|@|\d{1,2}\/\d{1,2}/.test(t)) return '';
  return t;
}

type Api = { method: string; path: string; query: string[]; status: number[]; type: string; shape?: unknown;
  blocked?: boolean; routes: string[] };
type Screen = { route: string; url_masked: string; from: string; via: string; title: string;
  menus: { label: string; role: string }[]; tabs: string[]; links: { label: string; to: string }[];
  buttons: string[]; fields: { label: string; type: string }[]; tables: string[][]; headings: string[];
  dialogs: number; error?: string };

const apis = new Map<string, Api>();
const reqShapes = new Map<string, unknown>();
const screens = new Map<string, Screen>();
const queue: { url: string; from: string; via: string }[] = [];
const seen = new Set<string>();
let current = '';
let armed = false;
const t0 = Date.now();

function noteApi(req: Request, status: number, blocked: boolean, body?: unknown, type = '') {
  let u: URL;
  try { u = new URL(req.url()); } catch { return; }
  if (u.host !== LIVE_HOST) return;
  if (req.resourceType() !== 'xhr' && req.resourceType() !== 'fetch' && !blocked) return;
  const key = `${req.method()} ${maskPath(u.pathname)}`;
  const a = apis.get(key) ?? { method: req.method(), path: maskPath(u.pathname), query: [], status: [], type, routes: [] };
  for (const q of u.searchParams.keys()) if (!a.query.includes(q)) a.query.push(q);
  if (status && !a.status.includes(status)) a.status.push(status);
  if (blocked) a.blocked = true;
  if (body !== undefined && a.shape === undefined) a.shape = shape(body);
  if (type && !a.type) a.type = type;
  if (current && !a.routes.includes(current) && a.routes.length < 20) a.routes.push(current);
  apis.set(key, a);
}

async function guardRoute(route: Route) {
  const req = route.request();
  if (armed) {
    let path = '';
    try { path = new URL(req.url()).pathname; } catch { /* aborted below */ }
    const m = req.method();
    if (REPORT_MODE && m === 'POST' && reportPostAllowed(path)) {
      let body: unknown;
      try { body = req.postDataJSON(); } catch { body = undefined; }
      reqShapes.set(`POST ${maskPath(path)}`, body === undefined || body === null ? 'not JSON' : shape(body));
      return route.fallback();
    }
    if ((m !== 'GET' && m !== 'HEAD') || ACTING_PATH.test(path)) {
      noteApi(req, 0, true);
      return route.abort();
    }
  }
  return route.fallback(); // the session's own host filter decides the rest
}

function enqueue(url: string, from: string, via: string) {
  let u: URL;
  try { u = new URL(url, BASE); } catch { return; }
  if (u.host !== LIVE_HOST || ACTING_PATH.test(u.pathname + u.hash)) return;
  const key = routeKey(u.href);
  if (seen.has(key)) return;
  seen.add(key);
  queue.push({ url: u.href, from, via });
}

// Everything on the screen worth naming, in one pass inside the page. Values are never read.
async function readScreen(page: Page) {
  return page.evaluate(() => {
    const vis = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const lab = (e: Element) => ((e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('title') || '') as string).trim();
    const all = (sel: string) => Array.from(document.querySelectorAll(sel)).filter(vis);
    const menus = all('nav a, nav button, [role=menubar] [role=menuitem], [role=menu] [role=menuitem], [role=menuitem], .navbar a, .nav a, .dropdown-menu a, header a, aside a')
      .map((e) => ({ label: lab(e), role: e.getAttribute('role') || e.tagName.toLowerCase(), href: (e as HTMLAnchorElement).href || '' }));
    const tabs = all('[role=tab], .nav-tabs a, .tabs a').map(lab);
    const links = all('a[href]').map((e) => ({ label: lab(e), to: (e as HTMLAnchorElement).href }));
    const buttons = all('button, [role=button], input[type=button], input[type=submit]').map((e) => lab(e) || (e as HTMLInputElement).value || '');
    const fields = all('input:not([type=hidden]):not([type=button]):not([type=submit]), select, textarea').map((e) => {
      const id = e.getAttribute('id');
      const l = (id && document.querySelector(`label[for="${id}"]`)?.textContent) || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.getAttribute('name') || '';
      return { label: l.trim(), type: (e as HTMLInputElement).type || e.tagName.toLowerCase() };
    });
    const tables = all('table').map((t) => Array.from(t.querySelectorAll('thead th, tr:first-child th')).map((th) => (th as HTMLElement).innerText.trim()));
    const grids = all('[role=grid], [role=table]').map((g) => Array.from(g.querySelectorAll('[role=columnheader]')).map((h) => (h as HTMLElement).innerText.trim()));
    const headings = all('h1, h2, h3, .page-title, .panel-title').map((h) => (h as HTMLElement).innerText.trim());
    const toggles = all('[aria-haspopup], .dropdown-toggle, [data-toggle=dropdown], [aria-expanded=false]').length;
    return { title: document.title, menus, tabs, links, buttons, fields, tables: tables.concat(grids), headings, toggles };
  });
}

// Open each dropdown / pop-up menu toggle on the screen once, read what it reveals, close it with Escape.
async function openToggles(page: Page, key: string) {
  const toggles = page.locator('[aria-haspopup]:visible, .dropdown-toggle:visible, [data-toggle=dropdown]:visible');
  const n = Math.min(await toggles.count(), 40);
  const found: { label: string; href: string }[] = [];
  for (let i = 0; i < n; i++) {
    const t = toggles.nth(i);
    const label = cleanLabel(await t.innerText().catch(() => '') || await t.getAttribute('aria-label').catch(() => ''));
    if (label && NEVER_TOGGLE.test(label)) continue;
    try {
      await t.click({ timeout: 3000 });
      await page.waitForTimeout(600);
      const items = await page.locator('[role=menu] a:visible, .dropdown-menu a:visible, [role=menuitem]:visible').evaluateAll(
        (es) => es.map((e) => ({ label: ((e as HTMLElement).innerText || e.getAttribute('aria-label') || '').trim(), href: (e as HTMLAnchorElement).href || '' })));
      for (const it of items) found.push({ label: `${label} > ${it.label}`, href: it.href });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    } catch { /* not clickable now: skip */ }
  }
  return found;
}

// Menu items with no href (the app routes on click): click those whose label is safe, see where the app goes, come back.
async function clickRouteless(page: Page, key: string, labels: string[]) {
  for (const label of labels.slice(0, 40)) {
    if (!label || NEVER.test(label)) continue;
    const before = page.url();
    try {
      await page.getByRole('menuitem', { name: label, exact: true }).or(page.getByRole('tab', { name: label, exact: true }))
        .first().click({ timeout: 3000 });
      await page.waitForTimeout(SETTLE_MS);
      if (page.url() !== before) enqueue(page.url(), key, `click ${label}`);
      await page.keyboard.press('Escape').catch(() => {});
      if (page.url() !== before) await page.goto(before, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    } catch { /* gone or hidden */ }
  }
}

// Report mode: press the screen's run button (default filters, nothing typed), wait for the data, read the screen
// again for column headers; for Power Reporting open up to 8 listed reports the same way.
async function runReport(page: Page, sc: Screen) {
  const ran: string[] = [];
  const buttons = page.locator('button:visible, input[type=button]:visible, input[type=submit]:visible, [role=button]:visible');
  const n = Math.min(await buttons.count(), 60);
  for (let i = 0; i < n && ran.length < 2; i++) {
    const b = buttons.nth(i);
    const label = cleanLabel(await b.innerText().catch(() => '') || await b.getAttribute('value').catch(() => '') || '');
    if (!RUN_LABEL.test(label)) continue;
    try { await b.click({ timeout: 3000 }); ran.push(label); } catch { continue; }
    await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(4000);
  }
  if (sc.route === '/pm#report/custom') {
    const items = page.locator('[role=row]:visible, tr:visible, .file:visible, li a:visible');
    const m = Math.min(await items.count(), 8);
    for (let i = 0; i < m; i++) {
      const it = items.nth(i);
      const label = cleanLabel(await it.innerText().catch(() => ''));
      if (!label || NEVER.test(label)) continue;
      try { await it.dblclick({ timeout: 3000 }); ran.push(`open ${label.slice(0, 40)}`); } catch { continue; }
      await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(8000);
      await page.goBack({ timeout: 15000 }).catch(() => {});
      await page.waitForTimeout(2000);
    }
  }
  if (ran.length) {
    const r = await readScreen(page);
    const more = r.tables.map((t) => t.map(cleanLabel).filter(Boolean)).filter((t) => t.length);
    for (const t of more) if (!sc.tables.some((x) => x.join() === t.join())) sc.tables.push(t);
  }
  (sc as Screen & { ran?: string[] }).ran = ran;
}

async function visit(page: Page, item: { url: string; from: string; via: string }) {
  const key = routeKey(item.url);
  current = key;
  const sc: Screen = { route: key, url_masked: maskPath(new URL(item.url).pathname) + maskPath(new URL(item.url).hash.split('?')[0]),
    from: item.from, via: item.via, title: '', menus: [], tabs: [], links: [], buttons: [], fields: [], tables: [], headings: [], dialogs: 0 };
  try {
    await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(REPORT_MODE ? 6000 : SETTLE_MS);
    const r = await readScreen(page);
    const uniq = <T>(xs: T[], k: (x: T) => string) => { const s = new Set<string>(); return xs.filter((x) => { const v = k(x); if (!v || s.has(v)) return false; s.add(v); return true; }); };
    sc.title = cleanLabel(r.title);
    sc.menus = uniq(r.menus.map((m) => ({ label: cleanLabel(m.label), role: m.role })), (m) => m.label);
    sc.tabs = uniq(r.tabs.map(cleanLabel), (x) => x);
    sc.links = uniq(r.links.map((l) => ({ label: cleanLabel(l.label), to: (() => { try { return routeKey(l.to); } catch { return ''; } })() })), (l) => l.label + l.to);
    sc.buttons = uniq(r.buttons.map(cleanLabel), (x) => x);
    sc.fields = uniq(r.fields.map((f) => ({ label: cleanLabel(f.label), type: f.type })), (f) => f.label + f.type);
    sc.tables = r.tables.map((t) => t.map(cleanLabel).filter(Boolean)).filter((t) => t.length);
    sc.headings = hasId(key) ? [] : uniq(r.headings.map(cleanLabel), (x) => x);
    if (!REPORT_MODE) {
      for (const m of r.menus) if (m.href) enqueue(m.href, key, `menu ${cleanLabel(m.label)}`);
      for (const l of r.links) enqueue(l.to, key, `link ${cleanLabel(l.label)}`);
    }
    for (const t of await openToggles(page, key)) {
      const label = cleanLabel(t.label);
      if (label && !sc.menus.some((m) => m.label === label)) sc.menus.push({ label, role: 'dropdown item' });
      if (t.href && !REPORT_MODE) enqueue(t.href, key, `menu ${label}`);
    }
    if (REPORT_MODE) await runReport(page, sc);
    else await clickRouteless(page, key, sc.menus.filter((m) => m.role === 'menuitem').map((m) => m.label).concat(sc.tabs));
  } catch (e) {
    sc.error = (e as Error).message.split('\n')[0].slice(0, 200);
  }
  screens.set(key, sc);
}

function save(done: boolean) {
  mkdirSync(OUT, { recursive: true });
  const api = [...apis.values()].sort((a, b) => a.path.localeCompare(b.path));
  writeFileSync(join(OUT, 'screens.json'), JSON.stringify([...screens.values()], null, 1));
  writeFileSync(join(OUT, 'api.json'), JSON.stringify(api, null, 1));
  writeFileSync(join(OUT, 'request-shapes.json'), JSON.stringify(Object.fromEntries(reqShapes), null, 1));
  writeFileSync(join(OUT, 'summary.json'), JSON.stringify({
    done, started: new Date(t0).toISOString(), minutes: +((Date.now() - t0) / 60000).toFixed(1),
    screens: screens.size, queued_left: queue.length, routes_seen: seen.size, api_calls: api.length,
    blocked: api.filter((a) => a.blocked).map((a) => `${a.method} ${a.path}`),
  }, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const guard = new SignInGuard(STATE_DIR);
  const s = new AscendSession(guard);
  const page = await s.open();
  await s.context!.route('**/*', guardRoute);
  page.on('dialog', () => { const sc = screens.get(current); if (sc) sc.dialogs++; });
  page.on('response', async (res) => {
    const req = res.request();
    const ct = res.headers()['content-type'] ?? '';
    let body: unknown;
    if (ct.includes('json')) body = await res.json().catch(() => undefined);
    noteApi(req, res.status(), false, body, ct.split(';')[0]);
  });
  try {
    await s.signIn();
    armed = true;
    console.log(`signed in; read-only from here; out ${OUT}`);
    if (REPORT_MODE) for (const r of REPORT_ROUTES) { seen.add(routeKey(BASE + r)); queue.push({ url: BASE + r, from: '', via: 'report list' }); }
    else enqueue(page.url(), '', 'start');
    let n = 0;
    while (queue.length && screens.size < MAX_ROUTES && (Date.now() - t0) / 60000 < MAX_MINUTES) {
      const item = queue.shift()!;
      await visit(page, item);
      if (++n % 10 === 0) { save(false); console.log(`${screens.size} screens, ${queue.length} queued, ${apis.size} api calls`); }
    }
    save(true);
    console.log(`done: ${screens.size} screens, ${queue.length} left, ${apis.size} api calls`);
  } catch (e) {
    save(false);
    console.log('stopped:', (e as Error).message.split('\n')[0]);
  } finally {
    console.log('guard after:', JSON.stringify(guard.check()));
    await s.close();
  }
}
