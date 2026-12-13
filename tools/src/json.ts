import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

type Schema = Record<string, any>;
// Schema documents by file name, for refs such as "manifest.schema.json#/$defs/source".
export type SchemaSet = Record<string, Schema>;

function resolve(schemas: SchemaSet, root: Schema, ref: string): [Schema, Schema] {
  const [file, pointer = ''] = ref.split('#');
  const doc = file ? schemas[file] : root;
  const target = pointer.split('/').filter(Boolean).reduce<Schema>((s, part) => s[part], doc);
  return [target, doc];
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// Keys follow the order the schema lists its properties. Other keys follow, sorted.
export function orderBySchema(value: unknown, schema: Schema, root: Schema, schemas: SchemaSet): unknown {
  if (schema.$ref) {
    const [target, doc] = resolve(schemas, root, schema.$ref);
    return orderBySchema(value, target, doc, schemas);
  }
  if (Array.isArray(value)) return value.map((v) => orderBySchema(v, schema.items ?? {}, root, schemas));
  if (value === null || typeof value !== 'object') return value;
  const options: Schema[] = schema.oneOf ?? [schema];
  const objectSchema = options.find((o) => o.$ref || o.properties || o.additionalProperties) ?? {};
  if (objectSchema !== schema && objectSchema.$ref) return orderBySchema(value, objectSchema, root, schemas);
  const props: Schema = objectSchema.properties ?? {};
  const listed = Object.keys(props);
  const keys = Object.keys(value);
  const sorted = [...listed.filter((k) => keys.includes(k)), ...keys.filter((k) => !listed.includes(k)).sort(byName)];
  const rec = value as Record<string, unknown>;
  const extra = typeof objectSchema.additionalProperties === 'object' ? objectSchema.additionalProperties : {};
  return Object.fromEntries(sorted.map((k) => [k, orderBySchema(rec[k], props[k] ?? extra, root, schemas)]));
}

export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}
