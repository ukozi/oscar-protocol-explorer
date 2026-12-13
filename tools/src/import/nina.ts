import { archiveUrl, cite, NoCaptureError } from '../fetch';
import { headingsOf, readTables, type Table } from '../html';
import type { Direction, SourceField, SourceRecord } from '../types';
import type { ImportContext, Importer, ImportResult } from './run';

const SNAC_BOX = ['ID', 'Origin', 'Name', 'Foodgroup', 'Service', 'Status', 'Version'];
const FOODGROUP_BOX = ['ID', 'Name', 'Service', 'Status', 'Version'];
// Some pages name the third column Note.
const FIELDS = [['Name', 'Type', 'Notes'], ['Name', 'Type', 'Note']];
const CLASS = ['Name', 'Value', 'Notes'];
// Sections with this heading hold IServerd's text.
const QUOTED = 'From Aleksandr Shutko';
// The heading of the SNAC's own field table.
const DATA = 'SNAC Data';
// The SNACs whose sub-pages are ICQ meta variants.
const META: Record<string, string> = { ICQ_DB_QUERY: '0015/0002', ICQ_DB_REPLY: '0015/0003' };

export interface NinaClass { name: string; tags: { tag: string; name: string }[] }

const own = (tables: Table[]) => tables.filter((t) => !t.headings.some((h) => h.startsWith(QUOTED)));

// The first row that has all the names, the rows below it, and the column of each name.
function columns(t: Table, names: string[]): { rows: string[][]; col: Record<string, number> } | null {
  const at = t.rows.findIndex((row) => names.every((n) => row.includes(n)));
  if (at < 0) return null;
  return { rows: t.rows.slice(at + 1), col: Object.fromEntries(names.map((n) => [n, t.rows[at].indexOf(n)])) };
}

// The row below the header row of the first table that has all the columns, by column name.
function infoBox(tables: Table[], names: string[]): Record<string, string> | null {
  for (const t of tables) {
    const c = columns(t, names);
    if (c?.rows[0]) return Object.fromEntries(names.map((n) => [n, c.rows[0][c.col[n]] ?? '']));
  }
  return null;
}

// Each 0x number in the text, as four hex digits.
function numbers(s: string): string[] {
  return [...s.matchAll(/(?<![0-9a-z])0x([0-9a-f]{1,4})(?![0-9a-z])/gi)].map((m) => m[1].toUpperCase().padStart(4, '0'));
}

function direction(origin: string): Direction | undefined {
  const v = origin.toLowerCase();
  if (v === 'both' || (v.includes('client') && /server|host/.test(v))) return 'both';
  if (v === 'client') return 'client';
  if (v === 'server' || v === 'host') return 'server';
  return undefined;
}

function fields(tables: Table[]): SourceField[] {
  const out: SourceField[] = [];
  for (const t of own(tables)) {
    if (t.headings[t.headings.length - 1] !== DATA) continue;
    const c = columns(t, FIELDS[0]) ?? columns(t, FIELDS[1]);
    if (!c) continue;
    for (const row of c.rows) {
      const name = row[c.col.Name];
      const type = row[c.col.Type];
      if (!name || !type) continue;
      const bits = /^u?int(8|16|32|64)\b/.exec(type);
      out.push(bits ? { name, type, size: Number(bits[1]) / 8 } : { name, type });
    }
  }
  return out;
}

// A cell that shows the name of a missing template has no value.
const value = (cell = '') => (cell.startsWith('Template:') ? '' : cell);

function record(cells: Record<string, string>, list: SourceField[], archived: string): SourceRecord {
  const box = Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, value(v)]));
  const out: Partial<SourceRecord> = {};
  const dir = direction(box.Origin ?? '');
  if (box.Name) out.name = box.Name;
  if (dir) out.direction = dir;
  if (box.Service) out.service = box.Service;
  if (box.Status) out.status = box.Status;
  if (box.Version) out.version = box.Version;
  if (list.length) out.fields = list;
  return { ...out, ...cite(archived) };
}

// A SNAC page. The url is the page's archive URL.
export function parseNinaSnac(html: string, url: string): { id: string; record: SourceRecord } {
  const tables = readTables(html);
  const box = infoBox(own(tables), SNAC_BOX);
  if (!box) throw new Error('no info box');
  const ids = numbers(box.ID);
  if (ids.length !== 2) throw new Error(`no SNAC number in "${box.ID}"`);
  return { id: ids.join('/'), record: record(box, fields(tables), url) };
}

// A food group page and its classes. The url is the page's archive URL.
export function parseNinaFoodgroup(html: string, url: string): { id: string; record: SourceRecord; classes: NinaClass[] } {
  const tables = own(readTables(html));
  const box = infoBox(tables, FOODGROUP_BOX);
  if (!box) throw new Error('no info box');
  const ids = numbers(box.ID);
  if (ids.length !== 1) throw new Error(`no food group number in "${box.ID}"`);
  const classes: NinaClass[] = [];
  for (const t of tables) {
    const heading = /^(?:TLV )?Class:\s*(.+)$/.exec(t.headings[t.headings.length - 1] ?? '');
    const c = columns(t, CLASS);
    if (!heading || !c) continue;
    const tags = c.rows.flatMap((row) => {
      const tag = numbers(row[c.col.Value] ?? '');
      return tag.length === 1 && row[c.col.Name] ? [{ tag: tag[0], name: row[c.col.Name] }] : [];
    });
    classes.push({ name: heading[1], tags });
  }
  return { id: ids[0], record: record(box, [], url), classes };
}

