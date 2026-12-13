import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';

type Response = { status: number; body: string };
export type Transport = (url: string, headers: Record<string, string>) => Promise<Response>;

export interface FetchOptions {
  // Text that each good capture contains. A capture without it is an error page.
  marker?: string;
  cacheDir?: string;
  transport?: Transport;
  // Time between two network requests, in milliseconds.
  gapMs?: number;
}

const USER_AGENT = 'oscar-protocol-explorer-tools';
const ARCHIVE = 'https://web.archive.org/web/';
const INDEX = 'https://web.archive.org/cdx/search/cdx';

// A capture without the marker. The site sent an error page, not the real page.
export class NoMarkerError extends Error {}
// A page of which the archive holds no real capture.
export class NoCaptureError extends Error {}

const DECODE: Record<string, (b: Buffer) => Buffer> = { gzip: gunzipSync, deflate: inflateSync, br: brotliDecompressSync };

// Sends only the given headers. The archive blocks the headers that fetch adds.
function get(url: string, headers: Record<string, string>, redirects: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? https : http).get(url, { headers }, (res) => {
      const to = res.headers.location;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && to && redirects > 0) {
        res.resume();
        resolve(get(new URL(to, url).href, headers, redirects - 1));
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        try {
          const raw = Buffer.concat(chunks);
          const decode = DECODE[res.headers['content-encoding'] ?? ''] ?? ((b: Buffer) => b);
          resolve({ status: res.statusCode ?? 0, body: decode(raw).toString('utf8') });
        } catch (e) {
          reject(e);
        }
      });
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

export const httpGet: Transport = (url, headers) => get(url, headers, 5);

let last = 0;

// The page at the archive, as a person reads it.
export function archiveUrl(url: string, timestamp: string): string {
  return `${ARCHIVE}${timestamp}/${url}`;
}

// The url, archiveUrl and retrieved values of a record, from the archive URL of its page.
export function cite(archived: string): { url: string; archiveUrl: string; retrieved: string } {
  const m = /^https:\/\/web\.archive\.org\/web\/(\d{4})(\d{2})(\d{2})\d{6}\/(.+)$/.exec(archived);
  if (!m) throw new Error(`not an archive URL: ${archived}`);
  return { url: m[4], archiveUrl: archived, retrieved: `${m[1]}-${m[2]}-${m[3]}` };
}

const cacheFile = (opts: FetchOptions, key: string, dir = '') =>
  join(opts.cacheDir ?? '.cache', 'archive', dir, createHash('sha256').update(key).digest('hex'));

// Reads a URL once. Later calls read the copy in the cache.
export async function fetchCached(url: string, opts: FetchOptions = {}): Promise<string> {
  const file = cacheFile(opts, url);
  if (existsSync(file)) return readFileSync(file, 'utf8');

  const wait = last + (opts.gapMs ?? 1500) - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  let res;
  try {
    res = await (opts.transport ?? httpGet)(url, { 'user-agent': USER_AGENT });
  } catch (e) {
    throw new Error(`${url}: ${(e as Error).message}`);
  } finally {
    last = Date.now();
  }
  if (res.status !== 200) throw new Error(`${url}: HTTP ${res.status}`);
  if (res.body.includes('Temporarily Offline') && res.body.includes('Internet Archive')) {
    throw new Error(`${url}: the Internet Archive is temporarily offline`);
  }
  if (opts.marker && !res.body.includes(opts.marker)) throw new NoMarkerError(`${url}: no "${opts.marker}" in the capture`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, res.body);
  return res.body;
}

// The capture of a page at a timestamp, as the server sent it.
export function fetchPage(url: string, timestamp: string, opts: FetchOptions = {}): Promise<string> {
  return fetchCached(`${ARCHIVE}${timestamp}id_/${url}`, opts);
}

async function tryPage(url: string, timestamp: string, opts: FetchOptions): Promise<string | null> {
  try {
    return await fetchPage(url, timestamp, opts);
  } catch (e) {
    if (e instanceof NoMarkerError) return null;
    throw e;
  }
}

// The capture at the timestamp or, if it is not real, the newest real capture of the page.
// Adjacent captures with the same content count as one.
// The cache keeps a page with no real capture as such. Clear .cache to look for new captures.
export async function fetchReal(url: string, timestamp: string, opts: FetchOptions = {}): Promise<{ body: string; timestamp: string }> {
  const none = cacheFile(opts, archiveUrl(url, timestamp), 'none');
  const noCapture = new NoCaptureError(`${url}: no real capture in the archive`);
  if (existsSync(none)) throw noCapture;
  const first = await tryPage(url, timestamp, opts);
  if (first !== null) return { body: first, timestamp };
  const query = `${INDEX}?url=${encodeURIComponent(url)}&output=txt&fl=timestamp&filter=statuscode:200&collapse=digest`;
  const list = (await fetchCached(query, { ...opts, marker: undefined })).split('\n').map((l) => l.trim());
  for (const other of list.filter((t) => /^[0-9]{14}$/.test(t)).sort().reverse()) {
    if (other === timestamp) continue;
    const body = await tryPage(url, other, opts);
    if (body !== null) return { body, timestamp: other };
  }
  mkdirSync(join(none, '..'), { recursive: true });
  writeFileSync(none, '');
  throw noCapture;
}
