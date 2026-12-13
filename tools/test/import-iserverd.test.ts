import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseIserverdFamilies, parseIserverdSnac } from '../src/import/iserverd';
import { runImport } from '../src/import/run';

const families = readFileSync('tools/test/fixtures/iserverd/families.html', 'utf8');
const snac = readFileSync('tools/test/fixtures/iserverd/snac.html', 'utf8');
const base = 'http://iserverd.khstu.ru/oscar/';
const archive = (ts: string, page: string) => `https://web.archive.org/web/${ts}/${base}${page}`;

describe('parseIserverdFamilies', () => {
  it('reads a family and its rows with label, direction and page', () => {
    expect(parseIserverdFamilies(families)).toEqual([
      { id: '00F0', label: 'Example things' },
      { id: '00F0/0001', label: 'Thing error', direction: 'both', page: 'snac_f0_01.html' },
      { id: '00F0/0002', label: 'Thing is ready', direction: 'server' },
    ]);
  });

  it('rejects a page with no family', () => {
    expect(() => parseIserverdFamilies('<html><body>Not found</body></html>')).toThrow('no family');
  });
});

describe('parseIserverdSnac', () => {
  const record = parseIserverdSnac(snac, archive('20211023215045', 'snac_f0_01.html'));

  it('stores the type of each layout row and never the description', () => {
    expect(record.fields).toEqual([
      { name: 'word', type: 'word', size: 2 },
      { name: 'dword (LE)', type: 'dword (LE)', size: 4 },
      { name: 'string', type: 'string' },
    ]);
    expect(JSON.stringify(record)).not.toMatch(/Zebra/);
  });

  it('cites the page and sets no name', () => {
    expect(record).toMatchObject({ url: `${base}snac_f0_01.html`, retrieved: '2021-10-23' });
    expect(record.name).toBeUndefined();
  });
});

describe('npm run import -- iserverd', () => {
  const pages = { [`${base}families.html`]: '20211028020827', [`${base}snac_f0_01.html`]: '20211023215045' };
  const fetch = {
    transport: async (u: string) => {
      const hit = Object.entries(pages).find(([url, ts]) => u === `https://web.archive.org/web/${ts}id_/${url}`);
      if (!hit) return { status: 404, body: '' };
      return { status: 200, body: hit[0].endsWith('families.html') ? families : snac };
    },
    gapMs: 0,
  };

  it('writes the family and SNAC records, and a second run shows no diff', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'import-'));
    const source = (pages: Record<string, string>) => ({ title: 'T', year: 2005, home: 'https://example.test/', pages });
    const manifest = { sources: { aol: source({}), iserverd: source(pages), nina: source({}) }, implementations: {} };
    mkdirSync(join(dir, 'catalog/notes'), { recursive: true });
    writeFileSync(join(dir, 'catalog/manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

    const first = await runImport('iserverd', { root: dir, write: true, fetch });
    const file = JSON.parse(readFileSync(join(dir, 'catalog/sources/iserverd/00F0.json'), 'utf8'));
    expect(file.source).toBe('iserverd');
    expect(Object.keys(file.places)).toEqual(['00F0', '00F0/0001', '00F0/0002']);
    expect(file.places['00F0']).toMatchObject({ label: 'Example things', archiveUrl: archive('20211028020827', 'families.html') });
    expect(file.places['00F0/0001']).toMatchObject({ label: 'Thing error', direction: 'both', archiveUrl: archive('20211023215045', 'snac_f0_01.html') });
    expect(file.places['00F0/0001'].fields).toHaveLength(3);
    expect(file.places['00F0/0002']).toMatchObject({ label: 'Thing is ready', direction: 'server', archiveUrl: archive('20211028020827', 'families.html') });
    expect(first.report).toEqual(['00F0/0002: no page']);
    expect((await runImport('iserverd', { root: dir, fetch })).diff).toBe('');
  });
});
