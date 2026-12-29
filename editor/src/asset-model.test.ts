import assert from 'node:assert/strict';
import test from 'node:test';
import type { JsonObject } from '@retro32/commands';
import {
  assetGroups,
  assetIdFor,
  assetNote,
  assetUses,
  entityNameFor,
  lengthNote,
  parseBuiltins,
  planNewEntity,
  planUseOn,
  sizeNote,
  whoUses,
} from './asset-model.ts';
import { type AssetView, assetsOf, entityOf, sceneOf } from './project-view.ts';
import { memoryLibrary, newHost } from './test-kit.ts';

async function rig(kind: '2d' | '3d' | 'hybrid') {
  const { host } = await newHost(memoryLibrary(), { kind });
  await host.call('project.create', { id: 'asset-model', name: 'Asset model', kind });
  const scene = String((host.project.scenes as { id: string }[])[0]?.id);
  const asset = (a: AssetView | undefined): AssetView => {
    assert.ok(a);
    return a;
  };
  return { host, scene, asset };
}

test('the engine offers 22 built-in sources, read from the command layer: pictures with sizes and frames, meshes with triangles', async () => {
  const { host } = await rig('2d');
  const list = parseBuiltins(await host.call('asset.builtins', {}));
  assert.equal(list.length, 22);
  const hero = list.find((b) => b.source === 'builtin:hero');
  assert.deepEqual(hero?.grid, { cell: [32, 32], columns: 4, frames: 4 });
  assert.equal(sizeNote(hero ?? {}), '128 × 32 pixels');
  assert.deepEqual(hero?.kinds, ['atlas', 'texture']);
  const crate = list.find((b) => b.source === 'builtin:crate');
  assert.equal(crate?.grid, undefined, 'a picture with no suggested grid cannot be added as a sprite sheet');
  const gem = list.find((b) => b.source === 'builtin:gem');
  assert.equal(gem?.type, 'mesh');
  assert.equal(sizeNote(gem ?? {}), '8 triangles');
  // what the command layer promises is read, and what it does not is left out
  assert.deepEqual(
    parseBuiltins({ builtins: [{ source: 'x', kinds: [], description: '' }, 42, { source: 'builtin:a', kinds: ['mesh', 'bogus'], description: 'd' }] }),
    [{ source: 'builtin:a', kinds: ['mesh'], type: 'mesh', description: 'd' }],
  );
  assert.deepEqual(parseBuiltins({}), []);
});

test('a new asset is called after its source; a taken name gets the kind, then a number', () => {
  const taken = new Set<string>();
  assert.equal(assetIdFor('builtin:hero', 'atlas', taken), 'hero');
  taken.add('hero');
  assert.equal(assetIdFor('builtin:hero', 'atlas', taken), 'hero-sheet');
  assert.equal(assetIdFor('builtin:hero', 'texture', taken), 'hero-texture');
  taken.add('hero-sheet');
  assert.equal(assetIdFor('builtin:hero', 'atlas', taken), 'hero-sheet-2');
  assert.equal(assetIdFor('builtin:Odd Name!', 'mesh', new Set()), 'odd-name');
  assert.equal(assetIdFor('builtin:', 'mesh', new Set()), 'asset');
  assert.ok(assetIdFor(`builtin:${'x'.repeat(100)}`, 'texture', new Set(['x'.repeat(40)])).length <= 64);
});

