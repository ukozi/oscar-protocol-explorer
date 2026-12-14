import { beforeAll, describe, expect, it } from 'vitest';
import { loadLayers } from '../src/load';
import { buildCatalog } from '../src/merge';
import type { Catalog } from '../src/types';

let cat: Catalog;
beforeAll(() => {
  cat = buildCatalog(loadLayers('tools/test/fixtures/mini'));
});
const place = (id: string) => cat.places[id];

describe('buildCatalog', () => {
  it('creates a place for every name in any layer, and the root', () => {
    expect(Object.keys(cat.places).sort()).toEqual([
      '00F0', '00F0/0001', '00F0/0001/0001', '00F0/0001/0001/ch-0002', '00F0/0002', '00F0/0002/0001',
      '00F0/0002/0002', '00F0/0003', '00F0/0003/0001', '00F0/0003/0002', '00F0/0003/ch-0001', '00F0/0004',
      '00F0/0005', '00F0/0006', '00F0/0007', '00F0/0008', 'frames/flap-signon', 'oscar', 'types/user-info',
    ]);
    expect(cat.version).toBe(1);
    expect(place('oscar').parent).toBeNull();
    expect(place('00F0/0001').parent).toBe('00F0');
    expect(place('00F0/0001').kind).toBe('snac');
    expect(place('00F0/0001/0001').number).toBe('0001');
  });

  it('creates oscar when no layer names it', () => {
    const layers = loadLayers('tools/test/fixtures/mini');
    delete layers.notes.places.oscar;
    expect(buildCatalog(layers).places.oscar.name).toBe('oscar');
  });

  it('rejects a missing parent that is not oscar', () => {
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.notes.places['00F1/0001'] = { name: 'Orphan' };
    expect(() => buildCatalog(layers)).toThrow('00F1/0001');
  });

  it('names a place from notes, then AOL, NINA, the server constant, the id', () => {
    expect(place('00F0/0001').name).toBe('Example thing');
    expect(place('00F0/0006').name).toBe('AOL NAME');
    expect(place('00F0/0004').name).toBe('FOUR');
    expect(place('00F0/0005').name).toBe('OnlyConstant');
    expect(place('00F0/0003').name).toBe('00F0/0003');
    expect(place('00F0/0003/0001').name).toBe('Three one');
    const layers = loadLayers('tools/test/fixtures/mini');
    Object.assign(layers.sources.iserverd['00F0/0003'], { label: 'A title' });
    expect(buildCatalog(layers).places['00F0/0003'].name).toBe('00F0/0003');
    delete layers.notes.places['00F0/0005'];
    delete layers.implementations['open-oscar-server']['00F0/0005'];
    layers.sources.nina['00F0/0005'] = { ...layers.sources.nina['00F0/0004'], name: undefined };
    expect(buildCatalog(layers).places['00F0/0005'].name).toBe('00F0/0005');
  });

  it('takes the direction from the reading source, else the first document that has one', () => {
    expect(place('00F0/0001').direction).toBe('server');
    expect(place('00F0/0006').direction).toBe('client');
    expect(place('00F0/0003').direction).toBeNull();
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.notes.places['00F0/0001'].reading = { from: 'iserverd', reason: 'x' };
    expect(buildCatalog(layers).places['00F0/0001'].direction).toBe('both');
  });

  it('reads fields from the notes override, else server, NINA, AOL, IServerd', () => {
    expect(place('00F0/0001').reading).toEqual({
      from: 'open-oscar-server',
      fields: [{ name: 'Count', type: 'uint16', size: 2 }, { name: 'Label', type: 'string', size: null }],
    });
    expect(place('00F0/0004').reading).toEqual({
      from: 'nina',
      fields: [{ name: 'a', type: 'uint16 (word)', size: 2 }, { name: 'b', type: 'uint8', size: null }],
    });
    expect(place('00F0/0003').reading).toEqual({ from: 'iserverd', fields: [{ name: 'x', type: 'byte', size: 1 }] });
    expect(place('00F0/0006').reading).toBeNull();
    const layers = loadLayers('tools/test/fixtures/mini');
    delete layers.notes.places['00F0/0004'].reading;
    expect(buildCatalog(layers).places['00F0/0004'].reading).toEqual({
      from: 'open-oscar-server',
      fields: [{ name: 'A', type: 'uint8', size: 1 }, { name: 'B', type: 'uint8', size: 1 }],
    });
  });

  it('sizes Go integer types', () => {
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.implementations['open-oscar-server']['00F0/0004'].fields = [
      { name: 'A', type: 'uint8' }, { name: 'B', type: 'uint16' }, { name: 'C', type: 'uint32' },
      { name: 'D', type: 'uint64' }, { name: 'E', type: '[]byte' },
    ];
    delete layers.notes.places['00F0/0004'].reading;
    const sizes = buildCatalog(layers).places['00F0/0004'].reading!.fields.map((f) => f.size);
    expect(sizes).toEqual([1, 2, 4, 8, null]);
  });

  it('orders children by notes.order, else by id with numbers before variants', () => {
    expect(place('00F0/0002').children).toEqual(['00F0/0002/0002', '00F0/0002/0001']);
    expect(place('00F0/0003').children).toEqual(['00F0/0003/0001', '00F0/0003/0002', '00F0/0003/ch-0001']);
    expect(place('00F0').children).toEqual([
      '00F0/0001', '00F0/0002', '00F0/0003', '00F0/0004', '00F0/0005', '00F0/0006', '00F0/0007', '00F0/0008',
    ]);
    expect(place('oscar').children).toEqual(['00F0', 'frames/flap-signon', 'types/user-info']);
  });

  it('takes reviews from the notes, else not reviewed', () => {
    expect(place('00F0/0001').implementations['open-oscar-server'].review).toEqual({ mark: 'complete' });
    expect(place('00F0/0002').implementations['open-oscar-server'].review).toEqual({ mark: 'not reviewed' });
    expect(place('00F0/0002').implementations['hand-server']).toEqual({ state: 'defined', review: { mark: 'not reviewed' } });
  });

  it('marks absent only for generated implementations', () => {
    expect(place('00F0/0001/0001').implementations['open-oscar-server']).toEqual({ state: 'absent', review: { mark: 'not reviewed' } });
    expect(place('00F0/0003').implementations['open-oscar-server']).toEqual({ state: 'absent', review: { mark: 'not reviewed' } });
    expect(place('00F0/0003').implementations['hand-server']).toBeUndefined();
    expect(place('00F0').implementations['open-oscar-server']).toBeUndefined();
  });

  it('lists differences with each party value as text', () => {
    const byAspect = (id: string) => Object.fromEntries(place(id).differences.map((d) => [d.aspect, d.values]));
    expect(byAspect('00F0/0001')).toEqual({
      direction: { iserverd: 'both', nina: 'server' },
    });
    expect(byAspect('00F0/0006')).toEqual({
      name: { aol: 'AOL NAME', nina: 'NINA NAME' },
      direction: { aol: 'client', nina: 'server' },
    });
    expect(byAspect('00F0/0004')).toEqual({
      'field-size': { nina: '2,?', 'open-oscar-server': '1,1' },
    });
    expect(byAspect('00F0/0007')).toEqual({
      'field-order': { aol: 'name,id', nina: 'id,name' },
    });
    expect(byAspect('00F0/0008')).toEqual({ 'tlv-tags': { iserverd: '0001,0002', nina: '0001' } });
    expect(place('00F0/0003').differences).toEqual([]);
  });

  it('leaves the IServerd byte rows out of field count, order and size', () => {
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.sources.iserverd['00F0/0004'] = {
      ...layers.sources.iserverd['00F0/0003'],
      fields: [{ name: 'word', type: 'word', size: 2 }, { name: 'word', type: 'word', size: 2 }, { name: 'byte', type: 'byte', size: 1 }],
    };
    layers.sources.aol['00F0/0001'] = { ...layers.sources.aol['00F0/0007'], fields: [{ name: 'count', type: 'word', size: 2 }] };
    const differences = (id: string) => buildCatalog(layers).places[id].differences;
    const count = differences('00F0/0001').find((d) => d.aspect === 'field-count');
    expect(count?.values).toEqual({ aol: '1', nina: '2', 'open-oscar-server': '2' });
    for (const id of ['00F0/0001', '00F0/0004', '00F0/0007']) {
      for (const d of differences(id)) {
        if (d.aspect.startsWith('field-')) expect(d.values).not.toHaveProperty('iserverd');
      }
    }
    expect(differences('00F0/0004').map((d) => d.aspect)).toEqual(['field-size']);
  });

  it('takes the TLV tags of an implementation from its TLV child places', () => {
    expect(place('00F0/0001').differences.map((d) => d.aspect)).not.toContain('tlv-tags');
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.implementations['open-oscar-server']['00F0/0008'] = { state: 'defined' };
    layers.implementations['open-oscar-server']['00F0/0008/0001'] = { state: 'named', constant: 'EightTLVOne' };
    layers.implementations['open-oscar-server']['00F0/0008/0003'] = { state: 'named', constant: 'EightTLVThree' };
    layers.notes.places['00F0/0008/ch-0001'] = { kind: 'variant', name: 'Not a TLV' };
    layers.implementations['open-oscar-server']['00F0/0008/ch-0001'] = { state: 'named' };
    const tags = buildCatalog(layers).places['00F0/0008'].differences.find((d) => d.aspect === 'tlv-tags');
    expect(tags?.values).toEqual({ iserverd: '0001,0002', nina: '0001', 'open-oscar-server': '0001,0003' });
  });

  it('ignores a leading food group name when comparing names', () => {
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.sources.nina['00F0/0003'] = { ...layers.sources.nina['00F0/0004'], name: 'EXAMPLE__X' };
    layers.implementations['open-oscar-server']['00F0/0003'] = { state: 'defined', constant: 'X' };
    const aspects = buildCatalog(layers).places['00F0/0003'].differences.map((d) => d.aspect);
    expect(aspects).not.toContain('name');
    layers.implementations['open-oscar-server']['00F0/0003'] = { state: 'defined', constant: 'Y' };
    const names = buildCatalog(layers).places['00F0/0003'].differences.find((d) => d.aspect === 'name');
    expect(names?.values).toEqual({ nina: 'EXAMPLE__X', 'open-oscar-server': 'Y' });
  });

  it('counts SNACs and server states for a food group and for the root', () => {
    expect(place('00F0').counts).toEqual({ snacs: 8, handled: 1, sent: 1, defined: 2 });
    expect(place('oscar').counts).toEqual({ snacs: 8, handled: 1, sent: 1, defined: 2 });
    expect(place('00F0/0001').counts).toBeNull();
  });

  it('takes the example from the server and links a place back to its parent example', () => {
    expect(place('00F0/0001').example?.title).toBe('A thing');
    expect(place('00F0/0002').example).toBeNull();
    expect(place('00F0/0001/0001').exampleOf).toBe('00F0/0001');
    expect(place('00F0/0001/0001/ch-0002').exampleOf).toBeNull();
    expect(place('00F0/0001').exampleOf).toBeNull();
  });

  it('takes uses from the notes only, and keeps the class names of the sources in their records', () => {
    expect(place('00F0/0001').uses).toEqual(['types/user-info']);
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.sources.aol['00F0/0001'] = { ...layers.sources.aol['00F0/0006'], uses: ['EXAMPLE__TAGS', 'USER_INFO_CLASS'] };
    const p = buildCatalog(layers).places['00F0/0001'];
    expect(p.uses).toEqual(['types/user-info']);
    expect(p.records.aol?.uses).toEqual(['EXAMPLE__TAGS', 'USER_INFO_CLASS']);
  });

  it('copies the title from the notes, else null', () => {
    const layers = loadLayers('tools/test/fixtures/mini');
    layers.notes.places['00F0'] = { title: 'Messages between users' };
    const places = buildCatalog(layers).places;
    expect(places['00F0'].title).toBe('Messages between users');
    expect(places['00F0/0001'].title).toBeNull();
  });

  it('puts the meaning of a value on the example segment with that label', () => {
    const layers = loadLayers('tools/test/fixtures/mini');
    const rec = layers.implementations['open-oscar-server']['00F0/0001'];
    rec.example = { ...rec.example!, segments: rec.example!.segments.map((s) => (s.label === 'count' ? { ...s, label: 'ChannelID' } : s)) };
    layers.notes.places['00F0/0001'].example!.means = { ChannelID: 'instant message' };
    const p = buildCatalog(layers).places['00F0/0001'];
    const segs = p.example!.segments;
    expect(segs.find((s) => s.label === 'ChannelID')?.means).toBe('instant message');
    expect(segs.filter((s) => 'means' in s)).toHaveLength(1);
    expect(rec.example!.segments.some((s) => 'means' in s)).toBe(false);
  });

  it('copies summary, selector and cites from the notes', () => {
    const p = place('00F0/0001');
    expect(p.summary).toBe('A synthetic SNAC.');
    expect(p.cites).toEqual([{ source: 'nina', note: 'Names the TLV.' }]);
    expect(place('00F0/0001/0001/ch-0002').selector).toEqual({ field: 'channel', value: '0002' });
    expect(place('00F0/0002').summary).toBeNull();
    expect(Object.keys(p.records)).toEqual(['iserverd', 'nina']);
  });
});
