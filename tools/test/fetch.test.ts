import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fetchPage, fetchReal, httpGet, NoCaptureError, NoMarkerError, type Transport } from '../src/fetch';

const PAGE = 'https://wiki.nina.chat/wiki/Protocols/OSCAR/SNAC/EXAMPLE__THING';
const TS = '20240101000000';
const OFFLINE = '<html><head><title>Internet Archive: Temporarily Offline</title></head>'
  + '<body><h1>Temporarily Offline</h1><p>Internet Archive is down for a while.</p></body></html>';

function serve(body: string, status = 200) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const transport: Transport = async (url, headers) => {
    calls.push({ url, headers });
    return { status, body };
  };
  return { calls, transport };
}

function files(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => d.name) : [];
}

const cache = () => join(mkdtempSync(join(tmpdir(), 'fetch-')), '.cache');

describe('fetchPage', () => {
  it('reads the capture from the archive and makes no request the second time', async () => {
    const { calls, transport } = serve('<div id="mw-content-text">page</div>');
    const opts = { cacheDir: cache(), transport, gapMs: 0, marker: 'mw-content-text' };
    expect(await fetchPage(PAGE, TS, opts)).toBe('<div id="mw-content-text">page</div>');
    expect(await fetchPage(PAGE, TS, opts)).toBe('<div id="mw-content-text">page</div>');
    expect(calls.map((c) => c.url)).toEqual([`https://web.archive.org/web/${TS}id_/${PAGE}`]);
    expect(calls[0].headers['user-agent']).toBe('oscar-protocol-explorer-tools');
  });

  it('rejects the offline page and leaves no cache file', async () => {
    const dir = cache();
    const { transport } = serve(OFFLINE);
    const offline = fetchPage(PAGE, TS, { cacheDir: dir, transport, gapMs: 0, marker: 'mw-content-text' });
    await expect(offline).rejects.toThrow(/temporarily offline/);
    await expect(offline).rejects.not.toBeInstanceOf(NoMarkerError);
    expect(files(dir)).toEqual([]);
  });

  it('rejects a status other than 200 and leaves no cache file', async () => {
    const dir = cache();
    const { transport } = serve('<div id="mw-content-text">gone</div>', 404);
    await expect(fetchPage(PAGE, TS, { cacheDir: dir, transport, gapMs: 0 })).rejects.toThrow(`${PAGE}: HTTP 404`);
    expect(files(dir)).toEqual([]);
  });

  it('rejects a capture without the marker as not real and leaves no cache file', async () => {
    const dir = cache();
    const { transport } = serve('<html><body>Bad gateway</body></html>');
    await expect(fetchPage(PAGE, TS, { cacheDir: dir, transport, gapMs: 0, marker: 'mw-content-text' }))
      .rejects.toThrow(NoMarkerError);
    expect(files(dir)).toEqual([]);
  });

  it('waits the gap between two network requests', async () => {
    const { transport } = serve('page');
    const opts = { cacheDir: cache(), transport, gapMs: 120 };
    await fetchPage(`${PAGE}_ONE`, TS, opts);
    const start = Date.now();
    await fetchPage(`${PAGE}_TWO`, TS, opts);
    expect(Date.now() - start).toBeGreaterThanOrEqual(110);
  });
});

describe('fetchReal', () => {
  it('remembers a page that has no real capture and asks the archive once', async () => {
    const dir = cache();
    const calls: string[] = [];
    const transport: Transport = async (url) => {
      calls.push(url);
      return url.includes('/cdx/') ? { status: 200, body: `${TS}\n20250101000000\n` } : { status: 200, body: 'Bad gateway' };
    };
    const opts = { cacheDir: dir, transport, gapMs: 0, marker: 'mw-content-text' };
    await expect(fetchReal(PAGE, TS, opts)).rejects.toThrow(NoCaptureError);
    expect(calls).toHaveLength(3);
    await expect(fetchReal(PAGE, TS, opts)).rejects.toThrow(`${PAGE}: no real capture in the archive`);
    await expect(fetchReal(PAGE, TS, opts)).rejects.toThrow(NoCaptureError);
    expect(calls).toHaveLength(3);
  });
});

describe('httpGet', () => {
  it('sends only the given headers and follows a redirect', async () => {
    const seen: IncomingHttpHeaders[] = [];
    const server = createServer((req, res) => {
      seen.push(req.headers);
      if (req.url === '/old') res.writeHead(302, { location: '/new' }).end();
      else res.writeHead(200, { 'content-type': 'text/html' }).end('page');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      const res = await httpGet(`http://127.0.0.1:${port}/old`, { 'user-agent': 'oscar-protocol-explorer-tools' });
      expect(res).toEqual({ status: 200, body: 'page' });
      expect(seen).toHaveLength(2);
      for (const h of seen) {
        expect(h['user-agent']).toBe('oscar-protocol-explorer-tools');
        expect(h['sec-fetch-mode']).toBeUndefined();
      }
    } finally {
      server.close();
    }
  });

  it('decodes a gzip body', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('page'));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as AddressInfo;
    try {
      expect(await httpGet(`http://127.0.0.1:${port}/`, {})).toEqual({ status: 200, body: 'page' });
    } finally {
      server.close();
    }
  });
});
