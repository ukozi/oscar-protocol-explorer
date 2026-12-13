import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { check } from '../src/check';
import { checkExample } from '../src/examples';
import type { Example } from '../src/types';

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

const seg = (offset: number, length: number, layer: number, place: string | null = null) =>
  ({ offset, length, layer, label: 'x', value: '0', place });

function example(): Example {
  return {
    title: 'A packet', note: null, builtFrom: 'open-oscar-server',
    bytes: Array.from({ length: 16 }, (_, i) => i.toString(16).padStart(2, '0')),
    segments: [seg(0, 6, 1), seg(6, 10, 2)],
  };
}

// The sign-on frame of the encoder test: version 1 and TLV 0006 0a0b.
function frame(): Example {
  return {
    title: 'A frame', note: null, builtFrom: 'open-oscar-server',
    bytes: '2a 01 00 01 00 0a 00 00 00 01 00 06 00 02 0a 0b'.split(' '),
    segments: [seg(0, 1, 1), seg(1, 1, 1), seg(2, 2, 1), seg(4, 2, 1), seg(6, 10, 2), seg(6, 4, 3), seg(10, 6, 3)],
  };
}

const IMPL = 'implementations/open-oscar-server/00F0.json';
const exampleOf = (j: any) => j.places['00F0/0001'].example;

