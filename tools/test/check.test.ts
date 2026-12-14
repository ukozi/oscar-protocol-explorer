import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { check } from '../src/check';

const mini = 'tools/test/fixtures/mini';
const copies: string[] = [];

function copy(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mini-'));
  copies.push(dir);
  cpSync(mini, dir, { recursive: true });
  return dir;
}

function edit(dir: string, file: string, change: (json: any) => void): void {
  const path = join(dir, file);
  const json = JSON.parse(readFileSync(path, 'utf8'));
  change(json);
  writeFileSync(path, JSON.stringify(json, null, 2) + '\n');
}

afterEach(() => {
  for (const dir of copies.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('check', () => {
  it('passes a clean catalog', () => {
    expect(check(mini)).toEqual([]);
  });

  it('rejects an unknown key in a source record', () => {
    const dir = copy();
    edit(dir, 'sources/nina/00F0.json', (j) => { j.places['00F0/0001'].extra = 1; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('sources/nina/00F0.json');
    expect(out[0]).toContain('extra');
  });

  it('rejects a label in a source record', () => {
    const dir = copy();
    edit(dir, 'sources/iserverd/00F0.json', (j) => { j.places['00F0/0001'].label = 'Example thing'; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('sources/iserverd/00F0.json');
    expect(out[0]).toContain('label');
  });

  it('rejects an id filed under the wrong food group', () => {
    const dir = copy();
    edit(dir, 'sources/nina/00F0.json', (j) => { j.places['00F1/0001'] = j.places['00F0/0001']; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('sources/nina/00F0.json');
    expect(out[0]).toContain('00F1/0001');
  });

  it('rejects an id that is not canonical', () => {
    const dir = copy();
    edit(dir, 'sources/nina/00F0.json', (j) => { j.places['00f0/1'] = j.places['00F0/0001']; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('sources/nina/00F0.json');
    expect(out[0]).toContain('00f0/1');
  });

  it('rejects the meaning of a value that no segment of the example has', () => {
    const dir = copy();
    edit(dir, 'notes/00F0.json', (j) => { j.places['00F0/0001'].example.means = { count: 'one', ChannelID: 'instant message' }; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('notes/00F0.json');
    expect(out[0]).toContain('00F0/0001');
    expect(out[0]).toContain('ChannelID');
  });

  it('rejects a place whose parent no layer names', () => {
    const dir = copy();
    edit(dir, 'sources/nina/00F0.json', (j) => { j.places['00F0/0009/0001'] = j.places['00F0/0001/0001']; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('sources/nina/00F0.json');
    expect(out[0]).toContain('00F0/0009/0001');
  });
});
