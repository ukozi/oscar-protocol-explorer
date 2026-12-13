import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GENERATED = 'implementations/open-oscar-server';

// Runs the Go generator on a catalog folder.
function runGenerator(dir: string): void {
  const run = spawnSync('go', ['run', '.', 'generate', dir], {
    cwd: fileURLToPath(new URL('../oosgen', import.meta.url)),
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (run.status !== 0) throw new Error('the generator failed');
}

function files(dir: string): Map<string, string> {
  const root = join(dir, GENERATED);
  const out = new Map<string, string>();
  if (!existsSync(root)) return out;
  for (const name of readdirSync(root)) out.set(name, readFileSync(join(root, name), 'utf8'));
  return out;
}

// Returns the generated files that differ from a fresh run. The catalog itself is not changed.
export function staleFiles(dir: string, generate: (dir: string) => void = runGenerator): string[] {
  const temp = mkdtempSync(join(tmpdir(), 'catalog-'));
  try {
    cpSync(dir, temp, { recursive: true });
    rmSync(join(temp, GENERATED), { recursive: true, force: true });
    generate(temp);
    const have = files(dir);
    const fresh = files(temp);
    const names = [...new Set([...have.keys(), ...fresh.keys()])].sort();
    return names.filter((n) => have.get(n) !== fresh.get(n)).map((n) => `${GENERATED}/${n}`);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stale = staleFiles(process.argv[2] ?? 'catalog');
  for (const f of stale) console.log(`${f} differs from the generator's output.`);
  if (stale.length) console.log('Run "npm run generate" and commit the result.');
  process.exit(stale.length ? 1 : 0);
}
