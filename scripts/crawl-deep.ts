// Pass 3 of the Ascend map (NEXT 74654, APPROVAL 74658): an exhaustive, click-by-click, depth-first walk of every
// screen state - menus, sub-menus, tabs, sub-tabs, accordions, panels, pop-ups, and the forms behind New / Add / Edit
// (opened to list their fields, then closed) - starting from every screen the first pass found and from one made-up
// test patient's record (decision 2760). A state is its route plus the set of visible controls; each new state is
// recorded once, and the click path is replayed to come back to a state when Escape does not.
// Safety, same as passes 1 and 2 (crawl-menus.ts): every request that is not GET / HEAD is aborted in the browser and
// logged, except the named report reads; GETs whose path acts are aborted; labels that destroy, leave, send, sign,
// post, pay, print or download are never clicked, nor Save / OK / Yes / Confirm; nothing is typed; dialogs dismissed.
// Records structure only: control labels and kinds, field labels and types, column headers, routes, API method + masked
// path + query names + JSON field names, live-update (STOMP) message kinds and masked destinations. Never a value.
// Output on CT 115: $VFD_CRAWL_OUT (default /home/npreg/ascend-map/deep-<stamp>/). Run as npreg on DISPLAY :99.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, Request, Route } from 'playwright';
import { BASE, LIVE_HOST, STATE_DIR } from '../src/config.ts';
import { SignInGuard } from '../src/guard.ts';
import { AscendSession } from '../src/session.ts';
import { ACTING_PATH, cleanLabel, maskPath, reportPostAllowed, routeKey, shape } from './crawl-menus.ts';

const MAX_DEPTH = Number(process.env.VFD_DEEP_DEPTH ?? 6);
const MAX_MINUTES = Number(process.env.VFD_DEEP_MINUTES ?? 180);
const MAX_STATES = Number(process.env.VFD_DEEP_STATES ?? 5000);
const PER_STATE = Number(process.env.VFD_DEEP_PER_STATE ?? 60);
const SETTLE_MS = Number(process.env.VFD_DEEP_SETTLE_MS ?? 800);
const ROOTS_FILE = process.env.VFD_DEEP_ROOTS ?? '';
const TEST_PATIENT = (process.env.VFD_DEEP_PATIENT ?? 'Testa Frontdesk').split(' ');
// Stages (Dewayne 14:25 ET 2026-12-21): only the starting screens whose route matches VFD_DEEP_ONLY; the test
// patient's record only when VFD_DEEP_WITH_PATIENT is not 0; VFD_DEEP_NO_DASHBOARD=1 drops the dashboard start.
const ONLY = process.env.VFD_DEEP_ONLY ? new RegExp(process.env.VFD_DEEP_ONLY, 'i') : null;
const WITH_PATIENT = process.env.VFD_DEEP_WITH_PATIENT !== '0';
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
// Carry on from a run that stopped at its cap (decision 2794: as many runs as it takes): the folder of that run; its
// queue.json gives the screens it did not finish and the screens it had already found.
const RESUME = process.env.VFD_DEEP_RESUME ?? '';
const OUT = process.env.VFD_CRAWL_OUT ?? join('/home/npreg/ascend-map', `deep-${stamp}`);

// Never clicked in the deep walk. New / Add / Edit / Open are allowed: they open a form whose fields are read, then it
// is closed; anything that would keep or send it is on this list, and the network block stops a write regardless.
export const NEVER_DEEP = /\b(log ?out|sign ?out|exit|delete|remove|void|cancel appointment|cancel claim|save|save and close|submit|send|resend|post|pay|charge|refund|apply payment|sign|e-?sign|merge|transfer|import|upload|export|download|print|fax|e-?mail|text|sms|call|dial|ok|yes|confirm|continue|accept|approve|deny|finali[sz]e|archive|restore|lock|unlock|enable|disable|deactivate|inactivate|reactivate|reset|change password|deposit|close out|close day|batch|process|generate statements?|run batch|write ?off|discard|undo|revert|check ?in|check ?out|seat|dismiss|complete|mark|break|missed|no show|move to|swap|duplicate|copy to|attach|detach|link|unlink|scan|capture|take photo|webcam|launch|remote|support|chat|feedback|help|imaging|x-?rays?|go ?to imaging)\b/i;

