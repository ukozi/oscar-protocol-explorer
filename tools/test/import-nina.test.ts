import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Transport } from '../src/fetch';
import { nina, parseNinaFoodgroup, parseNinaMeta, parseNinaSnac } from '../src/import/nina';
import { runImport } from '../src/import/run';

const fixture = (name: string) => readFileSync(join('tools/test/fixtures/nina', name), 'utf8');
const WIKI = 'https://wiki.nina.chat/wiki/Protocols/OSCAR';
const archived = (url: string, ts = '20240101000000') => `https://web.archive.org/web/${ts}/${url}`;

describe('parseNinaSnac', () => {
  const url = `${WIKI}/SNAC/EXAMPLE__THING`;

  it('reads the info box and the field table', () => {
    expect(parseNinaSnac(fixture('snac-thing.html'), archived(url))).toEqual({
      id: '00F0/0001',
      record: {
        name: 'EXAMPLE__THING',
        direction: 'server',
        service: 'BOS',
        status: 'Active',
        version: '1.25',
        fields: [
          { name: 'count', type: 'uint16 (word)', size: 2 },
          { name: 'label', type: 'string08' },
        ],
        url,
        archiveUrl: archived(url),
        retrieved: '2024-01-01',
      },
    });
  });

  it('stores no text from the notes column', () => {
    expect(JSON.stringify(parseNinaSnac(fixture('snac-thing.html'), archived(url)))).not.toMatch(/Zebra|second line/);
  });

  it('skips the fields of a section from Aleksandr Shutko', () => {
    const { id, record } = parseNinaSnac(fixture('snac-shutko.html'), archived(`${WIKI}/SNAC/EXAMPLE__OTHER`));
    expect(id).toBe('00F0/0002');
    expect(record.direction).toBe('client');
    expect(record.fields?.map((f) => f.name)).toEqual(['tags', 'flags']);
  });

  it('reads only the SNAC Data table, not the datatype and TLV tables below it', () => {
    const { id, record } = parseNinaSnac(fixture('snac-nested.html'), archived(`${WIKI}/SNAC/EXAMPLE__LIST`));
    expect(id).toBe('00F0/0003');
    expect(record.fields).toEqual([
      { name: 'entries', type: 'Rest of SNAC array of EXAMPLE__ENTRY' },
      { name: 'extra', type: 'Rest of SNAC array of TLV' },
    ]);
  });

  it('reads a field table whose third header is Note', () => {
    const html = fixture('snac-thing.html').replace('<th>Notes</th>', '<th>Note</th>');
    expect(parseNinaSnac(html, archived(url)).record.fields?.map((f) => f.name)).toEqual(['count', 'label']);
  });

  it('reads the origin Host as the server', () => {
    const html = fixture('snac-thing.html').replace('<td>Server</td>', '<td>Host</td>');
    expect(parseNinaSnac(html, archived(url)).record.direction).toBe('server');
  });

  it('rejects a page without an info box', () => {
    expect(() => parseNinaSnac(fixture('meta-unnumbered.html'), archived(url))).toThrow('no info box');
  });
});

describe('parseNinaFoodgroup', () => {
  it('reads the info box and the classes, without the quoted section', () => {
    const url = `${WIKI}/Foodgroups/EXAMPLE`;
    const parsed = parseNinaFoodgroup(fixture('foodgroup.html'), archived(url));
    expect(parsed).toEqual({
      id: '00F0',
      record: { name: 'EXAMPLE', service: 'BOS', status: 'Active', version: '1', url, archiveUrl: archived(url), retrieved: '2024-01-01' },
      classes: [
        { name: 'EXAMPLE__TAGS', tags: [{ tag: '0001', name: 'EXAMPLE__TAGS_FIRST' }, { tag: '000A', name: 'EXAMPLE__TAGS_SECOND' }] },
        { name: 'EXAMPLE__FLAGS', tags: [{ tag: '0002', name: 'EXAMPLE__FLAGS_ON' }] },
      ],
    });
    expect(JSON.stringify(parsed)).not.toMatch(/Zebra/);
  });

  it('stores no info box value that is a link to a missing template', () => {
    const url = `${WIKI}/Foodgroups/EXAMPLE`;
    const missing = (n: string) => `<td><a href="/w/index.php?title=Template:Protocols/OSCAR/Foodgroups/EXAMPLE/${n}&amp;action=edit&amp;redlink=1"`
      + ` class="new">Template:Protocols/OSCAR/Foodgroups/EXAMPLE/${n}</a></td>`;
    const html = '<div id="mw-content-text"><table class="wikitable"><tbody>'
      + '<tr><th>ID</th><th>Name</th><th>Service</th><th>Status</th><th>Version</th></tr>'
      + `<tr><td>0x00F0</td><td>EXAMPLE</td>${missing('Service')}${missing('Status')}${missing('Version')}</tr>`
      + '</tbody></table></div>';
    expect(parseNinaFoodgroup(html, archived(url)).record)
      .toEqual({ name: 'EXAMPLE', url, archiveUrl: archived(url), retrieved: '2024-01-01' });
  });
});

