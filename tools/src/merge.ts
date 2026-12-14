import { parseId } from './ids';
import type { Layers } from './load';
import type {
  Catalog, Difference, Direction, Example, ImplField, ImplRecord, MergedImpl, Place, ReadingField, SourceField, SourceId, SourceRecord,
} from './types';

const SOURCES: SourceId[] = ['aol', 'iserverd', 'nina'];
const SERVER = 'open-oscar-server';
const HEX = /^[0-9A-F]{4}$/;
const GO_SIZES: Record<string, number> = { uint8: 1, uint16: 2, uint32: 4, uint64: 8 };

const lastSegment = (id: string) => id.split('/').pop()!;
const sourceRecord = (layers: Layers, s: SourceId, id: string): SourceRecord | undefined => layers.sources[s]?.[id];
const serverRecord = (layers: Layers, id: string): ImplRecord | undefined => layers.implementations[SERVER]?.[id];

function fromSource(fields: SourceField[]): ReadingField[] {
  return fields.map((f) => ({ name: f.name, type: f.type, size: f.size ?? null }));
}
function fromImpl(fields: ImplField[]): ReadingField[] {
  return fields.map((f) => ({ name: f.name, type: f.type, size: GO_SIZES[f.type] ?? null }));
}

// Fields of one party: a source id or an implementation id.
function fieldsOf(layers: Layers, party: string, id: string): ReadingField[] | null {
  if ((SOURCES as string[]).includes(party)) {
    const f = sourceRecord(layers, party as SourceId, id)?.fields;
    return f ? fromSource(f) : null;
  }
  const f = layers.implementations[party]?.[id]?.fields;
  return f ? fromImpl(f) : null;
}

function readingOf(layers: Layers, id: string): Place['reading'] {
  const chosen = layers.notes.places[id]?.reading?.from;
  const order = chosen ? [chosen] : [SERVER, 'nina', 'aol', 'iserverd'];
  for (const from of order) {
    const fields = fieldsOf(layers, from, id);
    if (fields) return { from, fields };
  }
  return null;
}

function directionOf(layers: Layers, id: string, reading: Place['reading']): Direction | null {
  const own = reading && (SOURCES as string[]).includes(reading.from)
    ? sourceRecord(layers, reading.from as SourceId, id)?.direction
    : undefined;
  if (own) return own;
  for (const s of ['aol', 'nina', 'iserverd'] as SourceId[]) {
    const d = sourceRecord(layers, s, id)?.direction;
    if (d) return d;
  }
  return null;
}

// The example with the meaning of each value in the notes put on the segments of its label.
function withMeans(example: Example | undefined, means: Record<string, string> | undefined): Example | null {
  if (!example) return null;
  if (!means) return example;
  return { ...example, segments: example.segments.map((s) => (Object.hasOwn(means, s.label) ? { ...s, means: means[s.label] } : s)) };
}

