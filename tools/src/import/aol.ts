import { archiveUrl, cite } from '../fetch';
import { headingsOf, readTables } from '../html';
import type { SourceField, SourceRecord } from '../types';
import type { ImportContext, Importer, ImportResult } from './run';

export interface AolClass { name: string; tags: { tag: string; name: string }[] }

const hex = (n: number) => n.toString(16).toUpperCase().padStart(4, '0');
const SNAC_HEADING = /^SNAC:\s*(\S+)\s*-\s*Foodgroup:(\d+)\s+Type:(\d+)$/;

// A field table has these columns.
function fieldsOf(rows: string[][]): { fields: SourceField[]; uses: string[] } {
  const at = rows.findIndex((r) => r.includes('Name') && r.includes('Type') && r.includes('Notes'));
  const fields: SourceField[] = [];
  const uses: string[] = [];
  if (at < 0) return { fields, uses };
  const [name, type, notes] = ['Name', 'Type', 'Notes'].map((n) => rows[at].indexOf(n));
  for (const row of rows.slice(at + 1)) {
    if (!row[name] || !row[type]) continue;
    const bits = /^u(\d+)$/.exec(row[type]);
    fields.push(bits ? { name: row[name], type: row[type], size: Number(bits[1]) / 8 } : { name: row[name], type: row[type] });
    // The notes cell names a class as "[Class: X]". Its other text is not stored.
    const cls = /^\[Class:\s*([A-Za-z0-9_]+)\s*\]/.exec(row[notes] ?? '');
    if (cls && !uses.includes(cls[1])) uses.push(cls[1]);
  }
  return { fields, uses };
}

// The food groups and SNACs of the document. The url is the page's archive URL.
export function parseAol(html: string, url: string): { places: Record<string, SourceRecord> } {
  const tables = readTables(html);
  const places: Record<string, SourceRecord> = {};
  const groups = new Map<string, string | null>();
  for (const heading of headingsOf(html)) {
    const group = /^Foodgroup:\s*(\S+)$/.exec(heading);
    if (group) groups.set(group[1], null);
    const m = SNAC_HEADING.exec(heading);
    if (!m) continue;
    const id = `${hex(Number(m[2]))}/${hex(Number(m[3]))}`;
    const own = tables.filter((t) => t.headings[t.headings.length - 1] === heading);
    const { fields, uses } = fieldsOf(own.flatMap((t) => t.rows));
    const record: SourceRecord = { name: m[1], ...cite(url) };
    if (fields.length) record.fields = fields;
    if (uses.length) record.uses = uses;
    places[id] = record;
    const prefix = m[1].split('__')[0];
    if (groups.has(prefix)) groups.set(prefix, hex(Number(m[2])));
  }
  if (!groups.size) throw new Error('no food group heading');
  for (const [name, id] of groups) {
    if (!id) throw new Error(`no SNAC for food group ${name}`);
    places[id] = { name, ...cite(url) };
  }
  return { places };
}

// The TLV classes of the document, with the tags of each as four hex digits.
export function parseAolClasses(html: string): AolClass[] {
  const out: AolClass[] = [];
  for (const t of readTables(html)) {
    const heading = /^TLV Class:\s*(\S+)$/.exec(t.headings[t.headings.length - 1] ?? '');
    const at = t.rows.findIndex((r) => r.includes('Name') && r.includes('Tag'));
    if (!heading || at < 0) continue;
    const [name, tag] = [t.rows[at].indexOf('Name'), t.rows[at].indexOf('Tag')];
    const tags = t.rows.slice(at + 1).flatMap((row) => (row[name] && /^\d+$/.test(row[tag] ?? '')
      ? [{ tag: hex(Number(row[tag])), name: row[name] }]
      : []));
    out.push({ name: heading[1], tags });
  }
  return out;
}

const FOODGROUPS = 8;
const SNACS = 78;

async function importAol(ctx: ImportContext): Promise<ImportResult> {
  const report: string[] = [];
  const places: Record<string, SourceRecord> = {};
  const classes: { cls: AolClass; archived: string }[] = [];
  for (const url of Object.keys(ctx.pages).sort()) {
    const html = await ctx.fetch(url, ctx.pages[url]);
    const archived = archiveUrl(url, ctx.pages[url]);
    try {
      Object.assign(places, parseAol(html, archived).places);
      classes.push(...parseAolClasses(html).map((cls) => ({ cls, archived })));
    } catch (e) {
      report.push(`${url}: ${(e as Error).message}`);
    }
  }

  for (const map of ctx.notes.constants?.aol ?? []) {
    const matched = classes.filter((c) => c.cls.name.startsWith(map.prefix));
    if (!matched.length) report.push(`class ${map.prefix}: on no page`);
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

  const snacs = Object.keys(places).filter((id) => id.length === 9).length;
  const groups = Object.keys(places).filter((id) => id.length === 4).length;
  if (groups !== FOODGROUPS || snacs !== SNACS) report.push(`expected ${FOODGROUPS} food groups and ${SNACS} SNACs, found ${groups} and ${snacs}`);
  return { places, report };
}

export const aol: Importer = {
  marker: 'Foodgroup: ',
  run: importAol,
};