// A sub-page of ICQ_DB_QUERY or ICQ_DB_REPLY, as a variant of that SNAC. A heading of the page states the
// numbers as SNAC(15,02)/<request>/<subtype>.
export function parseNinaMeta(html: string, url: string, parent: string): { id: string; record: SourceRecord } {
  const [fg, sub] = parent.split('/').map((n) => parseInt(n, 16));
  const stated = headingsOf(html)
    .map((h) => /SNAC\(([0-9a-f]+),\s*([0-9a-f]+)\)\/([0-9a-f]{4})\/([0-9a-f]{4})\b/i.exec(h))
    .find((m) => m && parseInt(m[1], 16) === fg && parseInt(m[2], 16) === sub);
  if (!stated) throw new Error('the request and subtype numbers are not stated');
  const tables = readTables(html);
  const box = infoBox(own(tables), SNAC_BOX) ?? {};
  const page = decodeURIComponent(new URL(cite(url).url).pathname.split('/').pop() ?? '');
  const id = `${parent}/meta-${stated[3].toUpperCase()}-${stated[4].toUpperCase()}`;
  return { id, record: record({ ...box, Name: page }, fields(tables), url) };
}

type Kind = { kind: 'snac' | 'foodgroup' } | { kind: 'meta'; parent: string };

function kindOf(url: string): Kind | null {
  let path: string;
  try {
    const u = new URL(url);
    if (u.search) return null;
    path = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  const m = /^\/wiki\/Protocols\/OSCAR\/(SNAC|Foodgroups)\/([^/]+)(\/.+)?$/.exec(path);
  if (!m) return null;
  if (!m[3]) return { kind: m[1] === 'SNAC' ? 'snac' : 'foodgroup' };
  return m[1] === 'SNAC' && META[m[2]] ? { kind: 'meta', parent: META[m[2]] } : null;
}

async function importNina(ctx: ImportContext): Promise<ImportResult> {
  const report: string[] = [];
  const found = new Map<string, { url: string; record: SourceRecord; redirected: boolean }>();
  const classes: { cls: NinaClass; archived: string }[] = [];

  for (const url of Object.keys(ctx.pages).sort()) {
    const kind = kindOf(url);
    if (!kind) continue;
    let html: string;
    try {
      html = await ctx.fetch(url, ctx.pages[url]);
    } catch (e) {
      if (!(e instanceof NoCaptureError)) throw e;
      report.push(e.message);
      continue;
    }
    const archived = archiveUrl(url, ctx.pages[url]);
    let parsed: { id: string; record: SourceRecord };
    try {
      if (kind.kind === 'foodgroup') {
        const fg = parseNinaFoodgroup(html, archived);
        classes.push(...fg.classes.map((cls) => ({ cls, archived })));
        parsed = fg;
      } else if (kind.kind === 'meta') parsed = parseNinaMeta(html, archived, kind.parent);
      else parsed = parseNinaSnac(html, archived);
    } catch (e) {
      report.push(`${url}: ${(e as Error).message}`);
      continue;
    }
    // Of a redirect pair, keep the page that is not a redirect.
    const redirected = html.includes('mw-redirectedfrom');
    const had = found.get(parsed.id);
    if (!had || (had.redirected && !redirected)) found.set(parsed.id, { url, record: parsed.record, redirected });
    else if (had.redirected === redirected) report.push(`${url}: ${parsed.id} is also on ${had.url}`);
  }

  const places: Record<string, SourceRecord> = Object.fromEntries([...found].map(([id, f]) => [id, f.record]));
  for (const map of ctx.notes.constants?.nina ?? []) {
    const matched = classes.filter((c) => c.cls.name.startsWith(map.prefix));
    if (!matched.length) report.push(`class ${map.prefix}: on no food group page`);
    for (const { cls, archived } of matched) {
      for (const id of map.under) {
        const place = places[id];
        if (!place) {
          report.push(`class ${cls.name}: no record for ${id}`);
          continue;
        }
        place.tlvs = [...new Set([...(place.tlvs ?? []), ...cls.tags.map((t) => t.tag)])].sort();
        for (const t of cls.tags) places[`${id}/${t.tag}`] ??= { name: t.name, ...cite(archived) };
      }
    }
  }
  return { places, report };
}

export const nina: Importer = {
  index: 'https://web.archive.org/cdx/search/cdx?url=wiki.nina.chat/wiki/Protocols/OSCAR*'
    + '&output=txt&fl=original,timestamp,statuscode&filter=statuscode:200&collapse=urlkey&limit=3000',
  marker: 'mw-content-text',
  run: importNina,
};
