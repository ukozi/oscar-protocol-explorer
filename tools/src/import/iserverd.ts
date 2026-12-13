import { archiveUrl, cite, NoCaptureError } from '../fetch';
import { readTables } from '../html';
import type { Direction, SourceField, SourceRecord } from '../types';
import type { ImportContext, Importer, ImportResult } from './run';

export interface IserverdEntry { id: string; label: string; direction?: Direction; page?: string }

const SIZES: Record<string, number> = { byte: 1, word: 2, dword: 4, qword: 8 };
const DIRECTIONS: Record<string, Direction> = { client: 'client', server: 'server', 'client/server': 'both' };
const hex = (n: string) => n.toUpperCase().padStart(4, '0');

// The families and their rows. A row has a page when the number links to snac_XX_YY.html.
export function parseIserverdFamilies(html: string): IserverdEntry[] {
  const links = new Set([...html.matchAll(/href="(snac_[0-9a-f]{2}_[0-9a-f]{2}\.html)"/gi)].map((m) => m[1].toLowerCase()));
  const out: IserverdEntry[] = [];
  let family: string | null = null;
  for (const t of readTables(html)) {
    const head = /^Family 0x([0-9a-f]{4})\b/i.exec(t.rows[0]?.[0] ?? '');
    if (head) {
      family = hex(head[1]);
      out.push({ id: family, label: t.rows[0][1] ?? '' });
      continue;
    }
    if (!family) continue;
    for (const row of t.rows) {
      const n = /^0x([0-9a-f]{1,4})$/i.exec(row[0] ?? '');
      if (row.length !== 3 || !n) continue;
      const entry: IserverdEntry = { id: `${family}/${hex(n[1])}`, label: row[2] };
      const direction = DIRECTIONS[row[1].toLowerCase()];
      if (direction) entry.direction = direction;
      const page = `snac_${family.slice(2).toLowerCase()}_${hex(n[1]).slice(2).toLowerCase()}.html`;
      if (links.has(page)) entry.page = page;
      out.push(entry);
    }
  }
  if (!family) throw new Error('no family heading');
  return out;
}

// A SNAC page, with the type of each layout row in order. The url is the page's archive URL.
export function parseIserverdSnac(html: string, url: string): SourceRecord {
  const fields: SourceField[] = [];
  for (const t of readTables(html)) {
    // The first table is the SNAC header.
    if (t.rows[0]?.[4] === 'SNAC family') continue;
    for (const row of t.rows) {
      // Some rows have a stray empty cell in front.
      const type = row.length === 5 || row.length === 6 ? row[row.length - 3] : '';
      if (!/^[a-z]/i.test(type)) continue;
      const size = SIZES[type.split(' ')[0].toLowerCase()];
      fields.push(size ? { name: type, type, size } : { name: type, type });
    }
  }
  return { ...(fields.length ? { fields } : {}), ...cite(url) };
}

async function importIserverd(ctx: ImportContext): Promise<ImportResult> {
  const report: string[] = [];
  const places: Record<string, SourceRecord> = {};
  const home = Object.keys(ctx.pages).find((u) => u.endsWith('/families.html'));
  if (!home) throw new Error('no families page in the manifest');
  const entries = parseIserverdFamilies(await ctx.fetch(home, ctx.pages[home]));
  const archived = archiveUrl(home, ctx.pages[home]);

  for (const e of entries) {
    const record: SourceRecord = { label: e.label, ...(e.direction ? { direction: e.direction } : {}), ...cite(archived) };
    places[e.id] = record;
    if (e.id.length === 4) continue;
    if (!e.page) {
      report.push(`${e.id}: no page`);
      continue;
    }
    const url = new URL(e.page, home).href;
    if (!ctx.pages[url]) {
      report.push(`${e.id}: ${url} is not in the manifest`);
      continue;
    }
    let html: string;
    try {
      html = await ctx.fetch(url, ctx.pages[url]);
    } catch (err) {
      if (!(err instanceof NoCaptureError)) throw err;
      report.push(err.message);
      continue;
    }
    try {
      const page = parseIserverdSnac(html, archiveUrl(url, ctx.pages[url]));
      places[e.id] = { ...page, label: e.label, ...(e.direction ? { direction: e.direction } : {}) };
    } catch (err) {
      report.push(`${url}: ${(err as Error).message}`);
    }
  }
  return { places, report };
}

export const iserverd: Importer = {
  index: 'https://web.archive.org/cdx/search/cdx?url=iserverd.khstu.ru/oscar/*'
    + '&output=txt&fl=original,timestamp,statuscode&filter=statuscode:200&collapse=urlkey&sort=reverse&limit=3000',
  marker: 'SNAC',
  run: importIserverd,
};