test('who uses an asset is found in the entities of every scene and in the prefabs', async () => {
  const { host, scene } = await rig('hybrid');
  for (const [id, kind, source] of [
    ['hero', 'atlas', 'builtin:hero'],
    ['crate', 'texture', 'builtin:crate'],
    ['cube', 'mesh', 'builtin:cube'],
  ] as const)
    await host.call('asset.add', { id, kind, source });
  await host.call('scene.create', { id: 'second', name: 'Second' });
  await host.call('entity.create', { scene, name: 'Player', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  await host.call('entity.create', { scene: 'second', name: 'Buddy', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  await host.call('entity.create', { scene, name: 'Box', components: { Transform3D: {}, MeshRenderer: { mesh: 'cube', texture: 'crate' } } });
  await host.call('prefab.set', { id: 'coin', name: 'Coin', components: { Transform2D: {}, SpriteRenderer: { atlas: 'hero' } } });
  const uses = assetUses(host.project);
  assert.deepEqual(
    uses.get('hero')?.map((u) => [u.who, u.scene, u.prefab]),
    [
      ['Player', scene, undefined],
      ['Buddy', 'second', undefined],
      ['prefab Coin', undefined, 'coin'],
    ],
  );
  assert.deepEqual(
    uses.get('crate')?.map((u) => `${u.who}:${u.component}.${u.field}`),
    ['Box:MeshRenderer.texture'],
  );
  assert.deepEqual(
    uses.get('cube')?.map((u) => `${u.who}:${u.component}.${u.field}`),
    ['Box:MeshRenderer.mesh'],
  );
  assert.equal(uses.has('nothing'), false);
  await host.call('asset.add', { id: 'sand', kind: 'texture', source: 'builtin:checker' });
  await host.call('asset.update', { id: 'crate', detail: { texture: 'sand', size: 1 } });
  assert.equal(whoUses(assetUses(host.project).get('sand') ?? []), 'the texture crate');
  await host.call('asset.update', { id: 'crate', detail: false });
  await host.call('asset.remove', { id: 'sand' });
  assert.equal(whoUses(uses.get('hero') ?? []), 'Player, Buddy and prefab Coin');
  assert.equal(whoUses(uses.get('hero') ?? [], 2), 'Player, Buddy and 1 more');
  assert.equal(whoUses(uses.get('cube') ?? []), 'Box');
  assert.equal(whoUses([]), '');
  // the browser groups by kind, in the order a person looks for them, by id inside a group
  assert.deepEqual(
    assetGroups(host.project).map((g) => [g.label, g.entries.map((e) => `${e.asset.id}:${e.uses.length}`)]),
    [
      ['Sprite sheets', ['hero:3']],
      ['Textures', ['crate:1']],
      ['Meshes', ['cube:1']],
    ],
  );
});

test('notes: what an asset is made of', () => {
  const atlas: AssetView = { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } };
  assert.equal(assetNote(atlas), '4 frames of 32 × 32');
  assert.equal(assetNote({ ...atlas, grid: { cell: [8, 8], columns: 1, frames: 1 } }), '1 frame of 8 × 8');
  assert.equal(assetNote({ id: 'c', kind: 'texture', source: 'builtin:crate' }, { width: 32, height: 32 }), '32 × 32 pixels · repeats');
  assert.equal(assetNote({ id: 'c', kind: 'texture', source: 'builtin:crate', repeat: false }), 'does not repeat');
  assert.equal(assetNote({ id: 'g', kind: 'mesh', source: 'builtin:gem' }, { triangles: 8 }), '8 triangles');
  assert.equal(assetNote({ id: 'p', kind: 'script', source: 'scripts/p.ts' }), 'scripts/p.ts');
  assert.equal(
    assetNote({
      id: 'h',
      kind: 'atlas',
      source: 'builtin:hero',
      rects: [
        [0, 0, 8, 8],
        [8, 0, 4, 4],
      ],
      clips: { a: { frames: [0], fps: 1 } },
    }),
    '2 frames, 1 clip',
  );
  assert.equal(entityNameFor({ id: 'player-art', kind: 'atlas', source: 'builtin:hero' }), 'Player art');
  assert.equal(entityNameFor({ id: 'player-script', kind: 'script', source: 'scripts/player.ts' }), 'Player');
  assert.equal(entityNameFor({ id: 'x', kind: 'mesh', source: 'builtin:cube' }), 'X');
});

test('"Add to scene" makes the entity the asset is for, and the command layer accepts each', async () => {
  const { host, scene, asset } = await rig('hybrid');
  for (const [id, kind, source] of [
    ['hero', 'atlas', 'builtin:hero'],
    ['crate', 'texture', 'builtin:crate'],
    ['cube', 'mesh', 'builtin:cube'],
  ] as const)
    await host.call('asset.add', { id, kind, source });
  await host.call('script.write', {
    path: 'scripts/boss.ts',
    source: 'import { Behavior } from "retro32";\nexport default class Boss extends Behavior {}\n',
    asset: 'boss-script',
  });
  const made: string[] = [];
  for (const id of ['hero', 'crate', 'cube', 'boss-script']) {
    const plan = planNewEntity(host.project, asset(assetsOf(host.project).find((a) => a.id === id)));
    assert.ok(!('problem' in plan), JSON.stringify(plan));
    await host.call('entity.create', { scene, name: plan.name, components: plan.components });
    made.push(plan.name);
  }
  assert.deepEqual(made, ['Hero', 'Crate', 'Cube', 'Boss']);
  const entities = sceneOf(host.project, scene)?.entities ?? [];
  const byName = (n: string) => entities.find((e) => e.name === n)?.components;
  // in a game that has 3D, a sprite is part of the screen; a texture is painted on the cube
  assert.deepEqual(byName('Hero')?.SpriteRenderer, { atlas: 'hero', space: 'screen' });
  assert.deepEqual(byName('Crate')?.MeshRenderer, { mesh: 'cube', texture: 'crate' });
  assert.deepEqual(byName('Cube')?.MeshRenderer, { mesh: 'cube' });
  assert.deepEqual(byName('Boss'), { Script: { script: 'boss-script' } });

  const flat = await rig('2d');
  await flat.host.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  await flat.host.call('asset.add', { id: 'cube', kind: 'mesh', source: 'builtin:cube' });
  await flat.host.call('asset.add', { id: 'crate', kind: 'texture', source: 'builtin:crate' });
  const sprite = planNewEntity(flat.host.project, flat.asset(assetsOf(flat.host.project).find((a) => a.id === 'hero')));
  assert.ok(!('problem' in sprite));
  assert.deepEqual((sprite.components.SpriteRenderer as JsonObject).space, undefined, 'a 2D game draws its sprites in the world');
  for (const id of ['cube', 'crate']) {
    const plan = planNewEntity(flat.host.project, flat.asset(assetsOf(flat.host.project).find((a) => a.id === id)));
    assert.ok('problem' in plan && /2D game/.test(plan.problem), `${id} in a 2D game`);
  }

  const bare = await rig('3d');
  await bare.host.call('asset.add', { id: 'crate', kind: 'texture', source: 'builtin:crate' });
  const lonely = planNewEntity(bare.host.project, bare.asset(assetsOf(bare.host.project).find((a) => a.id === 'crate')));
  assert.ok('problem' in lonely && /Add a mesh/.test(lonely.problem), 'a texture needs a mesh to be painted on');
});

test('"Use on" the selected entity changes the field that names the asset, adds what is missing, and says why when it cannot', async () => {
  const { host, scene, asset } = await rig('hybrid');
  for (const [id, kind, source] of [
    ['hero', 'atlas', 'builtin:hero'],
    ['coin', 'atlas', 'builtin:coin'],
    ['font', 'atlas', 'builtin:font'],
    ['crate', 'texture', 'builtin:crate'],
    ['cube', 'mesh', 'builtin:cube'],
    ['gem', 'mesh', 'builtin:gem'],
  ] as const)
    await host.call('asset.add', { id, kind, source });
  await host.call('script.write', {
    path: 'scripts/boss.ts',
    source: 'import { Behavior } from "retro32";\nexport default class Boss extends Behavior {}\n',
    asset: 'boss-script',
  });
  const get = (id: string) => asset(assetsOf(host.project).find((a) => a.id === id));
  const make = async (name: string, components: JsonObject) => {
    const r = await host.call('entity.create', { scene, name, components });
    return Number(r.id);
  };
  const run = async (id: number, assetId: string) => {
    const e = entityOf(sceneOf(host.project, scene), id);
    assert.ok(e);
    const plan = planUseOn(host.project, scene, e, get(assetId));
    if ('problem' in plan) return plan.problem;
    const steps = plan.steps;
    await host.call('commands.batch', { commands: steps.map((s) => ({ method: s.method, params: s.params })) });
    return entityOf(sceneOf(host.project, scene), id)?.components;
  };

  const sprite = await make('Sprite', { Transform2D: {}, SpriteRenderer: { atlas: 'hero', frame: 3, space: 'screen' } });
  // a picture with enough frames keeps the frame; one with fewer puts it back to 0
  assert.deepEqual(((await run(sprite, 'coin')) as JsonObject).SpriteRenderer, { atlas: 'coin', frame: 3, space: 'screen' });
  await host.call('component.set', { scene, entity: sprite, name: 'SpriteRenderer', value: { atlas: 'font', frame: 10 } });
  assert.deepEqual(((await run(sprite, 'hero')) as JsonObject).SpriteRenderer, { atlas: 'hero', frame: 0, space: 'screen' });

  const empty = await make('Empty', { Transform2D: { position: [5, 6] } });
  assert.deepEqual(((await run(empty, 'hero')) as JsonObject).SpriteRenderer, { atlas: 'hero', space: 'screen' });
  assert.deepEqual(((await run(empty, 'hero')) as JsonObject).Transform2D, { position: [5, 6] }, 'its place stays');
  const bare = await make('Bare', { Tags: [] });
  const placed = (await run(bare, 'hero')) as JsonObject;
  assert.ok(placed.Transform2D && placed.SpriteRenderer, 'a transform is added with the sprite');

  const solid = await make('Solid', { Transform3D: {} });
  assert.match(String(await run(solid, 'hero')), /Solid is placed in 3D/);
  assert.deepEqual(((await run(solid, 'cube')) as JsonObject).MeshRenderer, { mesh: 'cube' });
  assert.deepEqual(((await run(solid, 'gem')) as JsonObject).MeshRenderer, { mesh: 'gem' });
  assert.deepEqual(((await run(solid, 'crate')) as JsonObject).MeshRenderer, { mesh: 'gem', texture: 'crate' });
  assert.match(String(await run(sprite, 'cube')), /Sprite is placed in 2D/);
  assert.match(String(await run(empty, 'crate')), /a texture is painted on a mesh, and Empty has none/i);
  const plain = await make('Plain', { Tags: [] });
  assert.deepEqual(((await run(plain, 'cube')) as JsonObject).Transform3D, { position: [0, 0, 0] });

  const talker = await make('Talker', {});
  assert.deepEqual(((await run(talker, 'boss-script')) as JsonObject).Script, { script: 'boss-script' });
});

test('a sheet with clips makes an entity that plays: the first clip or the asked one, and another sheet takes an animator along or away', async () => {
  const { host, scene } = await rig('2d');
  const run = async (plan: { steps: { method: string; params: JsonObject }[] } | { problem: string }): Promise<void> => {
    assert.ok(!('problem' in plan));
    await host.call('commands.batch', { commands: plan.steps.map((s) => ({ method: s.method, params: s.params })) });
  };
  await host.call('asset.add', { id: 'hero', kind: 'atlas', source: 'builtin:hero' });
  await host.call('asset.add', { id: 'coin', kind: 'atlas', source: 'builtin:coin' });
  await host.call('asset.add', { id: 'plain', kind: 'atlas', source: 'builtin:level' });
  await host.call('animation2D.create', { id: 'hero', name: 'walk', frames: [0, 1] });
  await host.call('animation2D.create', { id: 'hero', name: 'jump', frames: [2] });
  await host.call('animation2D.create', { id: 'coin', name: 'spin', frames: [0, 1, 2, 3] });
  const sheet = (id: string): AssetView => assetsOf(host.project).find((a) => a.id === id) as AssetView;
  const plan = planNewEntity(host.project, sheet('hero'));
  assert.ok(!('problem' in plan));
  assert.deepEqual(plan.components.SpriteAnimator, { clip: 'walk' });
  const asked = planNewEntity(host.project, sheet('hero'), 'jump');
  assert.ok(!('problem' in asked));
  assert.deepEqual(asked.components.SpriteAnimator, { clip: 'jump' });

  const made = await host.call('entity.create', { scene, name: 'Hero', components: asked.components as JsonObject });
  const entity = () => {
    const e = entityOf(sceneOf(host.project, scene), Number(made.id));
    assert.ok(e);
    return e;
  };
  await run(planUseOn(host.project, scene, entity(), sheet('coin')));
  assert.deepEqual(
    [entity().components.SpriteRenderer, entity().components.SpriteAnimator],
    [{ atlas: 'coin' }, { clip: 'spin' }],
    'the new sheet has no "jump"',
  );
  await run(planUseOn(host.project, scene, entity(), sheet('hero'), 'walk'));
  assert.deepEqual(entity().components.SpriteAnimator, { clip: 'walk' });
  await run(planUseOn(host.project, scene, entity(), sheet('plain')));
  assert.equal(entity().components.SpriteAnimator, undefined, 'a sheet without clips has nothing to play');
  await run(planUseOn(host.project, scene, entity(), sheet('hero')));
  assert.equal(entity().components.SpriteAnimator, undefined, 'a still sprite stays still until a clip is asked for');
});

test('sounds: what they are in a line, who uses them, and what putting one into the scene means', async () => {
  const { host, scene, asset } = await rig('3d');
  for (const [id, preset] of [
    ['step', 'step'],
    ['wind', 'wind'],
    ['song', 'calm'],
  ])
    await host.call('sound.make', { id, preset } as JsonObject);
  const of = (id: string): AssetView => asset(assetsOf(host.project, 'sound').find((a) => a.id === id));
  assert.match(assetNote(of('step')), /^0\.\d+ s · effects$/);
  assert.match(assetNote(of('song')), / · music, again and again$/);
  assert.deepEqual([0.349, 3, 12.4, 59.7, 125].map(lengthNote), ['0.35 s', '3 s', '12 s', '1:00', '2:05']);

  assert.deepEqual(planNewEntity(host.project, of('wind')), {
    name: 'Wind',
    components: { Transform3D: { position: [0, 0, 0] }, SoundSource: { sound: 'wind' } },
  });
  assert.deepEqual((planNewEntity(host.project, of('step')) as { components: JsonObject }).components.SoundSource, { sound: 'step', playing: false });

  const made = await host.call('entity.create', { scene, name: 'Guard', components: { Transform3D: {}, SoundSource: { on: { step: 'step' } } } } as JsonObject);
  const guard = entityOf(sceneOf(host.project, scene), Number(made.id ?? made.entity));
  assert.ok(guard);
  assert.deepEqual(planUseOn(host.project, scene, guard, of('wind')), {
    steps: [{ method: 'component.set', params: { scene, entity: guard.id, name: 'SoundSource', value: { sound: 'wind' } } }],
  });
  await host.call('scene.update', { id: scene, sound: { music: 'song' } });
  const uses = assetUses(host.project);
  assert.deepEqual(uses.get('step'), [{ who: 'Guard', component: 'SoundSource', field: 'on step', scene, entity: guard.id }]);
  assert.deepEqual(uses.get('song'), [{ who: `the music of scene "${scene}"`, component: 'scene', field: 'music' }]);
  assert.equal(uses.get('wind'), undefined);
  assert.deepEqual(
    assetGroups(host.project).map((g) => g.label),
    ['Sounds'],
  );
});
