/** Sounds from scripts, from components and from scenes, through the real core: what is heard, what the page is told, and what tests and agents can ask. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHeard } from '@retro32/runtime';
import { type EventRecord, type InspectQuery, ScriptFailure } from '@retro32/scripting';
import type { ScriptedGame } from './script-runner.ts';
import { IDLE, idle, type MiniEntity, type MiniOptions, scripted, startMini } from './script-test-kit.ts';

const games: ScriptedGame[] = [];
test.afterEach(() => {
  for (const g of games.splice(0)) g.cleanup();
});

const tone = (hold: number) => ({ layers: [{ wave: 'sine', attack: 0, hold, fall: 0 }] });
const ASSETS = [
  { id: 'hit', kind: 'sound', source: 'builtin:tone', tone: tone(0.5) },
  { id: 'fire', kind: 'sound', source: 'builtin:tone', tone: tone(1), loop: true },
  { id: 'song', kind: 'sound', source: 'assets/song.ogg', seconds: 60, group: 'music' },
  { id: 'wind', kind: 'sound', source: 'builtin:tone', tone: tone(2), group: 'ambience' },
];

/** A game with one script, whose `onStart` and `onUpdate` are given. */
async function start(body: string, more: MiniOptions = {}, extra: MiniEntity[] = []): Promise<ScriptedGame> {
  const act = `
    import { audio, Behavior, log, type PlayingSound, time, world } from 'retro32';
    export default class Act extends Behavior {
      private held?: PlayingSound;
      ${body}
    }
  `;
  const game = await startMini(
    { act },
    { assets: ASSETS, entities: [{ id: 1, name: 'Camera', components: { Transform2D: {}, Camera2D: {} } }, scripted(2, 'Hero', 'act'), ...extra], ...more },
  );
  games.push(game);
  return game;
}

interface Sounds {
  playing: { sound: string; entity?: number; time: number; loudness: number; side: number; pitch: number; ending: boolean }[];
  music: string | null;
  ambience: string | null;
  groups: Record<string, number>;
  echo: { seconds: number; amount: number };
}
const ask = <T>(game: ScriptedGame, q: InspectQuery): T => JSON.parse(game.sim.inspect({ entities: false, ...q })) as T;
const sounds = (game: ScriptedGame): Sounds => ask<{ sounds: Sounds }>(game, { sounds: true }).sounds;
const events = (game: ScriptedGame): EventRecord[] =>
  ask<{ events: EventRecord[] }>(game, { events: { since: 0, limit: 200 } }).events.filter((e) => e.kind === 'sound');
const logs = (game: ScriptedGame, steps: number): string[] =>
  Array.from({ length: steps }, () => game.sim.frame([IDLE], undefined).logs.map((l) => l.text)).flat();

test('a script starts a sound, changes it and ends it', async () => {
  const game = await start(`
    onStart() { this.held = audio.play('fire', { volume: 0.5 }); }
    onUpdate() {
      const s = this.held!;
      if (time.tick === 2) { s.volume = 0.25; s.pitch = 2; }
      if (time.tick === 4) { log.info([s.playing, s.volume, s.pitch, s.time > 0, audio.playing('fire'), audio.playing('hit')].join()); s.stop(); }
      if (time.tick === 5) log.info([s.playing, s.volume].join());
    }
  `);
  idle(game, 2);
  assert.equal(sounds(game).playing[0]?.loudness, 0.5);
  idle(game, 2);
  const [fire] = sounds(game).playing;
  assert.deepEqual([fire?.sound, fire?.loudness, fire?.pitch], ['fire', 0.25, 2]);
  assert.deepEqual(logs(game, 2), ['true,0.25,2,true,true,false', 'false,0']);
  idle(game, 10);
  assert.deepEqual(sounds(game).playing, []);
});

test('a sound comes from an entity, which it follows, or from a point', async () => {
  const game = await start(`
    onStart() {
      audio.play('fire', { at: this.entity });
      audio.play('hit', { at: { x: -1000, y: 0 }, near: 10, far: 1200 });
    }
    onUpdate() { if (time.tick === 1) this.entity.teleport(150, 0); }
  `);
  idle(game, 1);
  const [fire, hit] = sounds(game).playing;
  assert.ok(fire?.entity === 2 && fire.side === 0 && fire.loudness > 0.9);
  assert.ok(hit?.entity === undefined && hit !== undefined && hit.side < -0.5 && hit.loudness > 0 && hit.loudness < 0.2);
  idle(game, 3);
  assert.ok((sounds(game).playing[0]?.side ?? 0) > 0.3, 'it went to the right with its entity');
});

test('music, ambience, groups and the echo', async () => {
  const game = await start(`
    onStart() {
      audio.music('song', { fade: 0 });
      audio.ambience('wind', { fade: 0, volume: 0.5 });
      audio.echo(2, 0.3);
      log.info(JSON.stringify([audio.volume('music'), audio.volume('music', 0.4), audio.echo()]));
    }
    onUpdate() {
      if (time.tick === 3) { audio.music('song'); audio.ambience(undefined, { fade: 0.1 }); }
    }
  `);
  assert.match(game.sim.takeLogs().logs[0]?.text ?? '', /^\[1,0\.4\d*,\{"seconds":2,"amount":0\.3\d*\}\]$/);
  idle(game, 1);
  let s = sounds(game);
  assert.deepEqual([s.music, s.ambience], ['song', 'wind']);
  assert.ok(Math.abs((s.groups.music ?? 0) - 0.4) < 1e-6 && s.groups.effects === 1);
  assert.equal(s.echo.seconds, 2);
  idle(game, 20);
  s = sounds(game);
  assert.deepEqual([s.music, s.ambience, s.playing.length], ['song', null, 1], 'the music goes on, the wind has died down');
});

