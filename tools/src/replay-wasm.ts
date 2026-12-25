/**
 * Runs every replay in tests/replays through the built WebAssembly core in
 * Node, in three ways, and checks each against what the replay file records:
 *
 *  - "Rust rules": the reference build of the core (`retro32_ffi_reference.wasm`,
 *    which has the Phase 2 sample rules compiled in) against the state hashes
 *    the native Rust test recorded. A match means the WebAssembly build
 *    simulates bit-identically to the native build.
 *  - "scripts": the shipped core (no rules) with the game's TypeScript scripts
 *    against the hashes recorded for scripted runs (`scripted.hashes`).
 *  - "scripts vs Rust rules": both side by side, comparing the hash of the
 *    world (entities and components) and the game status after every single
 *    step. A match means the scripts play the game exactly as the Rust rules.
 *
 * The browser golden run repeats the first two inside Chrome, the scripts in
 * the Worker.
 *
 *   pnpm replay:wasm                    check
 *   pnpm replay:wasm --record-scripted  rewrite `scripted.hashes` in the replay files
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buttonActions, expandInputs, GameCore, parseProject, type ReplayFile, replayStart, runReplay, statusMismatches } from '@retro32/runtime';
import { GAMES } from './runtime-build.ts';
import { compileProject, REFERENCE_WASM, readWasm, replayTarget, SHIPPED_WASM, startScriptedGame } from './script-runner.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));

export interface ReplayRow {
  name: string;
  mode: 'Rust rules' | 'scripts';
  steps: number;
  hashes: number;
  finalHash: string;
  failures: string[];
}

export interface EquivalenceRow {
  name: string;
  steps: number;
  failures: string[];
}

interface Loaded {
  name: string;
  file: string;
  replay: ReplayFile;
  text: string;
}

function loadReplays(): Loaded[] {
  const dir = `${root}tests/replays/`;
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((file) => {
      const replay = JSON.parse(readFileSync(dir + file, 'utf8')) as ReplayFile;
      return { name: file.replace(/\.json$/, ''), file: dir + file, replay, text: readFileSync(root + replay.project, 'utf8') };
    });
}

/** Loads the game of a replay into the core with the Rust rules, and begins it as the replay does. */
function begin(core: GameCore, text: string, replay: ReplayFile): void {
  core.load(text);
  const { record } = replayStart(replay);
  if (record === undefined) return;
  const { problem } = core.readRecord(record);
  if (problem) throw new Error(`${replay.project}: ${problem.message}`);
  core.begin(true);
}

export async function runRules(): Promise<ReplayRow[]> {
  const core = await GameCore.fromBytes(readWasm(REFERENCE_WASM));
  const rows: ReplayRow[] = [];
  for (const { name, replay, text } of loadReplays()) {
    begin(core, text, replay);
    const r = await runReplay(core, replay, parseProject(text));
    rows.push({ name, mode: 'Rust rules', steps: r.steps, hashes: r.hashes.length, finalHash: r.hashes.at(-1)?.hash ?? '', failures: r.failures });
  }
  return rows;
}

export async function runScripts(): Promise<ReplayRow[]> {
  const rows: ReplayRow[] = [];
  for (const { name, replay, text } of loadReplays()) {
    const game = await startScriptedGame({ project: text, scripts: await compileProject(root + replay.project), ...replayStart(replay) });
    try {
      const expected = replay.scripted?.hashes;
      const r = await runReplay(replayTarget(game), replay, parseProject(text), undefined, expected ?? []);
      const failures = expected ? r.failures : [...r.failures, 'the replay file records no scripted hashes; run `pnpm replay:wasm --record-scripted`'];
      rows.push({ name, mode: 'scripts', steps: r.steps, hashes: r.hashes.length, finalHash: r.hashes.at(-1)?.hash ?? '', failures });
    } finally {
      game.cleanup();
    }
  }
  return rows;
}

