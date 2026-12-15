// The card's next_visit: the NV part of the patient's newest finished clinical note (decisions 2729-2732). The back
// office ends a visit's clinical note with 'NV:' and what the next visit is for; Vida's engine reads it to choose the
// next visit and its title. The part taken is the 'NV:' heading and the lines after it up to the first blank line,
// nothing after (decision 2730: not 'Additional Notes' or the rest of the template).
//
// Ascend's calls (TEST 72486, proven on the made-up Test 1): GET /patient/{id}/progress/note/ - the patient's Progress
// Notes list, rows of every type; the clinical notes are rows of type ClinicalNote with text (plain, or HTML from the
// editor), created (epoch ms) and isDraft. The newest by created that is not a draft is the note read; when it has no
// NV part, next_visit is null (an older note's NV is never used - the newest finished note decides).
// Nothing here prints or keeps patient data.
import type { Caller } from './patients.ts';

const rows = (j: unknown): any[] => (Array.isArray(j) ? j : Array.isArray((j as any)?.content) ? (j as any).content : []);

// A note's text as plain lines: the editor's HTML breaks become new lines, tags and the common entities go.
export function plain(t: string): string {
  return t.replace(/\r\n?/g, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

// 'NV:' and the lines after it up to the first blank line, each line trimmed; null when the note has no 'NV:'. Text on
// the heading's own line ('NV: UL fills') is kept. A heading with nothing under it but one blank line takes the lines
// after that blank line (the editor sometimes puts an empty line under a heading).
export function nvPart(text: unknown): string | null {
  const lines = plain(String(text ?? '')).split('\n').map((l) => l.trim());
  const i = lines.findIndex((l) => /^NV\s*:/i.test(l));
  if (i < 0) return null;
  const out = [lines[i]];
  let j = i + 1;
  if (lines[i].replace(/^NV\s*:/i, '').trim() === '' && lines[j] === '' && (lines[j + 1] ?? '') !== '') j += 1;
  for (; j < lines.length && lines[j] !== ''; j++) out.push(lines[j]);
  const nv = out.join('\n');
  return nv.replace(/^NV\s*:/i, '').trim() === '' ? null : nv;
}

// The newest finished clinical note's NV part, or null.
export function newestNv(list: unknown): string | null {
  const notes = rows(list).filter((n) => n?.type === 'ClinicalNote' && n.isDraft !== true && typeof n.created === 'number')
    .sort((a, b) => b.created - a.created);
  return notes.length ? nvPart(notes[0].text ?? notes[0].noteText) : null;
}

export async function nextVisit(s: Caller, pid: string): Promise<string | null> {
  return newestNv((await s.call('GET', `/patient/${pid}/progress/note/`)).json);
}