test('the page is told what is heard when it changes, and only then', async () => {
  const game = await start(`onUpdate() { if (time.tick === 3) audio.play('hit', { volume: 0.5 }); }`);
  const told = Array.from({ length: 50 }, () => game.sim.frame([IDLE], undefined).heard);
  const at = told.flatMap((h, i) => (h ? [i] : []));
  assert.equal(at.length, 2, `the sound begins and ends: ${at}`);
  const [voice] = readHeard(told[at[0] as number] as number[]).voices;
  assert.deepEqual([voice?.sound, voice?.loudness, voice?.loops, voice?.inRoom], [1, 0.5, false, true]);
  assert.deepEqual(readHeard(told[at[1] as number] as number[]).voices, []);
});

test('a game without sounds tells the page nothing', async () => {
  const game = await start('onUpdate() {}', { assets: [] });
  for (let i = 0; i < 5; i++) assert.equal(game.sim.frame([IDLE], undefined).heard, undefined);
  assert.deepEqual(sounds(game).playing, []);
});

test('every beginning is an event with its step, its sound and its entity, also at the start and in a new scene', async () => {
  const scene = (id: string, music?: string): NonNullable<MiniOptions['scenes']>[number] => ({
    id,
    name: id,
    entities: [scripted(2, 'Hero', 'act')],
    ...(music ? { sound: { music } } : {}),
  });
  const game = await start(
    `onStart() { audio.play('hit', { at: this.entity }); }
     onUpdate() { if (time.tick === 4 && world.scene === 'one') world.loadScene('two'); }`,
    { scenes: [scene('one'), scene('two', 'song')] },
  );
  idle(game, 8);
  assert.deepEqual(
    events(game).map((e) => [e.tick, e.b, (e.a > 0) as unknown]),
    [
      [0, 'hit', true],
      [4, 'song', false],
      [5, 'hit', true],
    ],
  );
});

test('an entity with a SoundSource is heard, and a script can start and end it', async () => {
  const game = await start(
    `onUpdate() {
       const lamp = world.find('Lamp')!.sound!;
       if (time.tick === 0) log.info(String(this.entity.sound === undefined) + lamp.playing + lamp.volume);
       if (time.tick === 1) { lamp.volume = 0.3; }
       if (time.tick === 3) lamp.playing = false;
       if (time.tick === 30) lamp.playing = true;
     }`,
    {},
    [{ id: 3, name: 'Lamp', components: { Transform2D: {}, SoundSource: { sound: 'fire' } } }],
  );
  assert.deepEqual(logs(game, 1), ['truetrue1']);
  idle(game, 2);
  assert.ok(Math.abs((sounds(game).playing[0]?.loudness ?? 0) - 0.3) < 0.01);
  idle(game, 20);
  assert.deepEqual(sounds(game).playing, []);
  idle(game, 10);
  assert.equal(sounds(game).playing[0]?.entity, 3);
  const { entities } = JSON.parse(game.sim.inspect({ has: 'SoundSource' })) as {
    entities: { components: { SoundSource: { sound: string; playing: boolean } } }[];
  };
  assert.equal(entities.length, 1);
  assert.deepEqual([entities[0]?.components.SoundSource.sound, entities[0]?.components.SoundSource.playing], ['fire', true]);
});

test('what cannot be is refused with a sentence that names it', async () => {
  const wrong: [string, RegExp][] = [
    [`audio.play('nothing')`, /audio\.play\("nothing"\): no such sound/],
    [`audio.play('act')`, /audio\.play\("act"\): no such sound/],
    [`audio.music('nothing')`, /audio\.music\("nothing"\): no such sound/],
    [`audio.stop('nothing')`, /audio\.stop\("nothing"\): no such sound/],
    [`audio.play('hit', { volume: 9 })`, /volume must be from 0 to 2 \(got 9\)/],
    [`audio.play('hit', { volume: 0 / 0 })`, /volume must be a number \(got NaN\)/],
    [`audio.play('hit', { at: { x: 0, y: 0 }, near: 5, far: 2 })`, /far must be greater than near/],
    [`audio.volume('drums' as never)`, /the groups are effects, music, ambience, voice and interface/],
    [`audio.echo(99)`, /seconds must be from 0\.1 to 8/],
    [`audio.play(5 as never)`, /needs the id of a sound/],
    [`audio.play('hit', { at: 5 as never })`, /at is an entity or a point/],
  ];
  for (const [call, why] of wrong) {
    const game = await start(`onUpdate() { ${call}; }`);
    assert.throws(
      () => idle(game),
      (e) => e instanceof ScriptFailure && e.diagnostic.kind === 'api' && why.test(e.message),
      `${call} should say ${why}`,
    );
  }
});
