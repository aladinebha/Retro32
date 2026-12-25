/**
 * The two sample games as scripts: they compile, they play exactly like the
 * Rust rules they replace (same world, same status, after every step of every
 * recorded playthrough), their own recorded hashes hold, and the comparison
 * would notice a script that played differently.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buttonActions, expandInputs, GameCore, parseProject, type ReplayFile } from '@retro32/runtime';
import { checkEquivalence, runRules, runScripts } from './replay-wasm.ts';
import { compileOrThrow, REFERENCE_WASM, readWasm, startScriptedGame } from './script-runner.ts';

const root = new URL('../../', import.meta.url).pathname;
/** Every saved replay with its number of steps: none of them may be left out. */
const REPLAYS = new Map(
  readdirSync(`${root}tests/replays`).map((file) => {
    const { inputs } = JSON.parse(readFileSync(`${root}tests/replays/${file}`, 'utf8')) as ReplayFile;
    return [file.replace('.json', ''), inputs.reduce((n, i) => n + i.steps, 0)];
  }),
);
const allOf = (rows: readonly { name: string; steps: number }[]): void => {
  assert.deepEqual(new Map(rows.map((r) => [r.name, r.steps])), REPLAYS);
  assert.ok(REPLAYS.size >= 6);
};

test('both games’ scripts compile with no diagnostics', async () => {
  const { compileProject } = await import('./script-runner.ts');
  assert.deepEqual((await compileProject(`${root}examples/coin-run/project.json`)).map((s) => s.id).sort(), ['player-script', 'sparkle-script']);
  assert.deepEqual(
    (await compileProject(`${root}examples/gem-garden/project.json`)).map((s) => s.id),
    ['player-script'],
  );
});

test('the Rust rules still reproduce the hashes the native build recorded', async () => {
  const rows = await runRules();
  allOf(rows);
  for (const r of rows) assert.deepEqual(r.failures, [], r.name);
});

test('scripts reproduce their own recorded hashes and every status check', async () => {
  const rows = await runScripts();
  allOf(rows);
  for (const r of rows) assert.deepEqual(r.failures, [], r.name);
});

test('scripts and Rust rules leave the same world after every step', async () => {
  const rows = await checkEquivalence();
  // The one game of scripts that has no rules in Rust.
  allOf([...rows, { name: 'from-the-yard', steps: 120 }]);
  for (const r of rows) assert.deepEqual(r.failures, [], r.name);
});

/** First step at which a (possibly changed) script's world differs from the Rust rules', or -1. */
async function firstDifference(replayName: string, edit: (id: string, text: string) => string): Promise<number> {
  const replay = JSON.parse(readFileSync(`${root}tests/replays/${replayName}.json`, 'utf8')) as ReplayFile;
  const text = readFileSync(root + replay.project, 'utf8');
  const project = parseProject(text);
  const dir = root + replay.project.replace(/[^/]*$/, '');
  const sources = (JSON.parse(text) as { assets: { id: string; kind: string; source: string }[] }).assets
    .filter((a) => a.kind === 'script')
    .map((a) => ({ id: a.id, file: a.source, text: edit(a.id, readFileSync(dir + a.source, 'utf8')) }));
  const rules = await GameCore.fromBytes(readWasm(REFERENCE_WASM));
  rules.load(text);
  const game = await startScriptedGame({ project: text, scripts: await compileOrThrow(sources) });
  try {
    const inputs = expandInputs(replay, buttonActions(project.settings.input));
    for (let i = 0; i < inputs.length; i++) {
      rules.step(inputs[i] as (typeof inputs)[number]);
      game.sim.frame([inputs[i] as (typeof inputs)[number]], undefined);
      if (rules.worldHash() !== game.sim.worldHash()) return i + 1;
    }
    return -1;
  } finally {
    game.cleanup();
  }
}

test('the comparison notices scripts that play differently', async () => {
  assert.equal(await firstDifference('coin-run-clear', (_, t) => t), -1, 'unchanged scripts match');
  const mutations: [string, string, (id: string, t: string) => string][] = [
    ['coin-run-clear', 'a different run threshold', (_, t) => t.replace('RUN_THRESHOLD = 5', 'RUN_THRESHOLD = 150')],
    ['coin-run-clear', 'sparkles appear one pixel off', (_, t) => t.replace('x: at.worldX,', 'x: at.worldX + 1,')],
    ['coin-run-clear', 'sparkles never go away', (id, t) => (id === 'sparkle-script' ? t.replace('this.entity.destroy();', '') : t)],
    ['gem-garden-clear', 'the shadow sits higher', (_, t) => t.replace('f32(0.02)', 'f32(0.05)')],
    ['gem-garden-fall', 'no clean slate for the controller', (_, t) => t.replace('c.velocityY = 0;', '')],
  ];
  for (const [replay, what, edit] of mutations) {
    const step = await firstDifference(replay, edit);
    assert.ok(step > 0, `${what} (${replay}) should change the world, but it did not`);
  }
});
