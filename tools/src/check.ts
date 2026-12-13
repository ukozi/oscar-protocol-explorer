import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import type { ErrorObject, ValidateFunction } from 'ajv';
import { parseId } from './ids';
import { readFiles, type LayerKind } from './load';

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
export function check(dir: string): string[] {
  const failures: string[] = [];
  const validate = validators();
  let files;
  try {
    files = readFiles(dir);
  } catch (e) {
    return [(e as Error).message];
  }

  const named = new Set<string>();
  const placed: { rel: string; id: string; parent: string | null }[] = [];

  for (const f of files) {
    const ok = validate[f.kind](f.data);
    if (!ok) for (const e of validate[f.kind].errors ?? []) failures.push(`${f.rel}: ${describe(e)}`);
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
  return failures;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const failures = check(process.argv[2] ?? 'catalog');
  for (const f of failures) console.log(f);
  process.exit(failures.length ? 1 : 0);
}
