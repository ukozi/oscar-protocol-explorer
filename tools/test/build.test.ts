import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build } from '../src/build';

describe('build', () => {
  it('writes keys in the order the schema lists them', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'catalog-')), 'catalog.json');
    expect(build('tools/test/fixtures/mini', out)).toEqual([]);
    const catalog = JSON.parse(readFileSync(out, 'utf8'));
    expect(Object.keys(catalog)).toEqual(['version', 'manifest', 'places']);
    expect(Object.keys(catalog.places['00F0/0001'].implementations['open-oscar-server'])).toEqual([
      'state', 'constant', 'value', 'struct', 'handler', 'fields', 'example', 'proof', 'review',
    ]);
    expect(Object.keys(catalog.manifest.implementations['open-oscar-server'])).toEqual(['name', 'url', 'version', 'generated']);
  });
});
