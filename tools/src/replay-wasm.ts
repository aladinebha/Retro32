/**
 * Runs every replay in tests/replays through the built WebAssembly core
 * (dist/wasm/retro32_ffi.wasm) in Node and checks the status checks and state
 * hashes recorded by the native Rust test. A match means the WebAssembly build
 * simulates bit-identically to the native build. The browser golden run repeats
 * this inside Chrome.
 *
 *   pnpm replay:wasm
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buttonActions, GameCore, parseProject, type ReplayFile, runReplay } from '@retro32/runtime';

const root = fileURLToPath(new URL('../../', import.meta.url));

export interface ReplayRow {
  name: string;
  steps: number;
  hashes: number;
  finalHash: string;
  failures: string[];
}

export async function runAll(): Promise<ReplayRow[]> {
  const core = await GameCore.fromBytes(readFileSync(`${root}dist/wasm/retro32_ffi.wasm`));
  const dir = `${root}tests/replays/`;
  const rows: ReplayRow[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const replay = JSON.parse(readFileSync(dir + file, 'utf8')) as ReplayFile;
    const text = readFileSync(root + replay.project, 'utf8');
    core.load(text);
    const r = await runReplay(core, replay, buttonActions(parseProject(text).settings.input));
    rows.push({ name: file.replace(/\.json$/, ''), steps: r.steps, hashes: r.hashes.length, finalHash: r.hashes.at(-1)?.hash ?? '', failures: r.failures });
  }
  return rows;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = await runAll();
  console.log('| replay | steps | hashes compared | final hash | result |');
  console.log('|---|---|---|---|---|');
  for (const r of rows)
    console.log(`| ${r.name} | ${r.steps} | ${r.hashes} | ${r.finalHash} | ${r.failures.length === 0 ? 'pass' : `FAIL: ${r.failures.join('; ')}`} |`);
  if (rows.length === 0 || rows.some((r) => r.failures.length > 0)) {
    console.error('replay check failed');
    process.exit(1);
  }
}
