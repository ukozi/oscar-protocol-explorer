import type { PlaceKind } from './types';

export interface ParsedId { kind: PlaceKind; segments: string[]; parent: string | null; file: string }

const HEX = /^[0-9A-F]{4}$/;
const SLUG = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// A variant starts with a lowercase selector name, then one or more four-digit hex values.
const VARIANT = /^[a-z][a-z0-9]*(-[0-9A-F]{4})+$/;

function bad(id: string): never {
  throw new Error(`not a canonical place id: "${id}"`);
}

export function parseId(id: string): ParsedId {
  if (id === 'oscar') return { kind: 'protocol', segments: ['oscar'], parent: null, file: 'protocol' };
  const segments = id.split('/');
  const [head, ...rest] = segments;
  const parent = segments.length > 2 || (segments.length === 2 && head !== 'frames' && head !== 'types')
    ? segments.slice(0, -1).join('/')
    : 'oscar';
  const last = segments[segments.length - 1];
  const tail = (): PlaceKind => (HEX.test(last) ? 'tlv' : VARIANT.test(last) ? 'variant' : bad(id));

  if (head === 'frames') {
    if (segments.length !== 2 || !SLUG.test(last)) bad(id);
    return { kind: 'frame', segments, parent, file: 'frames' };
  }
  if (head === 'types') {
    if (segments.length < 2 || !SLUG.test(segments[1])) bad(id);
    if (segments.length === 2) return { kind: 'type', segments, parent, file: 'types' };
    if (!rest.slice(1, -1).every((s) => HEX.test(s))) bad(id);
    return { kind: tail(), segments, parent, file: 'types' };
  }
  if (!HEX.test(head)) bad(id);
  if (segments.length === 1) return { kind: 'foodgroup', segments, parent, file: head };
  // All segments before the last are numbers. Only the last can be a variant.
  if (!segments.slice(0, -1).every((s) => HEX.test(s))) bad(id);
  if (segments.length === 2) return { kind: HEX.test(last) ? 'snac' : bad(id), segments, parent, file: head };
  return { kind: tail(), segments, parent, file: head };
}
