/** The example games are heard: every sound that belongs to a game is played in one of its recorded games, and none of them drowns in its own noise. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buttonActions, expandInputs, MAX_VOICES, parseProject, type ReplayFile, readHeard } from '@retro32/runtime';
import { compileProject, startScriptedGame } from './script-runner.ts';

const examples = new URL('../../examples/', import.meta.url).pathname;

/** Sounds for moments that the recordings do not have. The tests of the games (`examples/<id>/tests`) ask for all but the two power-ups. */
const NOT_RECORDED: Record<string, string[]> = {
  'crystal-rush': ['defeat', 'hit'],
  'fox-dash': ['defeat', 'hurt', 'power-up'],
  'moon-under-the-hill': ['defeat'],
  'star-catcher': ['defeat'],
  'tin-garden': ['hurt', 'lose'],
  'where-the-wind-sleeps': ['splash'],
  'treasure-trail': ['power-up'],
};

interface Listened {
  /** How often each sound began. */
  began: Map<string, number>;
  mostAtOnce: number;
  seconds: number;
  /** The state at the end. */
  hash: string;
}

async function listenTo(id: string, file: string, text = readFileSync(`${examples}${id}/project.json`, 'utf8')): Promise<Listened> {
  const project = parseProject(text);
  const replay = JSON.parse(readFileSync(`${examples}${id}/replays/${file}`, 'utf8')) as ReplayFile;
  const inputs = expandInputs(replay, buttonActions(project.settings.input));
  const game = await startScriptedGame({ project: text, scripts: await compileProject(`${examples}${id}/project.json`) });
  try {
    const began = new Map<string, number>();
    let mostAtOnce = 0;
    let since = 0;
    const collect = () => {
      const { events, more, lost } = game.sim.host.eventsSince(since, 1000);
      assert.ok(!more && !lost, 'events were missed');
      for (const e of events) if (e.kind === 'sound') began.set(String(e.b), (began.get(String(e.b)) ?? 0) + 1);
      since = game.sim.core.tick;
    };
    for (const [i, input] of inputs.entries()) {
      const { heard } = game.sim.frame([input], undefined);
      if (heard) mostAtOnce = Math.max(mostAtOnce, readHeard(heard).voices.length);
      if (i % 20 === 19) collect();
    }
    collect();
    return { began, mostAtOnce, seconds: inputs.length / game.sim.core.stepHz, hash: game.sim.hash() };
  } finally {
    game.cleanup();
  }
}

for (const id of readdirSync(examples).filter((name) => existsSync(`${examples}${name}/replays`)))
  test(`${id}: its sounds are heard in its recorded games`, async (t) => {
    const project = JSON.parse(readFileSync(`${examples}${id}/project.json`, 'utf8')) as { assets: { id: string; kind: string }[] };
    const heard = new Set<string>();
    for (const file of readdirSync(`${examples}${id}/replays`)) {
      const { began, mostAtOnce, seconds } = await listenTo(id, file);
      t.diagnostic(`${file}: ${seconds.toFixed(0)} s, ${mostAtOnce} at once, ${[...began].map(([sound, n]) => `${sound} ${n}`).join(', ')}`);
      for (const sound of began.keys()) heard.add(sound);
      assert.ok(mostAtOnce < MAX_VOICES / 2, `${file}: ${mostAtOnce} sounds at one time`);
    }
    const silent = project.assets.filter((a) => a.kind === 'sound' && !heard.has(a.id)).map((a) => a.id);
    assert.deepEqual(silent.sort(), (NOT_RECORDED[id] ?? []).sort());
  });

/** The game without music, ambience and things that sound. Its scripts still ask for their sounds. */
function silent(text: string): string {
  const project = JSON.parse(text) as {
    scenes: { sound?: unknown; entities: { components: Record<string, unknown> }[] }[];
    prefabs?: { components: Record<string, unknown> }[];
  };
  for (const scene of project.scenes) delete scene.sound;
  for (const { components } of [...project.scenes.flatMap((s) => s.entities), ...(project.prefabs ?? [])]) delete components.SoundSource;
  return JSON.stringify(project);
}

test('every recorded game ends in the same state whether it is listened to or not, and also without its music', async () => {
  for (const id of readdirSync(examples).filter((name) => existsSync(`${examples}${name}/replays`)))
    for (const file of readdirSync(`${examples}${id}/replays`)) {
      const { hashes, scripted } = JSON.parse(readFileSync(`${examples}${id}/replays/${file}`, 'utf8')) as ReplayFile;
      const recorded = (scripted?.hashes ?? hashes)?.at(-1)?.hash;
      const text = readFileSync(`${examples}${id}/project.json`, 'utf8');
      assert.deepEqual([(await listenTo(id, file)).hash, (await listenTo(id, file, silent(text))).hash], [recorded, recorded], `${id}: ${file}`);
    }
});