const CLICKABLE = [
  'a[href]', 'button', 'summary', '[role=tab]', '[role=menuitem]', '[role=menuitemradio]', '[role=menuitemcheckbox]',
  '[role=button]', '[role=treeitem]', '[role=link]', '[role=option]', '[aria-haspopup]', '[aria-expanded]',
  '[ng-click]', '[data-ng-click]', '[onclick]', '.accordion-toggle', '.panel-heading', '.dropdown-toggle', '.nav-tabs li',
].join(',');

type Ctl = { k: number; tag: string; role: string; label: string; nth: string };
type State = { sig: string; route: string; path: string[]; depth: number; title: string;
  controls: { kind: string; label: string }[]; fields: { label: string; type: string }[]; tables: string[][];
  dialogs: string[]; tried: number; error?: string };
type Api = { method: string; path: string; query: string[]; status: number[]; type: string; shape?: unknown;
  req_shape?: unknown; blocked?: boolean; states: number };

const apis = new Map<string, Api>();
const states = new Map<string, State>();
const stomp = new Map<string, number>();
const t0 = Date.now();
const rootQueue: string[] = [];
const rootSeen = new Set<string>();
let current = '';   // the start screen being walked now; unfinished if the run stops in it
let lastLog = Date.now();
let armed = false;
const minutes = () => (Date.now() - t0) / 60000;
const outOfTime = () => minutes() >= MAX_MINUTES || states.size >= MAX_STATES;

function noteApi(req: Request, status: number, blocked: boolean, body?: unknown, type = '') {
  let u: URL;
  try { u = new URL(req.url()); } catch { return; }
  if (u.host !== LIVE_HOST) return;
  const rt = req.resourceType();
  if (rt !== 'xhr' && rt !== 'fetch' && !blocked) return;
  const key = `${req.method()} ${maskPath(u.pathname)}`;
  const a = apis.get(key) ?? { method: req.method(), path: maskPath(u.pathname), query: [], status: [], type, states: 0 };
  for (const q of u.searchParams.keys()) if (!a.query.includes(q)) a.query.push(q);
  if (status && !a.status.includes(status)) a.status.push(status);
  if (blocked) a.blocked = true;
  if (body !== undefined && a.shape === undefined) a.shape = shape(body);
  if (req.method() !== 'GET' && a.req_shape === undefined) {
    let b: unknown; try { b = req.postDataJSON(); } catch { b = undefined; }
    a.req_shape = b === undefined || b === null ? (req.postData() ? 'not JSON' : 'empty') : shape(b);
  }
  if (type && !a.type) a.type = type;
  a.states++;
  apis.set(key, a);
}

async function guardRoute(route: Route) {
  const req = route.request();
  if (armed) {
    let path = '';
    try { path = new URL(req.url()).pathname; } catch { /* aborted below */ }
    const m = req.method();
    if (m === 'POST' && reportPostAllowed(path)) return route.fallback();
    if ((m !== 'GET' && m !== 'HEAD') || ACTING_PATH.test(path)) { noteApi(req, 0, true); return route.abort(); }
  }
  return route.fallback();
}

