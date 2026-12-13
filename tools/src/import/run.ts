import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCached, fetchReal, type FetchOptions } from '../fetch';
import { orderBySchema, writeJson } from '../json';
import { parseId } from '../ids';
import { loadLayers } from '../load';
import type { Manifest, NotesFile, SourceId, SourceRecord } from '../types';
import { aol } from './aol';
import { iserverd } from './iserverd';
import { nina } from './nina';

export interface ImportContext {
  // Page URL to archive timestamp. fetch sets the timestamp of the capture it uses.
  pages: Record<string, string>;
  notes: NotesFile;
  fetch: (url: string, timestamp: string) => Promise<string>;
}
export interface ImportResult { places: Record<string, SourceRecord>; report: string[] }
export interface Importer {
  // The archive index query that lists the pages, for a manifest with no pages.
  index?: string;
  marker?: string;
  run: (ctx: ImportContext) => Promise<ImportResult>;
}

const IMPORTERS: Partial<Record<SourceId, Importer>> = { aol, iserverd, nina };
const OUT = '.cache/out';

function schema(name: string): Record<string, any> {
  return JSON.parse(readFileSync(new URL(`../../../schema/${name}.schema.json`, import.meta.url), 'utf8'));
}

function ordered(value: unknown, name: string): unknown {
  const s = schema(name);
  return orderBySchema(value, s, s, { [`${name}.schema.json`]: s });
}

// The index lines are "original timestamp statuscode". Keeps status 200.
function readIndex(text: string): Record<string, string> {
  const pages: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const [url, timestamp, status] = line.trim().split(/\s+/);
    if (status === '200' && /^[0-9]{14}$/.test(timestamp)) pages[url] ??= timestamp;
  }
  return pages;
}

function diffFile(root: string, a: string, b: string): string {
  const path = (rel: string) => (existsSync(join(root, rel)) ? rel : '/dev/null');
  const res = spawnSync('diff', ['-u', '--label', a, '--label', b, path(a), path(b)], { cwd: root, encoding: 'utf8' });
  if (res.status !== 0 && res.status !== 1) throw new Error(`diff ${a}: ${res.stderr || res.error?.message}`);
  return res.stdout;
}

const jsonFiles = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []);

// Imports a source into .cache/out and returns the diff against catalog/. Only write changes catalog/.
export async function runImport(
  source: string,
  opts: { root?: string; write?: boolean; fetch?: FetchOptions } = {},
): Promise<{ report: string[]; diff: string }> {
  const importer = IMPORTERS[source as SourceId];
  if (!importer) throw new Error(`usage: npm run import -- <${Object.keys(IMPORTERS).join('|')}> [--write]`);
  const root = opts.root ?? '.';
  const fetchOpts: FetchOptions = { cacheDir: join(root, '.cache'), ...opts.fetch };
  const manifest: Manifest = JSON.parse(readFileSync(join(root, 'catalog/manifest.json'), 'utf8'));
  const entry = manifest.sources[source as SourceId];
  if (!Object.keys(entry.pages).length && importer.index) {
    entry.pages = readIndex(await fetchCached(importer.index, fetchOpts));
  }

  const { places, report } = await importer.run({
    pages: entry.pages,
    notes: loadLayers(join(root, 'catalog')).notes,
    fetch: async (url, timestamp) => {
      const got = await fetchReal(url, timestamp, { ...fetchOpts, marker: importer.marker });
      entry.pages[url] = got.timestamp;
      return got.body;
    },
  });

  const files: Record<string, Record<string, SourceRecord>> = {};
  for (const [id, record] of Object.entries(places)) (files[parseId(id).file] ??= {})[id] = record;
  const outDir = join(root, OUT, 'sources', source);
  rmSync(outDir, { recursive: true, force: true });
  for (const [file, list] of Object.entries(files)) {
    writeJson(join(outDir, `${file}.json`), ordered({ source, places: list }, 'source'));
  }
  writeJson(join(root, OUT, 'manifest.json'), ordered(manifest, 'manifest'));

  const catalogDir = join(root, 'catalog/sources', source);
  const names = [...new Set([...jsonFiles(catalogDir), ...jsonFiles(outDir)])].sort();
  const diff = [
    diffFile(root, 'catalog/manifest.json', `${OUT}/manifest.json`),
    ...names.map((f) => diffFile(root, `catalog/sources/${source}/${f}`, `${OUT}/sources/${source}/${f}`)),
  ].join('');

  if (opts.write) {
    rmSync(catalogDir, { recursive: true, force: true });
    if (existsSync(outDir)) cpSync(outDir, catalogDir, { recursive: true });
    copyFileSync(join(root, OUT, 'manifest.json'), join(root, 'catalog/manifest.json'));
  }
  return { report, diff };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  runImport(args.filter((a) => a !== '--write')[0], { write }).then(
    ({ report, diff }) => {
      for (const line of report) console.log(line);
      process.stdout.write(diff);
    },
    (e) => {
      console.error((e as Error).message);
      process.exit(1);
    },
  );
}
