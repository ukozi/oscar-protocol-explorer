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

// Reads a URL once. Later calls read the copy in the cache.
export async function fetchCached(url: string, opts: FetchOptions = {}): Promise<string> {
  const file = join(opts.cacheDir ?? '.cache', 'archive', createHash('sha256').update(url).digest('hex'));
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
  if (opts.marker && !res.body.includes(opts.marker)) throw new Error(`${url}: no "${opts.marker}" in the capture`);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, res.body);
  return res.body;
}

// The capture of a page at a timestamp, as the server sent it.
export function fetchPage(url: string, timestamp: string, opts: FetchOptions = {}): Promise<string> {
  return fetchCached(`${ARCHIVE}${timestamp}id_/${url}`, opts);
}
