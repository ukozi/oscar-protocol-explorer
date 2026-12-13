import { describe, expect, it } from 'vitest';
import { parseId } from '../src/ids';

describe('parseId', () => {
  it('reads canonical ids', () => {
    expect(parseId('0004/0006/0002/0101')).toMatchObject({ kind: 'tlv', parent: '0004/0006/0002', file: '0004' });
    expect(parseId('0004/0006/0005/ch-0002')).toMatchObject({ kind: 'variant', parent: '0004/0006/0005', file: '0004' });
    expect(parseId('0015/0002/meta-07D0-04B2')).toMatchObject({ kind: 'variant', parent: '0015/0002', file: '0015' });
    expect(parseId('types/user-info')).toMatchObject({ kind: 'type', parent: 'oscar', file: 'types' });
    expect(parseId('types/user-info/0001')).toMatchObject({ kind: 'tlv', parent: 'types/user-info', file: 'types' });
    expect(parseId('frames/flap-signon')).toMatchObject({ kind: 'frame', parent: 'oscar', file: 'frames' });
    expect(parseId('oscar')).toMatchObject({ kind: 'protocol', parent: null, file: 'protocol' });
    expect(parseId('0004')).toMatchObject({ kind: 'foodgroup', parent: 'oscar', file: '0004' });
    expect(parseId('0004/0006')).toMatchObject({ kind: 'snac', parent: '0004', file: '0004' });
  });

  it('rejects ids that are not canonical', () => {
    for (const bad of ['4/6', '0004/000a', '0004//0006', 'types', '0004/0006/ch2', 'frames/Flap', '', '0004/', 'oscar/0004']) {
      expect(() => parseId(bad)).toThrow(bad);
    }
  });
});
