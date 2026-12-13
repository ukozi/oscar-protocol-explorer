import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConstantMap, ImplFile, ImplRecord, Manifest, NotesFile, SourceFile, SourceId, SourceRecord } from './types';

export type LayerKind = 'manifest' | 'source' | 'implementation' | 'notes';
export interface LayerFile { rel: string; kind: LayerKind; layer: string; stem: string; data: any }

export interface Layers {
  manifest: Manifest;
  sources: Record<SourceId, Record<string, SourceRecord>>;
  implementations: Record<string, Record<string, ImplRecord>>;
  notes: NotesFile;
}

function jsonFiles(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
}

function folders(dir: string): string[] {
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
}

// Every data file of a catalog directory, parsed. Throws on a file that is not JSON.
export function readFiles(dir: string): LayerFile[] {
  const out: LayerFile[] = [];
  const add = (rel: string, kind: LayerKind, layer: string) => {
    const stem = rel.split('/').pop()!.replace(/\.json$/, '');
    try {
      out.push({ rel, kind, layer, stem, data: JSON.parse(readFileSync(join(dir, rel), 'utf8')) });
    } catch (e) {
      throw new Error(`${rel}: ${(e as Error).message}`);
    }
  };
  if (existsSync(join(dir, 'manifest.json'))) add('manifest.json', 'manifest', '');
  for (const [folder, kind] of [['sources', 'source'], ['implementations', 'implementation']] as const) {
    for (const layer of folders(join(dir, folder))) {
      for (const f of jsonFiles(join(dir, folder, layer))) add(`${folder}/${layer}/${f}`, kind, layer);
    }
  }
  for (const f of jsonFiles(join(dir, 'notes'))) add(`notes/${f}`, 'notes', '');
  return out;
}

export function loadLayers(dir: string): Layers {
  const layers: Layers = {
    manifest: { sources: {} as Manifest['sources'], implementations: {} },
    sources: { aol: {}, iserverd: {}, nina: {} },
    implementations: {},
    notes: { places: {} },
  };
  for (const f of readFiles(dir)) {
    if (f.kind === 'manifest') layers.manifest = f.data as Manifest;
    else if (f.kind === 'source') {
      const file = f.data as SourceFile;
      Object.assign((layers.sources[f.layer as SourceId] ??= {}), file.places);
    } else if (f.kind === 'implementation') {
      const file = f.data as ImplFile;
      Object.assign((layers.implementations[f.layer] ??= {}), file.places);
    } else {
      const file = f.data as NotesFile;
      Object.assign(layers.notes.places, file.places);
      for (const [k, v] of Object.entries(file.constants ?? {})) {
        const list: ConstantMap[] = ((layers.notes.constants ??= {})[k] ??= []);
        list.push(...v);
      }
      if (file.removed?.length) (layers.notes.removed ??= []).push(...file.removed);
    }
  }
  return layers;
}
