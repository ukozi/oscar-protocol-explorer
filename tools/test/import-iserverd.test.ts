import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  const OFFLINE = '<title>Internet Archive: Temporarily Offline</title><h1>Temporarily Offline</h1>';
  // Page URL to body. A page that is not in the list gets its fixture.
  const server = (bodies: Record<string, string> = {}) => ({
    transport: async (u: string) => {
      if (u.startsWith('https://web.archive.org/cdx/')) return { status: 200, body: '' };
      const hit = Object.entries(pages).find(([url, ts]) => u === `https://web.archive.org/web/${ts}id_/${url}`);
      if (!hit) return { status: 404, body: '' };
      return { status: 200, body: bodies[hit[0]] ?? (hit[0].endsWith('families.html') ? families : snac) };
    },
    gapMs: 0,
  });

  function root(): string {
    const dir = mkdtempSync(join(tmpdir(), 'import-'));
    const source = (pages: Record<string, string>) => ({ title: 'T', year: 2005, home: 'https://example.test/', pages });
    const manifest = { sources: { aol: source({}), iserverd: source(pages), nina: source({}) }, implementations: {} };
    mkdirSync(join(dir, 'catalog/notes'), { recursive: true });
    writeFileSync(join(dir, 'catalog/manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    return dir;
  }

  function snapshot(dir: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (d.isFile()) out[join(d.parentPath, d.name)] = readFileSync(join(d.parentPath, d.name), 'utf8');
    }
    return out;
  }

  it('writes the family and SNAC records, and a second run shows no diff', async () => {
    const dir = root();
    const first = await runImport('iserverd', { root: dir, write: true, fetch: server() });
    const file = JSON.parse(readFileSync(join(dir, 'catalog/sources/iserverd/00F0.json'), 'utf8'));
    expect(file.source).toBe('iserverd');
    expect(Object.keys(file.places)).toEqual(['00F0', '00F0/0001', '00F0/0002']);
    expect(file.places['00F0']).toMatchObject({ label: 'Example things', archiveUrl: archive('20211028020827', 'families.html') });
    expect(file.places['00F0/0001']).toMatchObject({ label: 'Thing error', direction: 'both', archiveUrl: archive('20211023215045', 'snac_f0_01.html') });
    expect(file.places['00F0/0001'].fields).toHaveLength(3);
    expect(file.places['00F0/0002']).toMatchObject({ label: 'Thing is ready', direction: 'server', archiveUrl: archive('20211028020827', 'families.html') });
    expect(first.report).toEqual(['00F0/0002: no page']);
    expect((await runImport('iserverd', { root: dir, fetch: server() })).diff).toBe('');
  });

  it('stops with the URL when the archive is offline for a SNAC page, and writes nothing', async () => {
    const dir = root();
    await runImport('iserverd', { root: dir, write: true, fetch: server() });
    rmSync(join(dir, '.cache'), { recursive: true, force: true });
    const before = snapshot(join(dir, 'catalog'));
    const offline = server({ [`${base}snac_f0_01.html`]: OFFLINE });
    await expect(runImport('iserverd', { root: dir, write: true, fetch: offline })).rejects.toThrow(`${base}snac_f0_01.html`);
    expect(snapshot(join(dir, 'catalog'))).toEqual(before);
  });

  it('stops when the archive answers a SNAC page with an HTTP error', async () => {
    const dir = root();
    const busy = server();
    const transport = async (u: string) => (u.includes('snac_f0_01') ? { status: 429, body: '' } : busy.transport(u));
    await expect(runImport('iserverd', { root: dir, write: true, fetch: { transport, gapMs: 0 } })).rejects.toThrow('HTTP 429');
  });

  it('reports and skips a SNAC page that has no real capture', async () => {
    const dir = root();
    const { report } = await runImport('iserverd', { root: dir, write: true, fetch: server({ [`${base}snac_f0_01.html`]: '<p>Gone</p>' }) });
    expect(report).toContain(`${base}snac_f0_01.html: no real capture in the archive`);
  });
});