function compareIds(a: string, b: string): number {
  const rank = (id: string) => (HEX.test(lastSegment(id)) ? 0 : 1);
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

function distinct<T>(values: Record<string, T>, key: (v: T) => string): boolean {
  return new Set(Object.values(values).map(key)).size > 1;
}

function differencesOf(layers: Layers, id: string, groupNames: string[], tlvChildren: string[]): Difference[] {
  const out: Difference[] = [];
  const isGroup = id === groupNames.at(-1);
  const strip = (s: string) => {
    if (isGroup) return s;
    const hit = groupNames.filter((g) => g && s.startsWith(g) && s.length > g.length).sort((a, b) => b.length - a.length)[0];
    return hit ? s.slice(hit.length) : s;
  };

  const names: Record<string, string> = {};
  for (const s of SOURCES) {
    const n = sourceRecord(layers, s, id)?.name;
    if (n) names[s] = n;
  }
  const constant = serverRecord(layers, id)?.constant;
  if (constant) names[SERVER] = constant;
  if (distinct(names, (v) => strip(norm(v)))) out.push({ aspect: 'name', values: names });

  const dirs: Record<string, string> = {};
  for (const s of SOURCES) {
    const d = sourceRecord(layers, s, id)?.direction;
    if (d) dirs[s] = d;
  }
  if (distinct(dirs, (v) => v)) out.push({ aspect: 'direction', values: dirs });

  // IServerd gives a byte layout, not a field list.
  const parties = [...SOURCES.filter((s) => s !== 'iserverd'), ...Object.keys(layers.implementations)];
  const lists: Record<string, ReadingField[]> = {};
  for (const p of parties) {
    const f = fieldsOf(layers, p, id);
    if (f) lists[p] = f;
  }
  const entries = Object.entries(lists);
  const text = (f: (l: ReadingField[]) => string) => Object.fromEntries(entries.map(([p, l]) => [p, f(l)]));

  if (distinct(lists, (l) => String(l.length))) out.push({ aspect: 'field-count', values: text((l) => String(l.length)) });

  const seq = (l: ReadingField[]) => l.map((f) => norm(f.name));
  const reordered = entries.some(([, a], i) => entries.slice(i + 1).some(([, b]) => {
    const [x, y] = [seq(a), seq(b)];
    return x.length === y.length && x.join() !== y.join() && [...x].sort().join() === [...y].sort().join();
  }));
  if (reordered) out.push({ aspect: 'field-order', values: text((l) => l.map((f) => f.name).join(',')) });

  const sized = entries.some(([, a], i) => entries.slice(i + 1).some(([, b]) =>
    a.length === b.length && a.some((f, k) => f.size !== null && b[k].size !== null && f.size !== b[k].size)));
  if (sized) out.push({ aspect: 'field-size', values: text((l) => l.map((f) => f.size ?? '?').join(',')) });

  const tags: Record<string, string> = {};
  for (const s of SOURCES) {
    const t = sourceRecord(layers, s, id)?.tlvs;
    if (t) tags[s] = [...new Set(t)].sort().join(',');
  }
  for (const [impl, recs] of Object.entries(layers.implementations)) {
    const t = tlvChildren.filter((c) => recs[c]).map(lastSegment);
    if (t.length) tags[impl] = t.sort().join(',');
  }
  if (distinct(tags, (v) => v)) out.push({ aspect: 'tlv-tags', values: tags });
  return out;
}

export function buildCatalog(layers: Layers): Catalog {
  const ids = new Set<string>(['oscar']);
  const add = (id: string) => ids.add(id);
  Object.keys(layers.notes.places).forEach(add);
  for (const s of SOURCES) Object.keys(layers.sources[s] ?? {}).forEach(add);
  for (const recs of Object.values(layers.implementations)) Object.keys(recs).forEach(add);

  const parsed = new Map([...ids].map((id) => [id, parseId(id)]));
  for (const [id, p] of parsed) {
    if (p.parent && !ids.has(p.parent)) throw new Error(`${id}: parent ${p.parent} is named by no layer`);
  }

  const childrenOf = new Map<string, string[]>();
  for (const [id, p] of parsed) if (p.parent) (childrenOf.get(p.parent) ?? childrenOf.set(p.parent, []).get(p.parent)!).push(id);
  const children = (id: string): string[] => {
    const kids = (childrenOf.get(id) ?? []).sort(compareIds);
    const order = layers.notes.places[id]?.order;
    if (!order) return kids;
    const listed = order.map((seg) => (id === 'oscar' ? seg : `${id}/${seg}`)).filter((k) => kids.includes(k));
    return [...listed, ...kids.filter((k) => !listed.includes(k))];
  };

  const places: Record<string, Place> = {};
  const groupNames = (id: string): string[] => {
    const head = id.split('/')[0];
    if (!HEX.test(head)) return [id];
    const names = [...SOURCES.map((s) => sourceRecord(layers, s, head)?.name), serverRecord(layers, head)?.constant]
      .filter((n): n is string => !!n).map(norm);
    return [...names, head === id ? id : head];
  };

  for (const [id, p] of parsed) {
    const notes = layers.notes.places[id] ?? {};
    const records: Place['records'] = {};
    for (const s of SOURCES) {
      const r = sourceRecord(layers, s, id);
      if (r) records[s] = r;
    }

    const implementations: Record<string, MergedImpl> = {};
    for (const [impl, info] of Object.entries(layers.manifest.implementations)) {
      const review = notes.reviews?.[impl] ?? { mark: 'not reviewed' as const };
      const rec = layers.implementations[impl]?.[id];
      if (rec) implementations[impl] = { ...rec, review };
      else if (info.generated && (p.kind === 'snac' || p.kind === 'tlv')) implementations[impl] = { state: 'absent', review };
    }

    const reading = readingOf(layers, id);
    const server = serverRecord(layers, id);
    const name = notes.name ?? records.aol?.name ?? records.nina?.name ?? server?.constant ?? id;
    const uses = [...new Set(notes.uses ?? [])].sort();

    let exampleOf: string | null = null;
    if (id !== 'oscar') {
      for (let a = p.parent; a; a = parsed.get(a)?.parent ?? null) {
        const ex = serverRecord(layers, a)?.example;
        if (ex) {
          if (ex.segments.some((s) => s.place === id)) exampleOf = a;
          break;
        }
      }
    }

    places[id] = {
      id, kind: p.kind, parent: p.parent, children: children(id),
      number: HEX.test(lastSegment(id)) ? lastSegment(id) : null,
      name, title: notes.title ?? null, summary: notes.summary ?? null, direction: directionOf(layers, id, reading),
      records, implementations,
      differences: differencesOf(layers, id, groupNames(id), (childrenOf.get(id) ?? []).filter((c) => parsed.get(c)!.kind === 'tlv')),
      reading, uses, selector: notes.selector ?? null, cites: notes.cites ?? [],
      example: withMeans(server?.example, notes.example?.means), exampleOf, counts: null,
    };
  }

  const tally = (group: string) => {
    const snacs = places[group].children.filter((c) => places[c].kind === 'snac');
    const states = snacs.map((c) => serverRecord(layers, c)?.state);
    const n = (s: string) => states.filter((x) => x === s).length;
    return { snacs: snacs.length, handled: n('handled'), sent: n('sent'), defined: n('defined') };
  };
  const groups = Object.values(places).filter((pl) => pl.kind === 'foodgroup');
  for (const g of groups) g.counts = tally(g.id);
  places.oscar.counts = groups.reduce(
    (sum, g) => ({ snacs: sum.snacs + g.counts!.snacs, handled: sum.handled + g.counts!.handled, sent: sum.sent + g.counts!.sent, defined: sum.defined + g.counts!.defined }),
    { snacs: 0, handled: 0, sent: 0, defined: 0 },
  );

  return { version: 1, manifest: layers.manifest, places };
}
