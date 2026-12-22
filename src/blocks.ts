// Times staff have blocked for Vida on her staff page (decisions 2809, 2810, 2811): she offers, books and moves nothing
// into them. Dentrix is not touched, so staff still book there by hand. The list lives in the records service on VM 104
// and is read on every look for openings. When it cannot be read the last copy read stands (kept on disk, so a restart
// does not open a blocked day); it holds dates, times and the office's own words, nothing about a patient.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import type { Staff } from './notes.ts';

// date YYYY-MM-DD, Eastern. from and to are HH:MM; both empty is the whole day. message: what Vida says of it, or ''.
export type Block = { id: number; date: string; from: string; to: string; message: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const good = (b: any): b is Block => Number.isInteger(b?.id) && DAY.test(b.date) && typeof b.message === 'string'
  && ((b.from === '' && b.to === '') || (TIME.test(b.from) && TIME.test(b.to) && b.from < b.to));

// The list as the service sends it; one bad row makes the whole answer unreadable, never a block silently dropped.
export function parseBlocks(body: any): Block[] {
  if (body?.ok !== true || !Array.isArray(body.blocks) || !body.blocks.every(good)) throw new Error('not a list of blocks');
  return body.blocks.map((b: Block) => ({ id: b.id, date: b.date, from: b.from, to: b.to, message: b.message.trim() }));
}

const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

// The block a visit of this length would run into, if any: touching at an end is not running into it.
export function blockOn(blocks: Block[], date: string, time: string, minutes: number): Block | undefined {
  const at = mins(time);
  return blocks.find((b) => b.date === date && (b.from === '' || (at < mins(b.to) && at + minutes > mins(b.from))));
}

export type ReadBlocks = () => Promise<Block[]>;
export const noBlocks: ReadBlocks = async () => [];

// Read with fetch; keep the last good list in file.
export function blockReader(fetch: () => Promise<unknown>, file: string, log: (s: string) => void = console.error): ReadBlocks {
  let last: Block[] | null = null;
  try { last = parseBlocks({ ok: true, blocks: JSON.parse(readFileSync(file, 'utf8')) }); } catch { /* none kept yet */ }
  return async () => {
    try {
      const now = parseBlocks(await fetch());
      if (JSON.stringify(now) !== JSON.stringify(last)) {
        writeFileSync(`${file}.new`, JSON.stringify(now), { mode: 0o600 });
        renameSync(`${file}.new`, file);
      }
      last = now;
    } catch (e) {
      log(`blocked times not read (${String((e as Error)?.message ?? e).split('\n')[0].slice(0, 120)}); ${last ? 'the last copy stands' : 'no copy kept: none applied'}`);
    }
    return last ?? [];
  };
}

// The records service's list, with this link's key and the service's own certificate as the only one trusted.
export function getBlocks(s: Staff): () => Promise<unknown> {
  const u = new URL(s.url);
  if (u.protocol !== 'https:') throw new Error('the records service address must be https');
  return () => new Promise((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port || 443, path: '/api/blocks/active', method: 'GET', ca: s.ca, timeout: 3000,
      headers: { authorization: `Bearer ${s.key}` } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`the records service answered ${res.statusCode}`));
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('the records service sent no JSON')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('the records service did not answer in time')));
    req.on('error', reject);
    req.end();
  });
}
