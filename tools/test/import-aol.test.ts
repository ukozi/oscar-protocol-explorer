import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAol, parseAolClasses } from '../src/import/aol';
import { runImport } from '../src/import/run';

const html = readFileSync(join('tools/test/fixtures/aol/page.html'), 'utf8');
const url = 'http://dev.aol.com/aim/oscar/';
const archived = `https://web.archive.org/web/20090420103942/${url}`;
const cite = { url, archiveUrl: archived, retrieved: '2009-04-20' };

describe('parseAol', () => {
  const { places } = parseAol(html, archived);

  it('reads a SNAC heading as the number and name', () => {
    expect(places['00F0/0001']).toEqual({
      name: 'EXAMPLE__THING',
      fields: [
        { name: 'count', type: 'u16', size: 2 },
        { name: 'label', type: 'string08' },
        { name: 'tags', type: 'Rest of SNAC array of TLV' },
      ],
      uses: ['EXAMPLE__CODE', 'EXAMPLE__TAGS'],
      ...cite,
    });
  });

  it('reads a SNAC with no table and leaves the direction unset', () => {
    expect(places['00F0/000B']).toEqual({ name: 'EXAMPLE__EMPTY', ...cite });
  });

  it('takes the food group number from its SNACs', () => {
    expect(places['00F0']).toEqual({ name: 'EXAMPLE', ...cite });
    expect(places['0003']).toEqual({ name: 'OTHER', ...cite });
    expect(places['0003/0002'].fields).toEqual([{ name: 'time', type: 'u32', size: 4 }]);
  });

  it('has only food groups and SNACs, and stores no notes text', () => {
    expect(Object.keys(places).sort()).toEqual(['0003', '0003/0002', '00F0', '00F0/0001', '00F0/000B']);
    expect(JSON.stringify(places)).not.toMatch(/Zebra/);
  });

  it('rejects a page with no food group heading', () => {
    expect(() => parseAol('<html><body><p>Not found</p></body></html>', archived)).toThrow('no food group');
  });
});

describe('parseAolClasses', () => {
  it('reads the tags of each TLV class as four hex digits', () => {
    expect(parseAolClasses(html)).toEqual([
      { name: 'EXAMPLE__TAGS', tags: [{ tag: '0001', name: 'FIRST_TAG' }, { tag: '004A', name: 'BIG_TAG' }] },
    ]);
  });
});

describe('npm run import -- aol', () => {
  const TS = '20090420103942';
  const fetch = {
    transport: async (u: string) => (u === `https://web.archive.org/web/${TS}id_/${url}` ? { status: 200, body: html } : { status: 404, body: '' }),
    gapMs: 0,
  };

  function root(): string {
    const dir = mkdtempSync(join(tmpdir(), 'import-'));
    const source = (title: string, pages: Record<string, string>) => ({ title, year: 2009, home: 'https://example.test/', pages });
    const manifest = {
      sources: { aol: source('A', { [url]: TS }), iserverd: source('I', {}), nina: source('N', {}) },
      implementations: {},
    };
    mkdirSync(join(dir, 'catalog/notes'), { recursive: true });
    writeFileSync(join(dir, 'catalog/manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    writeFileSync(join(dir, 'catalog/notes/00F0.json'), JSON.stringify({
      places: {},
      constants: { aol: [{ prefix: 'EXAMPLE__TAGS', under: ['00F0/0001'] }, { prefix: 'EXAMPLE__NONE', under: ['00F0/0001'] }] },
    }, null, 2) + '\n');
    return dir;
  }

  it('writes the records and the tags of a mapped class, and a second run shows no diff', async () => {
    const dir = root();
    const first = await runImport('aol', { root: dir, write: true, fetch });
    const fg = JSON.parse(readFileSync(join(dir, 'catalog/sources/aol/00F0.json'), 'utf8'));
    expect(fg.source).toBe('aol');
    expect(Object.keys(fg.places).sort()).toEqual(['00F0', '00F0/0001', '00F0/0001/0001', '00F0/0001/004A', '00F0/000B']);
    expect(fg.places['00F0/0001'].tlvs).toEqual(['0001', '004A']);
    expect(fg.places['00F0/0001/004A']).toEqual({ name: 'BIG_TAG', url, archiveUrl: archived, retrieved: '2009-04-20' });
    expect(first.report).toEqual([
      'class EXAMPLE__NONE: on no page',
      'expected 8 food groups and 78 SNACs, found 2 and 3',
    ]);
    const second = await runImport('aol', { root: dir, fetch });
    expect(second.diff).toBe('');
  });
});