// Tag every visible clickable with data-crawl-k and describe it; nth tells same-labelled controls apart.
async function controls(page: Page): Promise<Ctl[]> {
  return page.evaluate((sel) => {
    const seen = new Map<string, number>();
    const out: { k: number; tag: string; role: string; label: string; nth: string }[] = [];
    let k = 0;
    for (const e of Array.from(document.querySelectorAll(sel))) {
      const r = (e as HTMLElement).getBoundingClientRect();
      const st = getComputedStyle(e as HTMLElement);
      if (r.width < 2 || r.height < 2 || st.visibility === 'hidden' || st.display === 'none') continue;
      if ((e as HTMLInputElement).disabled || e.getAttribute('aria-disabled') === 'true') continue;
      // record rows, grid cells and calendar blocks carry patient names and open one record each: never read or clicked
      if (e.closest('tbody, [role=row], [role=gridcell], .fc-event, .fc-content, .ui-grid-row, .ag-row, .appointment-block, .k-event')) continue;
      // the app's own main menu leads to other screens, each walked from its own start; pickers and option lists
      // are values, not screens
      if (e.closest('nav, header, aside, [role=navigation], .navbar, .side-nav, .sidebar, .main-menu, .left-nav')) continue;
      if (e.getAttribute('role') === 'option' || e.closest('.uib-datepicker-popup, .datepicker, .timepicker, .ui-select-choices, [role=listbox], .k-calendar, .pika-single')) continue;
      const label = ((e.getAttribute('aria-label') || (e as HTMLElement).innerText || e.getAttribute('title')
        || (e as HTMLInputElement).value || e.getAttribute('uib-tooltip') || '') as string).replace(/\s+/g, ' ').trim().slice(0, 80);
      const tag = e.tagName.toLowerCase();
      const role = e.getAttribute('role') || '';
      const base = `${tag}|${role}|${label}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      e.setAttribute('data-crawl-k', String(k));
      out.push({ k, tag, role, label, nth: `${base}|${n}` });
      k++;
    }
    return out;
  }, CLICKABLE);
}

async function readState(page: Page) {
  return page.evaluate(() => {
    const vis = (e: Element) => { const r = (e as HTMLElement).getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const all = (s: string) => Array.from(document.querySelectorAll(s)).filter(vis);
    const fields = all('input:not([type=hidden]), select, textarea').map((e) => {
      const id = e.getAttribute('id');
      const l = (id && document.querySelector(`label[for="${id}"]`)?.textContent) || e.getAttribute('aria-label')
        || e.getAttribute('placeholder') || e.getAttribute('name') || e.closest('label')?.textContent || '';
      const t = e.tagName === 'SELECT' ? `select(${(e as HTMLSelectElement).options.length})` : ((e as HTMLInputElement).type || e.tagName.toLowerCase());
      return { label: l.replace(/\s+/g, ' ').trim(), type: t };
    });
    const tables = all('table, [role=grid], [role=table]').map((t) => Array.from(t.querySelectorAll('thead th, tr:first-child th, [role=columnheader]')).map((h) => (h as HTMLElement).innerText.trim()));
    const dialogs = all('[role=dialog], .modal-dialog, .modal-title, [role=alertdialog]').map((d) => ((d.querySelector('.modal-title, h1, h2, h3, h4') as HTMLElement)?.innerText || d.getAttribute('aria-label') || '').trim());
    return { title: document.title, fields, tables, dialogs };
  });
}

function sigOf(route: string, ctls: Ctl[]): string {
  const labels = [...new Set(ctls.map((c) => `${c.tag}|${c.role}|${cleanLabel(c.label)}`))].sort().join('\n');
  return route + '|' + createHash('sha1').update(labels).digest('hex').slice(0, 16);
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('.spinner, .loading, [aria-busy=true]'))
    .some((e) => (e as HTMLElement).getBoundingClientRect().width > 0), null, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(SETTLE_MS);
}

async function clickByNth(page: Page, nth: string): Promise<boolean> {
  const cs = await controls(page);
  const c = cs.find((x) => x.nth === nth);
  if (!c) return false;
  try { await page.locator(`[data-crawl-k="${c.k}"]`).first().click({ timeout: 4000 }); } catch { return false; }
  await settle(page);
  return true;
}

// Come back to a state: its root route, then its click path again.
async function replay(page: Page, rootUrl: string, path: string[]): Promise<boolean> {
  try { await page.goto(rootUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }); } catch { return false; }
  await settle(page);
  for (const nth of path) if (!(await clickByNth(page, nth))) return false;
  return true;
}

async function record(page: Page, sig: string, path: string[], depth: number, ctls: Ctl[]): Promise<State> {
  const r = await readState(page).catch(() => ({ title: '', fields: [], tables: [], dialogs: [] }));
  const route = routeKey(page.url());
  const idRoute = route.includes(':id');
  const st: State = {
    sig, route, path: path.map((p) => cleanLabel(p.split('|')[2]) || p.split('|').slice(0, 2).join(' ')), depth,
    title: cleanLabel(r.title),
    controls: [...new Map(ctls.map((c) => [c.nth.split('|').slice(0, 3).join('|'), { kind: c.role || c.tag, label: cleanLabel(c.label) }])).values()].filter((c) => c.label),
    fields: [...new Map(r.fields.map((f) => [f.label + f.type, { label: cleanLabel(f.label), type: f.type }])).values()],
    tables: r.tables.map((t) => t.map(cleanLabel).filter(Boolean)).filter((t) => t.length),
    dialogs: idRoute ? r.dialogs.map(cleanLabel).filter(Boolean) : r.dialogs.map(cleanLabel).filter(Boolean),
    tried: 0,
  };
  states.set(sig, st);
  return st;
}

// Depth-first walk from the state the page is in now.
async function walk(page: Page, rootUrl: string, path: string[], depth: number): Promise<void> {
  if (outOfTime()) return;
  const ctls = await controls(page);
  const route = routeKey(page.url());
  if (!page.url().includes(LIVE_HOST)) return;
  const sig = sigOf(route, ctls);
  if (states.has(sig)) return;
  const st = await record(page, sig, path, depth, ctls);
  if (states.size % 5 === 0 || Date.now() - lastLog > 120000) {
    lastLog = Date.now();
    save(false);
    console.log(`${states.size} states, ${rootQueue.length} screens queued, ${apis.size} calls, ${minutes().toFixed(0)} min; now ${route} ${st.path.join(' > ').slice(-80)}`);
  }
  if (depth >= MAX_DEPTH) return;
  const todo = ctls.filter((c) => !NEVER_DEEP.test(c.label) && !(c.tag === 'a' && /^(https?:)?\/\//.test(c.label))).slice(0, PER_STATE);
  for (const c of todo) {
    if (outOfTime()) return;
    st.tried++;
    // be at this state
    let here = sigOf(routeKey(page.url()), await controls(page));
    if (here !== sig) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(300);
      here = sigOf(routeKey(page.url()), await controls(page));
      if (here !== sig && !(await replay(page, rootUrl, path))) { st.error = 'could not come back'; return; }
    }
    const before = page.url();
    if (!(await clickByNth(page, c.nth))) continue;
    const after = page.url();
    if (!after.includes(LIVE_HOST)) { await page.goBack().catch(() => {}); continue; }
    if (routeKey(after) !== routeKey(before)) {
      // another screen: queue it as a start of its own, do not wander into it from here
      const k = routeKey(after);
      if (!rootSeen.has(k)) { rootSeen.add(k); rootQueue.push(after); }
      continue;
    }
    await walk(page, rootUrl, [...path, c.nth], depth + 1);
  }
}

async function testPatientUrl(s: AscendSession): Promise<string> {
  const [first, last] = TEST_PATIENT;
  const q = new URLSearchParams({ term: last ?? '', startFrom: '0', showInactive: 'false' });
  const j = (await s.call('GET', `/patient/smartIndex?${q}`)).json as any;
  const rows: any[] = Array.isArray(j) ? j : (j?.data ?? j?.patients ?? j?.content ?? []);
  const p = rows.find((r) => String(r?.firstName).toLowerCase() === String(first).toLowerCase() && String(r?.lastName).toLowerCase() === String(last).toLowerCase());
  return p?.id ? `${BASE}/pm#/patient/overview/${p.id}` : '';
}

function roots(): string[] {
  const out = new Set<string>(process.env.VFD_DEEP_NO_DASHBOARD === '1' ? [] : [`${BASE}/pm#dashboard`]);
  if (ROOTS_FILE && existsSync(ROOTS_FILE)) {
    for (const sc of JSON.parse(readFileSync(ROOTS_FILE, 'utf8')) as { route: string }[]) {
      if (sc.route.includes(':id') || /#(\w+Tab|accordion\w*)$/.test(sc.route)) continue; // in-page anchors, record screens
      if (ONLY && !ONLY.test(sc.route)) continue;
      out.add(BASE + sc.route);
    }
  }
  return [...out];
}

function save(done: boolean) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'states.json'), JSON.stringify([...states.values()], null, 1));
  writeFileSync(join(OUT, 'api.json'), JSON.stringify([...apis.values()].sort((a, b) => a.path.localeCompare(b.path)), null, 1));
  writeFileSync(join(OUT, 'live-updates.json'), JSON.stringify(Object.fromEntries(stomp), null, 1));
  writeFileSync(join(OUT, 'summary.json'), JSON.stringify({ done, started: new Date(t0).toISOString(), minutes: +minutes().toFixed(1),
    screens_queued: rootQueue.length,
    states: states.size, routes: new Set([...states.values()].map((s) => s.route)).size, api_calls: apis.size,
    blocked: [...apis.values()].filter((a) => a.blocked).map((a) => `${a.method} ${a.path}`),
    live_update_kinds: stomp.size }, null, 1));
  // what is left for the next run: the unfinished start first, then the queue (stays on CT 115, never in the map doc)
  writeFileSync(join(OUT, 'queue.json'), JSON.stringify({ remaining: current ? [current, ...rootQueue] : [...rootQueue],
    seen: [...rootSeen] }, null, 1), { mode: 0o600 });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const guard = new SignInGuard(STATE_DIR);
  const s = new AscendSession(guard);
  const page = await s.open();
  await s.context!.route('**/*', guardRoute);
  // a pop-up or new tab (an imaging viewer, a help page) is closed at once; the walk stays on its own page
  s.context!.on('page', (p) => { if (p !== page) p.close().catch(() => {}); });
  page.on('response', async (res) => {
    const ct = res.headers()['content-type'] ?? '';
    const body = ct.includes('json') ? await res.json().catch(() => undefined) : undefined;
    noteApi(res.request(), res.status(), false, body, ct.split(';')[0]);
  });
  page.on('websocket', (ws) => {
    const note = (dir: string, payload: string | Buffer) => {
      const text = typeof payload === 'string' ? payload : '';
      const cmd = text.split('\n')[0].trim();
      const dest = /\ndestination:([^\n]*)/.exec(text)?.[1] ?? '';
      if (!cmd) return;
      const key = `${dir} ${cmd} ${maskPath(dest)}`.trim();
      stomp.set(key, (stomp.get(key) ?? 0) + 1);
    };
    ws.on('framereceived', (f) => note('in', f.payload));
    ws.on('framesent', (f) => note('out', f.payload));
  });
  try {
    await s.signIn();
    armed = true;
    if (RESUME) {
      const q = JSON.parse(readFileSync(join(RESUME, 'queue.json'), 'utf8')) as { remaining: string[]; seen: string[] };
      for (const k of q.seen) rootSeen.add(k);
      rootQueue.push(...q.remaining);
      console.log(`signed in; read-only; resuming ${RESUME}: ${q.remaining.length} screens left; out ${OUT}`);
    } else {
      const list = roots();
      const pt = WITH_PATIENT ? await testPatientUrl(s).catch(() => '') : '';
      if (pt) list.splice(1, 0, pt);
      console.log(`signed in; read-only; ${list.length} roots; test patient ${pt ? 'found' : 'NOT found'}; out ${OUT}`);
      for (const u of list) { const k = routeKey(u); if (!rootSeen.has(k)) { rootSeen.add(k); rootQueue.push(u); } }
    }
    while (rootQueue.length) {
      if (outOfTime()) break;
      const url = rootQueue.shift()!;
      current = url;
      if (await replay(page, url, [])) await walk(page, url, [], 0);
      if (!outOfTime()) current = '';
    }
    save(!outOfTime());
    console.log(`done: ${states.size} states, ${apis.size} calls, ${stomp.size} live-update kinds, ${minutes().toFixed(0)} min`);
  } catch (e) {
    save(false);
    console.log('stopped:', (e as Error).message.split('\n')[0]);
  } finally {
    console.log('guard after:', JSON.stringify(guard.check()));
    await s.close();
  }
}
