import type { Example } from './types';

const FLAP = 6;
const HEADERS = 16;

function runs(list: number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < list.length; ) {
    let j = i;
    while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
    parts.push(i === j ? String(list[i]) : `${list[i]} to ${list[j]}`);
    i = j + 1;
  }
  return parts.join(', ');
}

function noun(list: number[]): string {
  return list.length === 1 ? 'byte' : 'bytes';
}

// Returns a list of failures. Layer 1 is the FLAP header, layer 2 the SNAC header and one segment for the body, layer 3 the body.
// A frame has no SNAC header: layer 2 is only one segment for the payload, and layer 3 starts at byte 6.
export function checkExample(e: Example, frame = false): string[] {
  const out: string[] = [];
  e.bytes.forEach((b, i) => {
    if (!/^[0-9a-f]{2}$/.test(b)) out.push(`byte ${i} is not two lowercase hex digits`);
  });
  const size = e.bytes.length;
  const head = frame ? FLAP : HEADERS;
  const body = frame ? 'payload' : 'body';
  if (size < head) {
    out.push(`the packet has ${size} bytes and ${frame ? 'the FLAP header needs' : 'the two headers need'} ${head}`);
    return out;
  }

  const spans: Record<number, [number, number]> = { 1: [0, FLAP], 2: [FLAP, head], 3: [head, size] };
  const count: Record<number, number[]> = {};
  for (const layer of [1, 2, 3]) count[layer] = new Array(spans[layer][1] - spans[layer][0]).fill(0);

  let bodies = 0;
  for (const s of e.segments) {
    const end = s.offset + s.length;
    if (s.layer < 1) {
      out.push(`segment "${s.label}" is in layer ${s.layer}; layers start at 1`);
    } else if (end > size) {
      out.push(`layer ${s.layer}: segment "${s.label}" runs past the end of the packet`);
    } else if (s.layer === 2 && s.offset === head && end === size && size > head) {
      bodies++;
    } else if (s.layer <= 3) {
      const [from, to] = spans[s.layer];
      if (from === to) out.push(`layer ${s.layer}: segment "${s.label}" is not the whole ${body}`);
      else if (s.offset < from || end > to) out.push(`layer ${s.layer}: segment "${s.label}" is outside bytes ${from} to ${to - 1}`);
      else for (let i = s.offset; i < end; i++) count[s.layer][i - from]++;
    }
  }

  if (bodies > 1) out.push(`layer 2: ${bodies} segments cover the ${body}`);

  for (const layer of [1, 2, 3]) {
    const from = spans[layer][0];
    const bad = (test: (n: number) => boolean) => count[layer].flatMap((n, i) => (test(n) ? [from + i] : []));
    const gaps = bad((n) => n === 0);
    const overlaps = bad((n) => n > 1);
    if (gaps.length) out.push(`layer ${layer}: no segment covers ${noun(gaps)} ${runs(gaps)}`);
    if (overlaps.length) out.push(`layer ${layer}: ${noun(overlaps)} ${runs(overlaps)} ${overlaps.length === 1 ? 'is' : 'are'} in more than one segment`);
  }
  return out;
}
