import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { writeJson } from './json';
import { loadLayers } from './load';
import { buildCatalog } from './merge';

const KEY_ORDER = [
  'version', 'manifest', 'places', 'id', 'kind', 'parent', 'children', 'number', 'name', 'summary', 'direction',
  'records', 'implementations', 'differences', 'reading', 'uses', 'selector', 'cites', 'example', 'exampleOf', 'counts',
  'aspect', 'values', 'from', 'fields', 'type', 'size', 'tag', 'label', 'service', 'status', 'tlvs', 'url', 'archiveUrl',
  'retrieved', 'state', 'constant', 'value', 'struct', 'handler', 'review', 'mark', 'reason', 'proof', 'title', 'note',
  'builtFrom', 'bytes', 'segments', 'offset', 'length', 'layer', 'place', 'source', 'field',
  'snacs', 'handled', 'sent', 'defined',
];

function schemas(): Ajv2020 {
  const ajv = new Ajv2020({ allErrors: true });
  for (const name of ['manifest', 'source', 'implementation']) {
    const schema = JSON.parse(readFileSync(new URL(`../../schema/${name}.schema.json`, import.meta.url), 'utf8'));
    ajv.addSchema(schema, `${name}.schema.json`);
  }
  return ajv;
}

// Writes dist/catalog.json. Returns the failures; an empty list means it validated and was written.
export function build(dir: string, out = 'dist/catalog.json'): string[] {
  const catalog = buildCatalog(loadLayers(dir));
  const ajv = schemas();
  const validate = ajv.compile(JSON.parse(readFileSync(new URL('../../schema/catalog.schema.json', import.meta.url), 'utf8')));
  if (!validate(catalog)) {
    return (validate.errors ?? []).map((e) => `catalog: ${e.instancePath || '/'}: ${e.message}`);
  }
  writeJson(out, catalog, KEY_ORDER);
  return [];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const failures = build(process.argv[2] ?? 'catalog');
  for (const f of failures) console.log(f);
  process.exit(failures.length ? 1 : 0);
}
