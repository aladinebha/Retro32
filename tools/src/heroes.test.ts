/** The 2D characters that `sprite.createHero` makes from a sheet: what is in the project afterwards, and how they move in a running game. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@retro32/commands';
import { player, type Rig, rig } from './command-rig.ts';

interface Entity {
  id: number;
  name: string;
  components: Record<string, Record<string, unknown>>;
}
type Clips = Record<string, { frames: number[]; fps: number }>;
const entities = (r: Rig): Entity[] => (r.doc.project.scenes as unknown as { entities: Entity[] }[])[0]?.entities ?? [];
const entity = (r: Rig, id: number): Entity => entities(r).find((e) => e.id === id) as Entity;
const clipsOf = (r: Rig, id: string): Clips =>
  ((r.doc.project.assets as unknown as { id: string; clips?: Clips }[]).find((a) => a.id === id)?.clips ?? {}) as Clips;

async function game(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = rig(t);
  await r.call('project.create', { id: 'heroes', name: 'Heroes', kind: '2d' });
  await r.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  return r;
}
const make = async (r: Rig, params: JsonObject = {}) =>
  (await r.call('sprite.createHero', { scene: 'main', atlas: 'hero', ...params })) as unknown as {
    id: number;
    name: string;
    clips: Record<string, string>;
    script: string;
    made?: string[];
  };
const floor = (r: Rig) =>
  r.call('entity.create', {
    scene: 'main',
    name: 'Floor',
    components: { Transform2D: { position: [0, 208] }, Collider2D: { shape: 'rect', size: [4000, 16] } },
  });
async function state(r: Rig, name = 'Hero') {
  const s = await r.call('runtime.state', { name, fields: ['SpriteAnimator', 'SpriteRenderer', 'Transform2D', 'CharacterController2D'], vars: false }, player);
  const c = ((s.entities as unknown as Entity[])[0] as Entity).components;
  return {
    clip: c.SpriteAnimator?.clip as string,
    left: c.SpriteRenderer?.flipX as boolean,
    order: c.SpriteRenderer?.order as number,
    at: c.Transform2D?.position as [number, number],
    grounded: c.CharacterController2D?.grounded as boolean,
  };
}
const step = (r: Rig, ticks: number, more: JsonObject = {}) => r.call('runtime.step', { ticks, ...more }, player);

test('a sheet without clips becomes a character that stands and walks: its frames are the walk, and the first of them is how it stands', async (t) => {
  const r = await game(t);
  await floor(r);
  const hero = await make(r, { position: [160, 200], camera: true });
  assert.deepEqual([hero.name, hero.clips, hero.made, hero.script], ['Hero', { walk: 'walk', idle: 'idle' }, ['walk', 'idle'], 'scripts/walker-2d.ts']);
  assert.deepEqual(
    Object.entries(clipsOf(r, 'hero')).map(([n, c]) => [n, c.frames]),
    [
      ['walk', [0, 1, 2, 3]],
      ['idle', [0]],
    ],
  );
  const c = entity(r, hero.id).components;
  assert.deepEqual([c.Transform2D?.position, c.SpriteAnimator, c.Tags], [[160, 200], { clip: 'idle' }, ['player']]);
  const [w, h] = c.Collider2D?.size as [number, number];
  assert.ok(w > 6 && w < 32 && h > 16 && h <= 32, `the box goes around what can be seen: ${w} x ${h}`);
  assert.equal((c.Collider2D?.offset as number[])[1], -h / 2, 'and stands on its feet');
  const camera = entities(r).find((e) => e.components.Camera2D)?.components.Camera2D;
  assert.deepEqual(camera, { follow: hero.id, offset: [0, -h / 2] });

  assert.deepEqual((await r.call('script.validate')).diagnostics, []);
  await r.call('runtime.run', { runner: 'trusted' }, player);
  await step(r, 20);
  const start = await state(r);
  assert.deepEqual([start.clip, start.left, start.grounded, start.at], ['idle', false, true, [160, 200]], 'it stands on the floor from the first moment');
  await step(r, 60, { move: [127, 0] });
  const right = await state(r);
  assert.deepEqual([right.clip, right.left], ['walk', false]);
  assert.ok(right.at[0] > 230, `it went to the right: ${right.at}`);
  await step(r, 30, { move: [-127, 0] });
  assert.deepEqual([(await state(r)).clip, (await state(r)).left], ['walk', true], 'and is turned round for the left');
  await step(r, 20);
  assert.equal((await state(r)).clip, 'idle');
  await step(r, 10, { buttons: ['jump'] });
  const up = await state(r);
  assert.ok(up.at[1] < 180 && up.clip === 'idle', `without a clip for it a jump looks like what was before: ${up.at} ${up.clip}`);
});

test('clips are found by what they are called, or named; a jump and a fall are shown', async (t) => {
  const r = await game(t);
  await floor(r);
  for (const [name, frames] of Object.entries({ Stand: [0], 'run-up': [1], run: [0, 1, 2], hop: [2], sink: [3] }))
    await r.call('animation2D.create', { id: 'hero', name: name.toLowerCase(), frames });
  const hero = await make(r, { position: [0, 200], clips: { fall: 'sink' } });
  assert.deepEqual([hero.clips, hero.made], [{ idle: 'stand', walk: 'run', jump: 'hop', fall: 'sink' }, undefined]);
  const wrong = await r.fail('sprite.createHero', { scene: 'main', atlas: 'hero', clips: { jump: 'fly' } });
  assert.match(wrong.message, /no clip "fly"; its clips are: stand, run-up, run, hop, sink/);
  await r.call('runtime.run', { runner: 'trusted' }, player);
  await step(r, 5);
  await step(r, 8, { buttons: ['jump'] });
  assert.equal((await state(r)).clip, 'hop');
  await step(r, 24, { buttons: ['jump'] });
  assert.equal((await state(r)).clip, 'sink');
  await step(r, 60);
  assert.equal((await state(r)).clip, 'stand');
});

test('a hero goes on walking when the clip of its walk gets another name, and is named when the clip is deleted', async (t) => {
  const r = await game(t);
  await floor(r);
  const hero = await make(r, { position: [160, 200] });
  const settings = () => entity(r, hero.id).components.Script?.props as Record<string, string>;
  const who = `entity ${hero.id} "Hero" of scene "main"`;
  const renamed = await r.call('animation2D.rename', { id: 'hero', name: 'walk', to: 'stroll' });
  assert.deepEqual([renamed.settings, settings().walk], [[{ who, setting: 'walk', script: 'scripts/walker-2d.ts' }], 'stroll']);
  await r.call('runtime.run', { runner: 'trusted' }, player);
  await step(r, 30, { move: [127, 0] });
  assert.equal((await state(r)).clip, 'stroll');
  await r.call('runtime.stop', {}, player);
  // The setting stays as it is when the clip goes, because nobody can say which other clip is meant. Whoever calls is told.
  await r.call('animation2D.setFrames', { id: 'hero', name: 'idle', frames: [1] });
  const gone = await r.call('animation2D.delete', { id: 'hero', name: 'stroll' });
  assert.deepEqual([gone.settings, settings().walk], [[{ who, setting: 'walk', script: 'scripts/walker-2d.ts' }], 'stroll']);
});

test('seen from above it walks to all sides, shows its back and its face if the sheet has them, and stands in front of who is behind it', async (t) => {
  const r = await game(t);
  for (const [name, frames] of Object.entries({ 'idle-side': [0], 'walk-side': [0, 1], 'walk-up': [2], 'walk-down': [3], 'idle-up': [2] }))
    await r.call('animation2D.create', { id: 'hero', name, frames });
  const hero = await make(r, { view: 'top', position: [100, 100] });
  assert.deepEqual(hero.clips, { idle: 'idle-side', walk: 'walk-side' });
  const { Collider2D: box, CharacterController2D: body } = entity(r, hero.id).components;
  assert.ok(((box?.size as number[])[1] as number) < 16, 'only its feet collide');
  assert.equal(body?.view, 'top');
  await r.call('runtime.run', { runner: 'trusted' }, player);
  const seen: unknown[] = [];
  for (const move of [
    [127, 0],
    [0, 127],
    [0, 0],
    [-127, 0],
    [0, -127],
    [0, 0],
  ]) {
    await step(r, 30, { move });
    const s = await state(r);
    seen.push([s.clip, s.left]);
    assert.equal(s.order, Math.round(s.at[1]));
  }
  assert.deepEqual(seen, [
    ['walk-side', false],
    ['walk-up', false],
    ['idle-up', false],
    ['walk-side', true],
    ['walk-down', false],
    ['idle-side', true],
  ]);
});

test('two characters share the script; a scene without a camera cannot follow, and a mesh is no sheet', async (t) => {
  const r = await game(t);
  const [a, b] = [await make(r), await make(r, { name: 'Second' })];
  assert.deepEqual([a.script, b.script, b.made], ['scripts/walker-2d.ts', 'scripts/walker-2d.ts', undefined]);
  await r.call('scene.create', { id: 'bare', name: 'Bare' });
  const none = await r.fail('sprite.createHero', { scene: 'bare', atlas: 'hero', camera: true });
  assert.match(none.message, /has no Camera2D that could follow/);
  await r.call('asset.add', { id: 'box', kind: 'mesh', source: 'builtin:cube' });
  assert.match((await r.fail('sprite.createHero', { scene: 'main', atlas: 'box' })).message, /is a mesh, not a sprite sheet/);
});

test('clips whose names say nothing are told, and nothing is added to a game that would not draw it', async (t) => {
  const r = await game(t);
  await r.call('animation2D.create', { id: 'hero', name: 'attack', frames: [2] });
  assert.deepEqual((await r.call('sprite.createHero', { scene: 'main', atlas: 'hero' })).missing, ['idle', 'walk']);
  assert.deepEqual((await r.call('sprite.createHero', { scene: 'main', atlas: 'hero', clips: { walk: 'attack' } })).missing, undefined);
  assert.match(
    (await r.fail('character.create', { scene: 'main', kind: 'person' })).message,
    /this is a 2D game, and .* is drawn in 3D: make it a 2D \+ 3D game first/,
  );
  const solid = rig(t);
  await solid.call('project.create', { id: 'solid', name: 'Solid', kind: '3d' });
  await solid.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  assert.match((await solid.fail('sprite.createHero', { scene: 'main', atlas: 'hero' })).message, /this is a 3D game, and .* walks in 2D/);
  assert.match(
    (await solid.fail('tilemap.create', { scene: 'main', name: 'Level', atlas: 'hero' })).message,
    /this is a 3D game, and a tile map is drawn in 2D/,
  );
  const both = rig(t);
  await both.call('project.create', { id: 'both', name: 'Both', kind: 'hybrid' });
  await both.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  await both.call('sprite.createHero', { scene: 'main', atlas: 'hero' });
  await both.call('character.create', { scene: 'main', kind: 'creature' });
});

test('somebody whom a camera follows is not deleted before the camera is told, and the message says how', async (t) => {
  const r = await game(t);
  const hero = await make(r, { camera: true });
  const camera = entities(r).find((e) => e.components.Camera2D) as Entity;
  const { message } = await r.fail('entity.delete', { scene: 'main', id: hero.id });
  assert.equal(
    message,
    `the camera of entity ${camera.id} "${camera.name}" follows entity ${hero.id}: let it follow somebody else first, or nobody (component.set Camera2D {"follow":null})`,
  );
  await r.call('component.set', { scene: 'main', entity: camera.id, name: 'Camera2D', value: { follow: null } });
  await r.call('entity.delete', { scene: 'main', id: hero.id });
});
