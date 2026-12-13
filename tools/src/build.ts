import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { orderBySchema, writeJson, type SchemaSet } from './json';
import { loadLayers } from './load';
import { buildCatalog } from './merge';

function readSchema(name: string): Record<string, any> {
  return JSON.parse(readFileSync(new URL(`../../schema/${name}.schema.json`, import.meta.url), 'utf8'));
}

function schemas(): { ajv: Ajv2020; set: SchemaSet } {
  const ajv = new Ajv2020({ allErrors: true });
  const set: SchemaSet = {};
  for (const name of ['manifest', 'source', 'implementation']) {
    set[`${name}.schema.json`] = readSchema(name);
    ajv.addSchema(set[`${name}.schema.json`], `${name}.schema.json`);
  }
  return { ajv, set };
}

// Writes dist/catalog.json. Returns the failures; an empty list means it validated and was written.
export function build(dir: string, out = 'dist/catalog.json'): string[] {
  const catalog = buildCatalog(loadLayers(dir));
  const { ajv, set } = schemas();
  const root = readSchema('catalog');
  const validate = ajv.compile(root);
  if (!validate(catalog)) {
    return (validate.errors ?? []).map((e) => `catalog: ${e.instancePath || '/'}: ${e.message}`);
  }
  writeJson(out, orderBySchema(catalog, root, root, set));
  return [];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const failures = build(process.argv[2] ?? 'catalog');
  for (const f of failures) console.log(f);
  process.exit(failures.length ? 1 : 0);
}
