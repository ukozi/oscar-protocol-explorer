import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { staleFiles } from '../src/generated';

const GEN = 'implementations/open-oscar-server';

function catalog(file: string, text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'gen-'));
  mkdirSync(join(dir, GEN), { recursive: true });
  writeFileSync(join(dir, GEN, file), text);
  return dir;
}

// A generator that writes the same text every time.
const writes = (file: string, text: string) => (dir: string) => {
  mkdirSync(join(dir, GEN), { recursive: true });
  writeFileSync(join(dir, GEN, file), text);
};

describe('staleFiles', () => {
  it('returns nothing when the generator reproduces every file', () => {
    const dir = catalog('0001.json', '{}\n');
    expect(staleFiles(dir, writes('0001.json', '{}\n'))).toEqual([]);
  });

  it('names a file that has a hand edit', () => {
    const dir = catalog('0001.json', '{"edited":true}\n');
    expect(staleFiles(dir, writes('0001.json', '{}\n'))).toEqual([`${GEN}/0001.json`]);
  });

  it('names a file the generator no longer writes', () => {
    const dir = catalog('0002.json', '{}\n');
    expect(staleFiles(dir, () => {})).toEqual([`${GEN}/0002.json`]);
  });

  it('names a file the generator writes and the catalog lacks', () => {
    const dir = catalog('0001.json', '{}\n');
    const gen = (d: string) => {
      mkdirSync(join(d, GEN), { recursive: true });
      writeFileSync(join(d, GEN, '0001.json'), '{}\n');
      writeFileSync(join(d, GEN, '0003.json'), '{}\n');
    };
    expect(staleFiles(dir, gen)).toEqual([`${GEN}/0003.json`]);
  });

  it('does not change the catalog it checks', () => {
    const dir = catalog('0001.json', '{"edited":true}\n');
    staleFiles(dir, writes('0001.json', '{}\n'));
    expect(staleFiles(dir, writes('0001.json', '{"edited":true}\n'))).toEqual([]);
  });
});
