// Today's visits nobody has confirmed, for To do on the staff page (decision 2933, APPROVAL 81321). They are read from
// Ascend's own day list, only looked at, and handed to the records service, which keeps the last list in memory only.
// A visit drops off by itself once Ascend no longer calls it unconfirmed, or once its time has come.
import { local, midnight } from './booking.ts';
import type { Post } from './notes.ts';
import type { Caller } from './patients.ts';

export type Waiting = { id: string; time: string; name: string; phone: string; visit: string; left_message: boolean };

const OPEN = new Set(['UNCONFIRMED', 'LEFTMESSAGE']);
const FROM_HOUR = 7, TO_HOUR = 17;   // Eastern; outside it nobody is there to call
const EVERY_MS = 10 * 60_000;
const clean = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

// known: what a patient's record said earlier today, so each is asked for once a day.
export async function waitingToday(s: Caller, nowMs: number, known: Map<string, { name: string; phone: string }>): Promise<{ date: string; visits: Waiting[] }> {
  const { date } = local(nowMs);
  const j = (await s.call('GET', `/appointmentREST/?date=${midnight(date)}`)).json as any;
  const rows: any[] = Array.isArray(j) ? j : j?.appointments;
  if (!Array.isArray(rows)) throw new Error('the day list was not a list');
  const visits: Waiting[] = [];
  for (const v of rows.filter((x) => OPEN.has(x?.status) && !x.removedFromCalendar && x.startDateTime > nowMs && local(x.startDateTime).date === date)
    .sort((a, b) => a.startDateTime - b.startDateTime)) {
    const pid = String(v.patient?.id ?? '');
    if (!/^\d+$/.test(pid)) continue;
    let who = known.get(pid);
    if (!who) {
      const p = (await s.call('GET', `/patient/${pid}`)).json as any;
      const n = (p?.phones ?? []).find((x: any) => x?.type === 'MOBILE' && x.number) ?? (p?.phones ?? []).find((x: any) => x?.number);
      who = { name: clean(`${p?.firstName ?? ''} ${p?.lastName ?? ''}`, 120), phone: String(n?.number ?? '').replace(/\D/g, '').slice(-10) };
      known.set(pid, who);
    }
    visits.push({ id: String(v.id), time: local(v.startDateTime).time, ...who, visit: clean(v.other || v.title, 90), left_message: v.status === 'LEFTMESSAGE' });
  }
  return { date, visits };
}

// Every ten minutes in the day, Sundays off. A failed look is logged without a name and tried again next time; the
// page says when the list it shows was read.
export function keepToday(s: Caller, post: Post, now: () => number = Date.now, log: (m: string) => void = console.error) {
  const known = new Map<string, { name: string; phone: string }>();
  let day = '', busy = false;
  const tick = async (): Promise<boolean> => {
    const at = local(now()), hour = Number(at.time.slice(0, 2));
    if (busy || at.dow === 0 || hour < FROM_HOUR || hour >= TO_HOUR) return false;
    busy = true;
    try {
      if (at.date !== day) { known.clear(); day = at.date; }
      const r = await post('/api/today', await waitingToday(s, now(), known));
      if (r.status !== 200) throw new Error(`the records service answered ${r.status}`);
      return true;
    } catch (e) {
      log(`today's unconfirmed visits not sent: ${String((e as Error)?.message ?? e).split('\n')[0].slice(0, 120)}`);
      return false;
    } finally { busy = false; }
  };
  return { tick, start: () => { const t = setInterval(() => void tick(), EVERY_MS); t.unref?.(); void tick(); return () => clearInterval(t); } };
}