/** Both implementations, one step at a time. */
export async function checkEquivalence(): Promise<EquivalenceRow[]> {
  const rows: EquivalenceRow[] = [];
  for (const { name, replay, text } of loadReplays()) {
    const project = parseProject(text);
    // A test game of scripts that nobody wrote again in Rust has nothing to be compared with.
    if (project.assets?.some((a) => a.kind === 'script') && !(GAMES as readonly string[]).includes(project.id)) continue;
    const inputs = expandInputs(replay, buttonActions(project.settings.input));
    const rules = await GameCore.fromBytes(readWasm(REFERENCE_WASM));
    begin(rules, text, replay);
    const scripts = await compileProject(root + replay.project);
    const game = await startScriptedGame({ project: text, scripts, wasm: readWasm(SHIPPED_WASM), ...replayStart(replay) });
    const failures: string[] = [];
    try {
      for (let i = 0; i < inputs.length && failures.length < 3; i++) {
        const input = inputs[i] as (typeof inputs)[number];
        rules.step(input);
        game.sim.frame([input], undefined);
        if (rules.worldHash() !== game.sim.worldHash())
          failures.push(`step ${i + 1}: world hash ${rules.worldHash()} (Rust rules) differs from ${game.sim.worldHash()} (scripts)`);
        for (const m of statusMismatches(rules.status(), JSON.parse(game.sim.status()) as Record<string, unknown>)) failures.push(`step ${i + 1}: status ${m}`);
      }
    } finally {
      game.cleanup();
    }
    rows.push({ name, steps: inputs.length, failures });
  }
  return rows;
}

/** JSON text laid out like the replay files already are: a value stays on one line when it fits, otherwise its members each get a line. */
export function layoutJson(v: unknown, indent = '', width = 150): string {
  const inline = (x: unknown): string => {
    if (Array.isArray(x)) return x.length === 0 ? '[]' : `[${x.map(inline).join(', ')}]`;
    if (x !== null && typeof x === 'object') {
      const entries = Object.entries(x);
      return entries.length === 0 ? '{}' : `{ ${entries.map(([k, val]) => `${JSON.stringify(k)}: ${inline(val)}`).join(', ')} }`;
    }
    return JSON.stringify(x);
  };
  const flat = inline(v);
  if (indent !== '' && indent.length + flat.length <= width) return flat;
  const inner = `${indent}  `;
  if (Array.isArray(v)) return `[\n${v.map((x) => inner + layoutJson(x, inner, width)).join(',\n')}\n${indent}]`;
  if (v !== null && typeof v === 'object') {
    return `{\n${Object.entries(v)
      .map(([k, val]) => `${inner}${JSON.stringify(k)}: ${layoutJson(val, inner, width)}`)
      .join(',\n')}\n${indent}}`;
  }
  return flat;
}

/** Writes the hashes of a scripted run into each replay file. */
export async function recordScripted(): Promise<string[]> {
  const written: string[] = [];
  for (const { name, file, replay, text } of loadReplays()) {
    const game = await startScriptedGame({ project: text, scripts: await compileProject(root + replay.project), ...replayStart(replay) });
    try {
      const r = await runReplay(replayTarget(game), replay, parseProject(text), undefined, []);
      // Status checks must hold; only the hash list is being (re)recorded.
      const statusFailures = r.failures.filter((f) => !/^expected 0 hashes/.test(f) && !/^hash at step/.test(f));
      if (statusFailures.length > 0) throw new Error(`${name}: ${statusFailures.join('; ')}`);
      writeFileSync(file, `${layoutJson({ ...replay, scripted: { hashes: r.hashes } })}\n`);
      written.push(name);
    } finally {
      game.cleanup();
    }
  }
  return written;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--record-scripted')) {
    const written = await recordScripted();
    console.log(`recorded scripted hashes in: ${written.join(', ')}; run \`pnpm format\` to normalise the files`);
    process.exit(0);
  }
  const rows = [...(await runRules()), ...(await runScripts())];
  const equivalence = await checkEquivalence();
  console.log('| replay | run by | steps | hashes compared | final hash | result |');
  console.log('|---|---|---|---|---|---|');
  for (const r of rows)
    console.log(
      `| ${r.name} | ${r.mode} | ${r.steps} | ${r.hashes} | ${r.finalHash} | ${r.failures.length === 0 ? 'pass' : `FAIL: ${r.failures.join('; ')}`} |`,
    );
  for (const r of equivalence)
    console.log(
      `| ${r.name} | scripts vs Rust rules | ${r.steps} | ${r.steps} world hashes | n/a | ${r.failures.length === 0 ? 'pass' : `FAIL: ${r.failures.join('; ')}`} |`,
    );
  if (rows.length === 0 || rows.some((r) => r.failures.length > 0) || equivalence.some((r) => r.failures.length > 0)) {
    console.error('replay check failed');
    process.exit(1);
  }
}