describe('parseNinaMeta', () => {
  const url = `${WIKI}/SNAC/ICQ_DB_QUERY/EXAMPLE_GROUP/EXAMPLE_META`;

  it('reads the request and subtype stated for its own SNAC, and no quoted field', () => {
    expect(parseNinaMeta(fixture('meta.html'), archived(url), '0015/0002')).toEqual({
      id: '0015/0002/meta-07D0-0FA0',
      record: {
        name: 'EXAMPLE_META', direction: 'client', service: 'BOS', status: 'Active', version: '1.2',
        url, archiveUrl: archived(url), retrieved: '2024-01-01',
      },
    });
  });

  it('rejects a page that states one number only', () => {
    expect(() => parseNinaMeta(fixture('meta-unnumbered.html'), archived(url), '0015/0003'))
      .toThrow('the request and subtype numbers are not stated');
  });
});

const TS = '20240101000000';
const REDIRECTED = fixture('snac-thing.html').replace(
  '<div id="bodyContent">',
  '<div id="bodyContent"><span class="mw-redirectedfrom">(Redirected from <a href="#">EXAMPLE_THING</a>)</span>',
);
const PAGES: Record<string, string> = {
  [`${WIKI}/SNAC/EXAMPLE_THING`]: REDIRECTED,
  [`${WIKI}/SNAC/EXAMPLE__THING`]: fixture('snac-thing.html'),
  [`${WIKI}/SNAC/EXAMPLE__OTHER`]: fixture('snac-shutko.html'),
  [`${WIKI}/Foodgroups/EXAMPLE`]: fixture('foodgroup.html'),
  [`${WIKI}/SNAC/ICQ_DB_QUERY/EXAMPLE_GROUP/EXAMPLE_META`]: fixture('meta.html'),
  [`${WIKI}/SNAC/ICQ_DB_REPLY/EXAMPLE_LOST`]: fixture('meta-unnumbered.html'),
};
const INDEX = 'https://web.archive.org/cdx/search/cdx?url=wiki.nina.chat/wiki/Protocols/OSCAR*'
  + '&output=txt&fl=original,timestamp,statuscode&filter=statuscode:200&collapse=urlkey&limit=3000';

function server(override: Record<string, string> = {}) {
  const calls: string[] = [];
  const bodies: Record<string, string> = {};
  for (const [url, body] of Object.entries({ ...PAGES, ...override })) bodies[`https://web.archive.org/web/${TS}id_/${url}`] = body;
  bodies[INDEX] = [
    ...Object.keys(PAGES).map((u) => `${u} ${TS} 200`),
    `${WIKI}/SNAC/EXAMPLE__GONE ${TS} 404`,
    `${WIKI} ${TS} 200`,
  ].join('\n') + '\n';
  const transport: Transport = async (url) => {
    calls.push(url);
    return url in bodies ? { status: 200, body: bodies[url] } : { status: 404, body: '' };
  };
  return { calls, fetch: { transport, gapMs: 0 } };
}

