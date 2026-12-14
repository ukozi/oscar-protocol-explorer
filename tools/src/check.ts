import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import { checkExample } from './examples';
import { parseId } from './ids';
import { readFiles, type LayerFile, type LayerKind } from './load';

const SERVER = 'open-oscar-server';

const SCHEMA_FILES: Record<LayerKind, string> = {
  manifest: 'manifest',
  source: 'source',
  implementation: 'implementation',
  notes: 'notes',
};

function validators(): Record<LayerKind, ValidateFunction> {
  const ajv = new Ajv2020({ allErrors: true });
  const out = {} as Record<LayerKind, ValidateFunction>;
  for (const [kind, name] of Object.entries(SCHEMA_FILES)) {
    const url = new URL(`../../schema/${name}.schema.json`, import.meta.url);
    out[kind as LayerKind] = ajv.compile(JSON.parse(readFileSync(url, 'utf8')));
  }
  return out;
}

function describe(e: ErrorObject): string {
  const path = e.instancePath.split('/').slice(1).map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (e.keyword === 'additionalProperties') path.push(String(e.params.additionalProperty));
  const where = path.join(' > ');
  return e.keyword === 'additionalProperties' ? `${where}: unknown key` : `${where}: ${e.message}`;
}

// Returns a list of failures. An empty list means the catalog is clean.
// With a base, every place and source record of the base must remain, unless notes.removed lists it.
export function check(dir: string, opts: { base?: string } = {}): string[] {
  const failures: string[] = [];
  const validate = validators();
  let files;
  try {
    files = readFiles(dir);
  } catch (e) {
    return [(e as Error).message];
  }

  const named = new Set<string>();
  const invalid = new Set<string>();
  const placed: { rel: string; id: string; parent: string | null }[] = [];

  for (const f of files) {
    const ok = validate[f.kind](f.data);
    if (!ok) {
      invalid.add(f.rel);
      for (const e of validate[f.kind].errors ?? []) failures.push(`${f.rel}: ${describe(e)}`);
    }
    if (f.kind === 'manifest' || !f.data || typeof f.data.places !== 'object') continue;

    for (const id of Object.keys(f.data.places)) {
      let parsed;
      try {
        parsed = parseId(id);
      } catch {
        failures.push(`${f.rel}: ${id}: not a canonical place id`);
        continue;
      }
      if (parsed.file !== f.stem) {
        failures.push(`${f.rel}: ${id}: belongs in ${parsed.file}.json`);
        continue;
      }
      named.add(id);
      placed.push({ rel: f.rel, id, parent: parsed.parent });
    }
  }

  for (const p of placed) {
    if (p.parent && !named.has(p.parent)) failures.push(`${p.rel}: ${p.id}: parent ${p.parent} is named by no layer`);
  }

  const labels = new Map<string, Set<string>>();
  for (const f of files) {
    if (f.kind !== 'implementation' || f.layer !== SERVER || invalid.has(f.rel)) continue;
    for (const [id, rec] of Object.entries<any>(f.data?.places ?? {})) {
      if (rec?.example) labels.set(id, new Set(rec.example.segments.map((s: any) => s.label)));
    }
  }

  const missing = (rel: string, id: string, what: string, target: string) => {
    if (!named.has(target)) failures.push(`${rel}: ${id}: ${what} ${target} is named by no layer`);
  };
  for (const f of files) {
    if (invalid.has(f.rel)) continue;
    if (f.kind === 'implementation') {
      for (const [id, rec] of Object.entries<any>(f.data?.places ?? {})) {
        if (!rec?.example) continue;
        for (const m of checkExample(rec.example, id.startsWith('frames/'))) failures.push(`${f.rel}: ${id}: example: ${m}`);
        for (const s of rec.example.segments ?? []) if (s.place) missing(f.rel, id, 'example segment place', s.place);
      }
    } else if (f.kind === 'notes') {
      for (const [id, note] of Object.entries<any>(f.data?.places ?? {})) {
        for (const u of note?.uses ?? []) missing(f.rel, id, 'uses', u);
        for (const o of note?.order ?? []) missing(f.rel, id, 'order', id === 'oscar' ? o : `${id}/${o}`);
        for (const label of Object.keys(note?.example?.means ?? {})) {
          if (!labels.get(id)?.has(label)) failures.push(`${f.rel}: ${id}: example means ${label}: no segment of the example has this label`);
        }
        if (note?.kind === 'variant' || (isId(id) && parseId(id).kind === 'variant')) {
          if (!note?.selector) failures.push(`${f.rel}: ${id}: variant has no selector`);
        }
      }
      for (const [impl, maps] of Object.entries<any>(f.data?.constants ?? {})) {
        for (const m of maps) for (const u of m.under ?? []) missing(f.rel, `constants ${impl} ${m.prefix}`, 'under', u);
      }
    }
  }

  if (opts.base) failures.push(...checkBase(files, named, opts.base));
  return failures;
}

function isId(id: string): boolean {
  try {
    parseId(id);
    return true;
  } catch {
    return false;
  }
}

function checkBase(files: LayerFile[], named: Set<string>, base: string): string[] {
  let before: LayerFile[];
  try {
    before = readFiles(base);
  } catch (e) {
    return [`base: ${(e as Error).message}`];
  }
  const removed = new Set(files.flatMap((f) => (f.kind === 'notes' ? (f.data?.removed ?? []) : [])).map((r: any) => r.id));
  const records = new Set(files.filter((f) => f.kind === 'source').flatMap((f) => Object.keys(f.data?.places ?? {}).map((id) => `${f.layer} ${id}`)));
  const out: string[] = [];
  const reported = new Set<string>();
  for (const f of before) {
    if (f.kind === 'manifest') continue;
    for (const id of Object.keys(f.data?.places ?? {})) {
      if (removed.has(id)) continue;
      if (!named.has(id)) {
        if (!reported.has(id)) out.push(`${f.rel}: ${id}: in the base, missing here, and not listed in notes.removed`);
        reported.add(id);
      } else if (f.kind === 'source' && !records.has(`${f.layer} ${id}`)) {
        out.push(`${f.rel}: ${id}: the ${f.layer} record is in the base and missing here`);
      }
    }
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--base');
  const base = at >= 0 ? args.splice(at, 2)[1] : undefined;
  const failures = check(args[0] ?? 'catalog', { base });
  for (const f of failures) console.log(f);
  process.exit(failures.length ? 1 : 0);
}