afterEach(() => {
  for (const dir of copies.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('checkExample', () => {
  it('passes a 16-byte packet with no body', () => {
    expect(checkExample(example())).toEqual([]);
  });

  it('passes a packet with a body', () => {
    const e = example();
    e.bytes.push('61', '62');
    e.segments.push(seg(16, 1, 3), seg(17, 1, 3));
    expect(checkExample(e)).toEqual([]);
  });

  it('passes a packet with one segment for the body in layer 2', () => {
    const e = example();
    e.bytes.push('61', '62');
    e.segments.push(seg(16, 2, 2), seg(16, 1, 3), seg(17, 1, 3));
    expect(checkExample(e)).toEqual([]);
  });

  it('reports a layer-2 segment that is not the whole body', () => {
    const e = example();
    e.bytes.push('61', '62');
    e.segments.push(seg(16, 1, 2), seg(16, 1, 3), seg(17, 1, 3));
    const out = checkExample(e);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('layer 2');
  });

  it('reports two body segments in layer 2', () => {
    const e = example();
    e.bytes.push('61', '62');
    e.segments.push(seg(16, 2, 2), seg(16, 2, 2), seg(16, 1, 3), seg(17, 1, 3));
    const out = checkExample(e);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('layer 2');
  });

  it('reports a byte in no segment', () => {
    const e = example();
    e.segments = [seg(0, 6, 1), seg(6, 3, 2), seg(10, 6, 2)];
    const out = checkExample(e);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('byte 9');
  });

  it('reports overlapping body segments', () => {
    const e = example();
    e.bytes.push('61', '62', '63');
    e.segments.push(seg(16, 2, 3), seg(17, 2, 3));
    const out = checkExample(e);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('layer 3');
    expect(out[0]).toContain('byte 17');
  });

  it('reports a body with no body segment', () => {
    const e = example();
    e.bytes.push('61');
    const out = checkExample(e);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('byte 16');
  });

  it('reports a packet shorter than the two headers', () => {
    const e = example();
    e.bytes = e.bytes.slice(0, 10);
    expect(checkExample(e)).toHaveLength(1);
  });

  it('reports a byte that is not two lowercase hex digits', () => {
    const e = example();
    e.bytes[3] = 'AB';
    const out = checkExample(e);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('byte 3');
  });

  it('passes a frame with a payload', () => {
    expect(checkExample(frame(), true)).toEqual([]);
  });

  it('passes a frame with no payload', () => {
    const e = frame();
    e.bytes = ['2a', '04', '00', '01', '00', '00'];
    e.segments = e.segments.filter((s) => s.layer === 1);
    expect(checkExample(e, true)).toEqual([]);
  });

  it('reports a frame layer-2 segment that is not the whole payload', () => {
    const e = frame();
    e.segments[4] = seg(6, 4, 2);
    const out = checkExample(e, true);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('layer 2');
  });

  it('reports a frame payload byte in no segment', () => {
    const e = frame();
    e.segments.pop();
    const out = checkExample(e, true);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('layer 3');
    expect(out[0]).toContain('bytes 10 to 15');
  });

  it('reports a frame shorter than the FLAP header', () => {
    const e = frame();
    e.bytes = e.bytes.slice(0, 4);
    e.segments = [];
    const out = checkExample(e, true);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('needs 6');
  });

  it('reports a segment that runs past the packet', () => {
    const e = example();
    e.segments.push(seg(14, 4, 4));
    const out = checkExample(e);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('past the end');
  });
});

describe('check, cross-file rules', () => {
  it('reports a byte in no segment, naming file and place', () => {
    const dir = copy();
    edit(dir, IMPL, (j) => { exampleOf(j).segments.splice(1, 1, seg(6, 3, 2), seg(10, 6, 2)); });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain(IMPL);
    expect(out[0]).toContain('00F0/0001');
    expect(out[0]).toContain('byte 9');
  });

  it('reports overlapping layer-3 segments', () => {
    const dir = copy();
    edit(dir, IMPL, (j) => { exampleOf(j).segments[2].length = 3; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('00F0/0001');
    expect(out[0]).toContain('layer 3');
  });

  it('reports a segment place that does not exist', () => {
    const dir = copy();
    edit(dir, IMPL, (j) => { exampleOf(j).segments[3].place = '00F0/0001/0077'; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('00F0/0001/0077');
  });

  it('reports a uses id that points nowhere', () => {
    const dir = copy();
    edit(dir, 'notes/00F0.json', (j) => { j.places['00F0/0001'].uses.push('types/nothing'); });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('notes/00F0.json');
    expect(out[0]).toContain('00F0/0001');
    expect(out[0]).toContain('types/nothing');
  });

  it('reports an order id that points nowhere', () => {
    const dir = copy();
    edit(dir, 'notes/00F0.json', (j) => { j.places['00F0/0002'].order.push('00F0/0099'); });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('00F0/0099');
  });

  it('reports a variant with no selector', () => {
    const dir = copy();
    edit(dir, 'notes/00F0.json', (j) => { delete j.places['00F0/0003/ch-0001'].selector; });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('00F0/0003/ch-0001');
    expect(out[0]).toContain('selector');
  });

  it('checks a frame example with the frame layers', () => {
    const dir = copy();
    const rel = 'implementations/open-oscar-server/frames.json';
    const record = { state: 'handled', constant: 'FLAPFrameSignon', value: '0001', example: frame() };
    writeFileSync(join(dir, rel), JSON.stringify({ implementation: 'open-oscar-server', places: { 'frames/flap-signon': record } }, null, 2) + '\n');
    expect(check(dir)).toEqual([]);

    edit(dir, rel, (j) => { j.places['frames/flap-signon'].example.segments.pop(); });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain(rel);
    expect(out[0]).toContain('frames/flap-signon');
    expect(out[0]).toContain('bytes 10 to 15');
  });

  it('reports a constant map under a place that does not exist', () => {
    const dir = copy();
    edit(dir, 'notes/00F0.json', (j) => { j.constants['open-oscar-server'][0].under.push('00F0/0042'); });
    const out = check(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('00F0/0042');
  });
});

describe('check with a base', () => {
  it('passes when the head keeps everything the base has', () => {
    expect(check(mini, { base: mini })).toEqual([]);
  });

  it('reports a place that the base has and the head does not', () => {
    const base = copy();
    edit(base, 'sources/nina/00F0.json', (j) => { j.places['00F0/0020'] = j.places['00F0/0001']; });
    const out = check(mini, { base });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('00F0/0020');
  });

  it('reports a source record that the base has and the head does not', () => {
    const base = copy();
    edit(base, 'sources/aol/00F0.json', (j) => { j.places['00F0/0001'] = j.places['00F0/0006']; });
    const out = check(mini, { base });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('00F0/0001');
    expect(out[0]).toContain('aol');
  });

  it('accepts a removed place that notes.removed lists with a reason', () => {
    const base = copy();
    edit(base, 'sources/nina/00F0.json', (j) => { j.places['00F0/0020'] = j.places['00F0/0001']; });
    const head = copy();
    edit(head, 'notes/00F0.json', (j) => { j.removed.push({ id: '00F0/0020', reason: 'Merged into 0001.' }); });
    expect(check(head, { base })).toEqual([]);
  });

  it('reports a schema failure for an example with no bytes and does not throw', () => {
    const dir = copy();
    edit(dir, IMPL, (j) => { delete exampleOf(j).bytes; });
    const out = check(dir);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((m) => m.startsWith(IMPL))).toBe(true);
  });

  it('reports a schema failure for constants that are not a list and does not throw', () => {
    const dir = copy();
    edit(dir, 'notes/00F0.json', (j) => { j.constants['open-oscar-server'] = 'x'; });
    const out = check(dir);
    expect(out.length).toBeGreaterThan(0);
    expect(out.every((m) => m.startsWith('notes/00F0.json'))).toBe(true);
  });
});