function root(pages: Record<string, string> = Object.fromEntries(Object.keys(PAGES).map((u) => [u, TS]))): string {
  const dir = mkdtempSync(join(tmpdir(), 'import-'));
  const source = (title: string) => ({ title, year: 2024, home: 'https://example.test/', pages: {} });
  const manifest = {
    sources: { aol: source('A'), iserverd: source('I'), nina: { ...source('N'), pages } },
    implementations: {},
  };
  mkdirSync(join(dir, 'catalog/notes'), { recursive: true });
  writeFileSync(join(dir, 'catalog/manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(join(dir, 'catalog/notes/00F0.json'), JSON.stringify({
    places: {},
    constants: { nina: [{ prefix: 'EXAMPLE__TAGS', under: ['00F0/0002'] }] },
  }, null, 2) + '\n');
  return dir;
}

function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (d.isFile()) out[join(d.parentPath, d.name)] = readFileSync(join(d.parentPath, d.name), 'utf8');
  }
  return out;
}

const read = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8'));

describe('npm run import -- nina', () => {
  it('leaves catalog/ untouched without --write and shows the hand correction it would drop', async () => {
    const dir = root();
    await runImport('nina', { root: dir, write: true, fetch: server().fetch });
    const file = join(dir, 'catalog/sources/nina/00F0.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('"name": "EXAMPLE__THING"', '"name": "EXAMPLE__THING_FIXED"'));
    const before = snapshot(join(dir, 'catalog'));

    const { diff } = await runImport('nina', { root: dir, fetch: server().fetch });

    expect(snapshot(join(dir, 'catalog'))).toEqual(before);
    expect(diff).toContain('--- catalog/sources/nina/00F0.json');
    expect(diff).toContain('+++ .cache/out/sources/nina/00F0.json');
    expect(diff).toContain('-      "name": "EXAMPLE__THING_FIXED",');
    expect(diff).toContain('+      "name": "EXAMPLE__THING",');
    expect(read(dir, '.cache/out/sources/nina/00F0.json').places['00F0/0001'].name).toBe('EXAMPLE__THING');
  });

  it('writes the records with --write, and a second run shows no diff', async () => {
    const dir = root();
    const first = await runImport('nina', { root: dir, write: true, fetch: server().fetch });
    const fg = read(dir, 'catalog/sources/nina/00F0.json');
    expect(fg.source).toBe('nina');
    expect(Object.keys(fg.places)).toEqual(['00F0', '00F0/0001', '00F0/0002', '00F0/0002/0001', '00F0/0002/000A']);
    expect(fg.places['00F0/0001'].url).toBe(`${WIKI}/SNAC/EXAMPLE__THING`);
    expect(fg.places['00F0/0002'].tlvs).toEqual(['0001', '000A']);
    expect(fg.places['00F0/0002/000A']).toEqual({
      name: 'EXAMPLE__TAGS_SECOND',
      url: `${WIKI}/Foodgroups/EXAMPLE`,
      archiveUrl: archived(`${WIKI}/Foodgroups/EXAMPLE`),
      retrieved: '2024-01-01',
    });
    expect(read(dir, 'catalog/sources/nina/0015.json').places).toEqual({
      '0015/0002/meta-07D0-0FA0': {
        name: 'EXAMPLE_META',
        direction: 'client',
        service: 'BOS',
        status: 'Active',
        version: '1.2',
        url: `${WIKI}/SNAC/ICQ_DB_QUERY/EXAMPLE_GROUP/EXAMPLE_META`,
        archiveUrl: archived(`${WIKI}/SNAC/ICQ_DB_QUERY/EXAMPLE_GROUP/EXAMPLE_META`),
        retrieved: '2024-01-01',
      },
    });
    expect(first.report).toEqual([`${WIKI}/SNAC/ICQ_DB_REPLY/EXAMPLE_LOST: the request and subtype numbers are not stated`]);

    const second = await runImport('nina', { root: dir, fetch: server().fetch });
    expect(second.diff).toBe('');
  });

  it('asks the index for status 200 captures only', () => {
    expect(nina.index).toContain('&filter=statuscode:200');
  });

  it('reads the page list from the index once and keeps status 200 only', async () => {
    const dir = root({});
    const first = server();
    await runImport('nina', { root: dir, write: true, fetch: first.fetch });
    expect(first.calls.filter((c) => c === INDEX)).toHaveLength(1);
    expect(read(dir, 'catalog/manifest.json').sources.nina.pages).toEqual({
      ...Object.fromEntries(Object.keys(PAGES).map((u) => [u, TS])),
      [WIKI]: TS,
    });
    expect(first.calls).not.toContain(`https://web.archive.org/web/${TS}id_/${WIKI}`);

    const second = server();
    await runImport('nina', { root: dir, fetch: second.fetch });
    expect(second.calls).toEqual([]);
  });

  it('stops with the URL when the archive is offline, and writes nothing', async () => {
    const dir = root();
    const offline = '<title>Internet Archive: Temporarily Offline</title><h1>Temporarily Offline</h1>';
    const before = snapshot(join(dir, 'catalog'));
    await expect(runImport('nina', { root: dir, write: true, fetch: server({ [`${WIKI}/SNAC/EXAMPLE__OTHER`]: offline }).fetch }))
      .rejects.toThrow(`${WIKI}/SNAC/EXAMPLE__OTHER`);
    expect(snapshot(join(dir, 'catalog'))).toEqual(before);
    expect(existsSync(join(dir, '.cache/out/sources/nina'))).toBe(false);
  });
});

describe('a page whose capture is an outage page', () => {
  const OUTAGE = '<html><body><p>The wiki is not available.</p></body></html>';
  const OLD = '20240101000000';
  const MID = '20250101000000';
  const NEW = '20260101000000';
  const THING = `${WIKI}/SNAC/EXAMPLE__THING`;
  const OTHER = `${WIKI}/SNAC/EXAMPLE__OTHER`;
  // Page URL to timestamp to body, oldest first.
  const CAPTURES: Record<string, Record<string, string>> = {
    [THING]: { [OLD]: OUTAGE, [MID]: fixture('snac-thing.html'), [NEW]: OUTAGE },
    [OTHER]: { [OLD]: OUTAGE, [NEW]: OUTAGE },
  };

  function archive() {
    const calls: string[] = [];
    const transport: Transport = async (url) => {
      calls.push(url);
      if (url.startsWith('https://web.archive.org/cdx/')) {
        const page = new URL(url).searchParams.get('url') ?? '';
        return { status: 200, body: Object.keys(CAPTURES[page] ?? {}).join('\n') + '\n' };
      }
      const m = /^https:\/\/web\.archive\.org\/web\/(\d{14})id_\/(.+)$/.exec(url);
      const body = m && CAPTURES[m[2]]?.[m[1]];
      return body ? { status: 200, body } : { status: 404, body: '' };
    };
    return { calls, fetch: { transport, gapMs: 0 } };
  }

  it('uses the newest real capture of the page and records its timestamp in the manifest', async () => {
    const dir = root({ [THING]: OLD });
    const { calls, fetch } = archive();
    await runImport('nina', { root: dir, write: true, fetch });

    expect(read(dir, 'catalog/manifest.json').sources.nina.pages).toEqual({ [THING]: MID });
    expect(read(dir, 'catalog/sources/nina/00F0.json').places['00F0/0001'].archiveUrl).toBe(archived(THING, MID));
    const index = calls.filter((c) => c.startsWith('https://web.archive.org/cdx/'));
    expect(index).toHaveLength(1);
    expect(index[0]).toContain('&filter=statuscode:200');
    expect(calls.filter((c) => c.includes('id_/'))).toEqual([OLD, NEW, MID].map((ts) => `https://web.archive.org/web/${ts}id_/${THING}`));
  });

  it('reports and skips a page that has no real capture', async () => {
    const dir = root({ [THING]: OLD, [OTHER]: OLD });
    const { report } = await runImport('nina', { root: dir, write: true, fetch: archive().fetch });

    expect(report).toContain(`${OTHER}: no real capture in the archive`);
    expect(Object.keys(read(dir, 'catalog/sources/nina/00F0.json').places)).toEqual(['00F0/0001']);
  });

  it('remembers a page that has no real capture, so a rerun makes no request and still reports it', async () => {
    const dir = root({ [THING]: OLD, [OTHER]: OLD });
    await runImport('nina', { root: dir, write: true, fetch: archive().fetch });

    const again = archive();
    const { report, diff } = await runImport('nina', { root: dir, fetch: again.fetch });
    expect(again.calls).toEqual([]);
    expect(report).toContain(`${OTHER}: no real capture in the archive`);
    expect(diff).toBe('');
  });
});
