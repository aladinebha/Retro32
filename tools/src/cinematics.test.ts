/** Cinematics through the commands, and as scripts and a page see them. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { JsonObject } from '@retro32/commands';
import type { Cinematic } from '@retro32/protocol/cinematic';
import { GameCore } from '@retro32/runtime';
import { reader, rig } from './command-rig.ts';
import { readWasm, SHIPPED_WASM } from './script-runner.ts';
import { IDLE, scripted, startMini } from './script-test-kit.ts';

const film = async (t: { after(fn: () => void): void }) => {
  const r = rig(t);
  await r.call('project.create', { id: 'films', name: 'Films', kind: '2d' });
  await r.call('scene.create', { id: 'far', name: 'Far away' });
  const box = (await r.call('entity.create', { scene: 'main', name: 'Box', components: { Transform2D: {} } })) as { id: number };
  await r.call('variable.set', { id: 'seen', type: 'bool' });
  await r.call('variable.set', { id: 'coins', type: 'int' });
  await r.call('cinematic.create', { id: 'intro', name: 'The arrival', scene: 'main', seconds: 4 });
  const all = () => r.doc.project.cinematics as unknown as Cinematic[] | undefined;
  return { ...r, all, box: box.id };
};

test('a cinematic is made track by track, in any order, and undone', async (t) => {
  const r = await film(t);
  const walk = (time: number, x: number) => ({ time, position: [x, 0] });
  assert.equal(
    (await r.call('cinematic.setTrack', { id: 'intro', track: { id: 'walk', type: 'move', entity: r.box, keys: [walk(2, 50), walk(0, 0)] } })).created,
    true,
  );
  await r.call('cinematic.setTrack', {
    id: 'intro',
    before: 'walk',
    track: {
      id: 'camera',
      type: 'camera',
      shots: [
        {
          time: 1,
          keys: [
            { time: 1, centre: [9, 9] },
            { time: 0, centre: [0, 0] },
          ],
        },
      ],
    },
  });
  await r.call('cinematic.update', {
    id: 'intro',
    bars: 0.2,
    once: 'seen',
    opens: true,
    markers: [
      { time: 3, name: 'b' },
      { time: 1, name: 'a' },
    ],
  });
  const [c] = r.all() ?? [];
  assert.deepEqual(
    c?.tracks.map((x) => x.id),
    ['camera', 'walk'],
  );
  assert.deepEqual(c?.tracks[1], { id: 'walk', type: 'move', entity: r.box, keys: [walk(0, 0), walk(2, 50)] });
  assert.deepEqual(
    (c?.tracks[0] as { shots: { keys: { time: number }[] }[] }).shots[0]?.keys.map((k) => k.time),
    [0, 1],
  );
  assert.deepEqual(
    c?.markers?.map((m) => m.name),
    ['a', 'b'],
  );
  assert.equal((await r.call('cinematic.setTrack', { id: 'intro', track: { id: 'walk', type: 'move', entity: r.box, keys: [walk(1, 5)] } })).created, false);
  await r.call('history.undo');
  assert.equal((r.all()?.[0]?.tracks[1] as { keys: unknown[] }).keys.length, 2);
  const listed = (await r.call('cinematic.list', {}, reader)) as { cinematics: JsonObject[] };
  assert.deepEqual(listed.cinematics, [
    {
      id: 'intro',
      name: 'The arrival',
      scene: 'main',
      seconds: 4,
      tracks: [
        { id: 'camera', type: 'camera' },
        { id: 'walk', type: 'move' },
      ],
      items: 3,
      playedBy: ['the scene "main"'],
    },
  ]);
  await r.call('cinematic.update', { id: 'intro', bars: null, opens: null, markers: null });
  assert.equal('bars' in (r.all()?.[0] ?? {}), false);
  await r.call('cinematic.removeTrack', { id: 'intro', track: 'camera' });
  await r.call('cinematic.delete', { id: 'intro' });
  assert.equal(r.all(), undefined);
});

test('what cannot be is refused with a sentence that helps', async (t) => {
  const r = await film(t);
  const track = (track: JsonObject) => ({ id: 'intro', track });
  for (const [method, params, message] of [
    ['cinematic.get', { id: 'intr' }, /there is no cinematic "intr": did you mean "intro"\?/],
    ['cinematic.create', { id: 'intro', scene: 'main', seconds: 2 }, /there is a cinematic "intro" already/],
    ['cinematic.create', { id: 'two', scene: 'mian', seconds: 2 }, /there is no scene "mian"/],
    ['cinematic.setTrack', track({ id: 'Walk', type: 'move' }), /a track needs an "id"/],
    ['cinematic.setTrack', track({ id: 'walk', type: 'moves' }), /the "type" of a track is one of camera, move, clip/],
    ['cinematic.setTrack', track({ id: 'walk', type: 'move', entity: 999, keys: [{ time: 0 }] }), /entity 999 is not in scene "main"/],
    ['cinematic.setTrack', track({ id: 'walk', type: 'move', entity: r.box, keys: [{ time: 9 }] }), /must be between 0 and 4/],
    ['cinematic.removeTrack', { id: 'intro', track: 'walk' }, /the cinematic "The arrival" has no track "walk"; it has none yet/],
    ['cinematic.update', { id: 'intro', once: 'coins' }, /once must be a variable that is true or false/],
  ] as const)
    assert.match((await r.fail(method, params as JsonObject)).message, message);
});

test('the rest of the project knows what a cinematic names', async (t) => {
  const r = await film(t);
  const track = (track: JsonObject) => r.call('cinematic.setTrack', { id: 'intro', track });
  await track({ id: 'walk', type: 'move', entity: r.box, keys: [{ time: 0, position: [0, 0] }] });
  await track({
    id: 'story',
    type: 'event',
    items: [
      { time: 0, type: 'add', var: 'coins', value: 2 },
      { time: 1, type: 'event', name: 'coins' },
    ],
  });
  assert.match(
    (await r.fail('entity.delete', { scene: 'main', id: r.box })).message,
    /the cinematic "The arrival" uses entity \d+: take it out of there first/,
  );
  // Variables: found, renamed (and only where a variable is meant), kept.
  assert.match((await r.fail('variable.delete', { id: 'coins' })).message, /used by the cinematic "The arrival"/);
  await r.call('cinematic.update', { id: 'intro', once: 'seen' });
  await r.call('variable.rename', { id: 'coins', to: 'gold' });
  await r.call('variable.rename', { id: 'seen', to: 'intro_seen' });
  const [c] = r.all() ?? [];
  assert.equal(c?.once, 'intro_seen');
  assert.deepEqual((c?.tracks[1] as { items: unknown }).items, [
    { time: 0, type: 'add', var: 'gold', value: 2 },
    { time: 1, type: 'event', name: 'coins' },
  ]);
  // A dialogue plays it.
  const gaps = async () => ((await r.call('progress.list')) as { gaps: { message: string; cinematic?: string }[] }).gaps.filter((g) => g.cinematic);
  assert.match((await gaps())[0]?.message ?? '', /nothing plays the cinematic "The arrival"/);
  assert.match(
    JSON.stringify((await r.fail('dialogue.write', { id: 'talk', text: '== start\n[cinematic intor]\n' })).data),
    /there is no cinematic \\"intor\\": did you mean \\"intro\\"/,
  );
  await r.call('dialogue.write', { id: 'talk', text: '== start\n[cinematic intro]\n[end]\n' });
  assert.deepEqual(await gaps(), []);
  assert.match(((await r.call('dialogue.read', { id: 'talk' })) as { text: string }).text, /^\[cinematic intro\]$/m);
  assert.match((await r.fail('cinematic.delete', { id: 'intro' })).message, /is played by "start" of dialogue "talk"/);
  // Its scene, and a sound of it.
  await r.call('cinematic.create', { id: 'far', scene: 'far', seconds: 2 });
  assert.match((await r.fail('scene.delete', { id: 'far' })).message, /the cinematic "far" plays in the scene "far": delete it first/);
  await r.call('sound.make', { id: 'coin', preset: 'coin' });
  await track({ id: 'sounds', type: 'sound', items: [{ time: 1, sound: 'coin' }] });
  assert.match((await r.fail('asset.remove', { id: 'coin' })).message, /coin/);
  await r.call('asset.rename', { id: 'coin', to: 'ring' });
  assert.deepEqual((r.all()?.[0]?.tracks[2] as { items: unknown }).items, [{ time: 1, sound: 'ring' }]);
});

test('a clip that a cinematic plays is renamed with it, and is not deleted', async (t) => {
  const r = await film(t);
  await r.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } });
  await r.call('animation2D.create', { id: 'hero', name: 'wave', frames: [2, 3], fps: 8 });
  await r.call('component.set', { scene: 'main', entity: r.box, name: 'SpriteRenderer', value: { atlas: 'hero' } });
  await r.call('component.set', { scene: 'main', entity: r.box, name: 'SpriteAnimator', value: { clip: 'wave' } });
  await r.call('animation2D.create', { id: 'hero', name: 'stand', frames: [0], fps: 8 });
  await r.call('component.set', { scene: 'main', entity: r.box, name: 'SpriteAnimator', value: { clip: 'stand' } });
  await r.call('cinematic.setTrack', { id: 'intro', track: { id: 'wave', type: 'clip', entity: r.box, items: [{ time: 1, clip: 'wave' }] } });
  assert.match((await r.fail('animation2D.delete', { id: 'hero', name: 'wave' })).message, /is used by the cinematic "The arrival"/);
  await r.call('animation2D.rename', { id: 'hero', name: 'wave', to: 'greet' });
  assert.deepEqual((r.all()?.[0]?.tracks[0] as { items: unknown }).items, [{ time: 1, clip: 'greet' }]);
  // The movements of a character in the same way.
  const door = (await r.call('entity.create', { scene: 'main', name: 'Door', components: { Transform2D: {} } })) as { id: number };
  const turn = { duration: 1, tracks: [{ property: 'rotation', keys: [[0, 0]] }] };
  await r.call('component.set', {
    scene: 'main',
    entity: door.id,
    name: 'AnimationPlayer',
    value: { clip: 'shut', clips: { shut: turn, open: turn } },
  });
  await r.call('cinematic.setTrack', { id: 'intro', track: { id: 'door', type: 'clip', entity: door.id, items: [{ time: 1, clip: 'open' }] } });
  assert.match((await r.fail('animation3D.delete', { scene: 'main', entity: door.id, name: 'open' })).message, /the cinematic "The arrival" plays it/);
  await r.call('animation3D.rename', { scene: 'main', entity: door.id, name: 'open', to: 'swing' });
  assert.deepEqual((r.all()?.[0]?.tracks[1] as { items: unknown }).items, [{ time: 1, clip: 'swing' }]);
});

const HERO = `
import { Behavior, cinematics, log, time, vars, world } from 'retro32';
export default class Hero extends Behavior {
  onUpdate() {
    const p = cinematics.playing;
    log.info('update ' + time.tick + ' ' + (p ? p.id : 'none'));
    if (time.tick === 1) { log.info(cinematics.play('other') + ' ' + cinematics.play('film')); world.shake(2); }
  }
  onCinematicEvent(name: string, cinematic: string) { log.info(name + ' of ' + cinematic + ' ' + vars.get('coins')); if (name === 'enough') cinematics.skip(); }
  onCinematicEnd(cinematic: string) { log.info('end of ' + cinematic + ' ' + (cinematics.playing === undefined)); }
}`;

const filmed = (name: string) => ({
  variables: [{ id: 'coins', type: 'int', start: 0 }],
  scenes: [
    { id: 'yard', name: 'Yard', entities: [scripted(1, 'Hero', 'hero')] },
    { id: 'cave', name: 'Cave', entities: [] },
  ],
  cinematics: [
    {
      id: 'film',
      scene: 'yard',
      seconds: 0.1,
      tracks: [
        {
          id: 'story',
          type: 'event',
          items: [
            { time: 0, type: 'event', name },
            { time: 0.05, type: 'add', var: 'coins', value: 3 },
            { time: 0.05, type: 'event', name: 'paid' },
          ],
        },
      ],
    },
    { id: 'other', scene: 'cave', seconds: 1, tracks: [] },
  ],
});

test('scripts play and skip a cinematic, hear of it, and stand still meanwhile', async () => {
  const run = async (name: string) => {
    const game = await startMini({ hero: HERO }, filmed(name));
    const log: string[] = [];
    for (let i = 0; i < 14; i++) log.push(...game.sim.frame([IDLE], undefined).logs.map((l) => l.text));
    game.cleanup();
    return log;
  };
  const watched = await run('go');
  assert.deepEqual(watched.slice(0, 7), [
    'update 0 none',
    'update 1 none',
    'false true',
    'go of film 0',
    'paid of film 3',
    'end of film true',
    watched[6] as string,
  ]);
  assert.match(watched[6] as string, /^update [789] none$/);
  // Skipped at once: the same events, the same coins.
  const skipped = await run('enough');
  assert.deepEqual(skipped.slice(3, 6), ['enough of film 0', 'paid of film 3', 'end of film true']);
  assert.ok(skipped.length > watched.length);
});

test('a cinematic that the project does not have is an error that names it', async () => {
  const hero = `import { Behavior, cinematics } from 'retro32';\nexport default class Hero extends Behavior { onStart() { cinematics.play('flim'); } }`;
  await assert.rejects(startMini({ hero }, filmed('go')), /cinematics\.play\("flim"\): no such cinematic/);
});

test('any moment can be shown at once, also late in a long one', async () => {
  const project = JSON.parse(readFileSync(fileURLToPath(new URL('../../tests/games/the-crossing/project.json', import.meta.url)), 'utf8'));
  const [c] = project.cinematics;
  // Two minutes with the tracks of six seconds, twenty times over.
  const again = (items: { time: number; id?: string }[]) =>
    Array.from({ length: 20 }, (_, n) =>
      items.map((x) => ({ ...x, time: Math.round((x.time * 0.98 + n * 6) * 1000) / 1000, ...(x.id === undefined ? {} : { id: `${x.id}-${n}` }) })),
    ).flat();
  c.seconds = 120;
  for (const t of c.tracks) for (const key of ['keys', 'items', 'shots']) if (t[key]) t[key] = again(t[key]);
  assert.ok(c.tracks.length >= 8);
  const core = await GameCore.fromBytes(readWasm(SHIPPED_WASM));
  core.load(JSON.stringify(project));
  const show = (time: number) => {
    core.showCinematic(0, time);
    return core.packet(1).length;
  };
  show(0);
  const from = performance.now();
  for (let i = 0; i < 100; i++) assert.ok(show((i * 47) % 120) > 0);
  const each = (performance.now() - from) / 100;
  assert.ok(each < 16, `showing a moment took ${each.toFixed(2)} ms`);
  assert.throws(() => core.showCinematic(7, 0), /no cinematic 7/);
});
