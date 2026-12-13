import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Transport = (url: string, headers: Record<string, string>) => Promise<{ status: number; body: string }>;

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

const httpGet: Transport = async (url, headers) => {
  const res = await fetch(url, { headers });
  return { status: res.status, body: await res.text() };
};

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
