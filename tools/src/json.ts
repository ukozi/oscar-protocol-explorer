import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// Keys in keyOrder come first, in that order. The rest follow, sorted.
function order(value: unknown, keyOrder: string[]): unknown {
  if (Array.isArray(value)) return value.map((v) => order(v, keyOrder));
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value as Record<string, unknown>);
  const rank = (k: string) => { const i = keyOrder.indexOf(k); return i < 0 ? Infinity : i; };
  entries.sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(entries.map(([k, v]) => [k, order(v, keyOrder)]));
}

export function writeJson(path: string, value: unknown, keyOrder: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(order(value, keyOrder), null, 2) + '\n');
}
