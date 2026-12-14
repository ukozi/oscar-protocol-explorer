import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLayers } from '../src/load';
import { buildCatalog } from '../src/merge';

const layers = loadLayers('catalog');
const catalog = buildCatalog(layers);
const notes = layers.notes.places;
const SERVER = 'open-oscar-server';

// The review mark of each SNAC of the sign-on path and of ICBM.
const MARKS: Record<string, string> = {
  'frames/flap-signon': 'complete', 'frames/flap-signoff': 'complete',
  '0017/0002': 'complete', '0017/0003': 'complete', '0017/0006': 'complete', '0017/0007': 'complete',
  '0001/0002': 'complete', '0001/0003': 'complete', '0001/0006': 'complete', '0001/0007': 'complete',
  '0001/0008': 'complete', '0001/000E': 'complete', '0001/000F': 'complete', '0001/0017': 'complete',
  '0001/0018': 'partial',
  '0002/0002': 'complete', '0002/0003': 'complete', '0002/0004': 'partial',
  '0003/0002': 'complete', '0003/0003': 'complete',
  '0004/0001': 'complete', '0004/0002': 'stub', '0004/0003': 'not reviewed', '0004/0004': 'complete',
  '0004/0005': 'complete', '0004/0006': 'complete', '0004/0007': 'complete', '0004/0008': 'complete',
  '0004/0009': 'complete', '0004/000A': 'not reviewed', '0004/000B': 'complete', '0004/000C': 'complete',
  '0004/000D': 'not reviewed', '0004/000E': 'not reviewed', '0004/000F': 'not reviewed',
  '0004/0010': 'complete', '0004/0011': 'not reviewed', '0004/0012': 'not reviewed',
  '0004/0013': 'not reviewed', '0004/0014': 'complete', '0004/0017': 'complete',
  '0009/0002': 'complete', '0009/0003': 'complete',
  '0013/0002': 'complete', '0013/0003': 'complete', '0013/0004': 'complete', '0013/0006': 'complete',
  '0013/0007': 'complete',
};

// The source that each cited summary names.
const CITES: Record<string, string> = {
  '0011': 'nina', '0012': 'nina', '0016': 'nina', '0022': 'nina', '0024': 'nina', '0025': 'nina',
  '0040': 'nina', '0085': 'iserverd',
  '0004/000D': 'nina', '0004/000E': 'nina', '0004/000F': 'nina', '0004/0011': 'nina', '0004/0012': 'nina',
  '0004/0013': 'nina',
};

describe('notes for the first release', () => {
  it('give a summary to the root and to every food group', () => {
    const groups = Object.values(catalog.places).filter((p) => p.kind === 'foodgroup').map((p) => p.id);
    expect(groups.length).toBeGreaterThan(0);
    expect(['oscar', ...groups].filter((id) => !notes[id]?.summary)).toEqual([]);
  });

  it('give a summary to every SNAC of the sign-on path and of ICBM', () => {
    expect(Object.keys(MARKS).filter((id) => !notes[id]?.summary)).toEqual([]);
  });

  it('cover every SNAC under ICBM', () => {
    const snacs = catalog.places['0004'].children.filter((id) => catalog.places[id].kind === 'snac');
    expect(snacs.filter((id) => !(id in MARKS))).toEqual([]);
  });

  it('give each SNAC its review mark, with a reason unless it is not reviewed', () => {
    for (const [id, mark] of Object.entries(MARKS)) {
      const review = notes[id]?.reviews?.[SERVER];
      expect(review?.mark, id).toBe(mark);
      expect(Boolean(review?.reason), id).toBe(mark !== 'not reviewed');
    }
  });

  it('cite the source of each summary that restates one document', () => {
    for (const [id, source] of Object.entries(CITES)) {
      expect(notes[id]?.cites?.map((c) => c.source), id).toEqual([source]);
    }
  });

  it('give each generated example the title of its notes', () => {
    const titled = Object.entries(notes).filter(([, n]) => n.example);
    expect(titled.length).toBeGreaterThan(0);
    for (const [id, n] of titled) {
      expect(n.example!.title, id).not.toBe('');
      expect(layers.implementations[SERVER][id]?.example?.title, id).toBe(n.example!.title);
    }
  });

  it('give a title to every food group and frame, with no code name in it', () => {
    const places = Object.values(catalog.places);
    const untitled = places.filter((p) => (p.kind === 'foodgroup' || p.kind === 'frame') && !p.title).map((p) => p.id);
    expect(untitled).toEqual([]);
    const named = places.filter((p) => p.title && (p.title === p.name || p.title.includes(`(${p.name})`)));
    expect(named.map((p) => p.id)).toEqual([]);
  });

  it('name food group 0085 like the other unnamed food groups', () => {
    expect(catalog.places['0085'].name).toMatch(/^UNNAMED_FG_/);
    expect(catalog.places['0024'].name).toMatch(/^UNNAMED_FG_/);
  });

  it('give each TLV with a title a summary too', () => {
    const tlvs = Object.values(catalog.places).filter((p) => p.kind === 'tlv' && p.title);
    expect(tlvs.length).toBeGreaterThan(0);
    expect(tlvs.filter((p) => !p.summary).map((p) => p.id)).toEqual([]);
  });

  it('read 0004/000A from AOL, as the server struct for it is empty', () => {
    expect(notes['0004/000A']?.reading?.from).toBe('aol');
    expect(catalog.places['0004/000A'].reading?.from).toBe('aol');
  });

  it('come with a README and a contributor guide', () => {
    expect(existsSync('README.md')).toBe(true);
    expect(existsSync('CONTRIBUTING.md')).toBe(true);
  });
});
