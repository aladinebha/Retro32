/** 3D characters through the commands: shapes, bones, parts, movements and poses, with the poses worked out by the real core. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject } from '@retro32/commands';
import { player, type Rig, rig } from './command-rig.ts';

interface Entity {
  id: number;
  name: string;
  parent?: number;
  components: Record<string, Record<string, unknown>>;
}
const entities = (r: Rig): Entity[] => (r.doc.project.scenes as unknown as { entities: Entity[] }[])[0]?.entities ?? [];
const called = (r: Rig, name: string): Entity => {
  const found = entities(r).filter((e) => e.name === name);
  assert.equal(found.length, 1, `one "${name}"`);
  return found[0] as Entity;
};
const asset = (r: Rig, id: string) => (r.doc.project.assets as unknown as JsonObject[]).find((a) => a.id === id);
const near = (got: unknown, want: readonly number[], what = '') => {
  assert.ok(Array.isArray(got) && got.length === want.length, `${what} ${JSON.stringify(got)}`);
  for (const [i, w] of want.entries()) assert.ok(Math.abs((got[i] as number) - w) < 1e-4, `${what}: ${JSON.stringify(got)} is not ${JSON.stringify(want)}`);
};

/** Each half of the quaternion of a quarter turn, as the file has it. */
const EIGHTH = Number(Math.SQRT1_2.toFixed(6));

/** A 3D game with an empty hero (entity 3 or so) and a mesh for limbs. */
async function heroGame(t: { after(fn: () => void): void }): Promise<{ r: Rig; hero: { scene: string; entity: number } }> {
  const r = rig(t);
  await r.call('project.create', { id: 'bones', name: 'Bones', kind: '3d' });
  await r.call('mesh.createPrimitive', { id: 'limb', primitive: 'capsule', size: [0.1, 0.4, 0.1] });
  const { id } = await r.call('entity.create', { scene: 'main', name: 'Hero', components: { Transform3D: { position: [5, 0, 5] } } });
  return { r, hero: { scene: 'main', entity: id as number } };
}

/** An arm that hangs down from the shoulder, with a hand on it. */
const ARM = [
  { name: 'left arm', position: [-0.25, 1.2, 0], tip: [0, -0.3, 0], parts: [{ mesh: 'limb', tint: '#3060c0' }] },
  {
    name: 'left forearm',
    parent: 'left arm',
    tip: [0, -0.3, 0],
    parts: [
      { mesh: 'limb', name: 'left sleeve' },
      { mesh: 'limb', name: 'hand', position: [0, -0.35, 0], degrees: [0, 0, 90] },
    ],
  },
];

test('a shape is a mesh asset with a few numbers; changing them changes it for everybody who shows it', async (t) => {
  const { r } = await heroGame(t);
  const roof = await r.call('mesh.createPrimitive', { id: 'roof', primitive: 'cube', size: [4, 1.5, 3], taper: [1, 0], colors: ['#c05030'] });
  assert.deepEqual(
    [roof.triangles, roof.bounds],
    [8, { min: [-2, -0.75, -1.5], max: [2, 0.75, 1.5] }],
    'a roof has no top, and two of its sides are triangles',
  );
  assert.deepEqual(asset(r, 'roof'), { id: 'roof', kind: 'mesh', source: 'builtin:cube', shape: { size: [4, 1.5, 3], taper: [1, 0], colors: ['#c05030'] } });
  await r.call('entity.create', { scene: 'main', name: 'House', components: { Transform3D: {}, MeshRenderer: { mesh: 'roof' } } });
  const got = await r.call('mesh.get', { id: 'roof' });
  assert.deepEqual([got.primitive, got.shape, (got.usedBy as JsonObject[]).length], ['cube', { size: [4, 1.5, 3], taper: [1, 0], colors: ['#c05030'] }, 1]);
  assert.deepEqual((await r.call('mesh.get', { id: 'limb' })).shape, { size: [0.1, 0.4, 0.1], segments: 8, smooth: false, taper: [1, 1], colors: ['#ffffff'] });

  const cone = await r.call('mesh.setGeometry', { id: 'roof', primitive: 'cone', segments: 4, taper: null, colors: null });
  assert.deepEqual([cone.triangles, cone.shownBy], [8, 1]);
  assert.deepEqual(asset(r, 'roof'), { id: 'roof', kind: 'mesh', source: 'builtin:cone', shape: { size: [4, 1.5, 3], segments: 4 } });
  await r.call('mesh.setGeometry', { id: 'roof', primitive: 'plane' });
  assert.deepEqual(asset(r, 'roof'), { id: 'roof', kind: 'mesh', source: 'builtin:plane' }, 'a plane has no shape');
  assert.equal((await r.call('mesh.get', { id: 'roof' })).shape, undefined);

  assert.match((await r.fail('mesh.setGeometry', { id: 'roof', size: [1, 1, 1] })).message, /a plane has no shape: scale the entity/);
  assert.match((await r.fail('mesh.createPrimitive', { id: 'floor', primitive: 'plane', size: [9, 1, 9] })).message, /a plane has no shape/);
  assert.match((await r.fail('mesh.createPrimitive', { id: 'roof', primitive: 'cube' })).message, /already exists/);
  await r.call('asset.add', { id: 'gem', kind: 'mesh', source: 'builtin:gem' });
  assert.match((await r.fail('mesh.setGeometry', { id: 'gem', smooth: true })).message, /builtin:gem has no shape to change/);
  assert.match((await r.fail('asset.update', { id: 'limb', source: 'builtin:gem' })).message, /"limb" is made from a shape, which builtin:gem cannot have/);
  await r.call('asset.add', { id: 'crate', kind: 'texture', source: 'builtin:crate' });
  assert.match((await r.fail('mesh.get', { id: 'crate' })).message, /is a texture, not a mesh/);
});

test('bones are entities below the character, and parts hang in the middle of their bones', async (t) => {
  const { r, hero } = await heroGame(t);
  const made = await r.call('skeleton.create', { ...hero, bones: ARM });
  const [arm, forearm] = [called(r, 'left arm'), called(r, 'left forearm')];
  assert.deepEqual(made.bones, { 'left arm': arm.id, 'left forearm': forearm.id });
  assert.deepEqual([arm.parent, forearm.parent], [hero.entity, arm.id]);
  assert.deepEqual(
    forearm.components,
    { Transform3D: { position: [0, -0.3, 0] }, Bone: { tip: [0, -0.3, 0] } },
    'without a place, a bone begins where its parent ends',
  );
  assert.deepEqual(called(r, 'left arm shape').components, { Transform3D: { position: [0, -0.15, 0] }, MeshRenderer: { mesh: 'limb', tint: '#3060c0' } });
  assert.deepEqual(called(r, 'hand').components.Transform3D, { position: [0, -0.35, 0], rotation: [0, 0, EIGHTH, EIGHTH] });
  assert.equal((made.parts as number[]).length, 3);

  const hat = await r.call('skeleton.attach', { ...hero, bone: 'left forearm', mesh: 'limb', scale: [1, 0.5, 1], unlit: true });
  assert.equal(hat.name, 'left forearm shape');
  assert.deepEqual(called(r, 'left forearm shape').components, {
    Transform3D: { position: [0, -0.15, 0], scale: [1, 0.5, 1] },
    MeshRenderer: { mesh: 'limb', unlit: true },
  });
  const again = await r.call('skeleton.attach', { ...hero, bone: 'left forearm', mesh: 'limb' });
  assert.equal(again.name, 'left forearm shape 2');
  const thumb = await r.call('skeleton.addBone', { ...hero, name: 'thumb', parent: 'left forearm', degrees: [0, 90, 0] });
  assert.deepEqual(called(r, 'thumb').components, { Transform3D: { position: [0, -0.3, 0], rotation: [0, EIGHTH, 0, EIGHTH] }, Bone: {} });
  assert.equal(thumb.id, called(r, 'thumb').id);

  const at = r.doc.revision;
  assert.match((await r.fail('skeleton.addBone', { ...hero, name: 'left arm' })).message, /has a "left arm" already: clips find bones by their names/);
  assert.match((await r.fail('skeleton.addBone', { ...hero, name: 'hand' })).message, /has a "hand" already/, 'a part has the name');
  assert.match(
    (await r.fail('skeleton.addBone', { ...hero, name: 'x', parent: 'hand' })).message,
    /hangs from "hand", which is not a bone of the character; its bones are "left arm", "left forearm", "thumb"/,
  );
  assert.match(
    (await r.fail('skeleton.create', { ...hero, bones: [{ name: 'a', parent: 'b' }, { name: 'b' }] })).message,
    /hangs from "b", which is not a bone of the character yet: put the parent first/,
  );
  assert.match((await r.fail('skeleton.attach', { ...hero, bone: 'tail', mesh: 'limb' })).message, /no bone "tail"; its bones are/);
  const { id: light } = await r.call('entity.create', { scene: 'main', name: 'Idea' });
  assert.match(
    (await r.fail('skeleton.addBone', { scene: 'main', entity: light, name: 'x' })).message,
    /has no Transform3D: bones need something that stands in 3D/,
  );
  assert.equal(r.doc.revision, at + 1, 'nothing changed but the idea');
});

test('the other side of a body is made from the first one, and what only the other side has stays', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: [...ARM, { name: 'head', position: [0, 1.4, 0], tip: [0, 0.3, 0] }] });
  await r.call('skeleton.attach', { ...hero, bone: 'head', mesh: 'limb', name: 'Left eye', position: [-0.1, 0.2, -0.2], degrees: [10, 20, 30] });
  const first = await r.call('skeleton.mirror', hero);
  assert.deepEqual([first.made, first.updated], [['right arm', 'right arm shape', 'right forearm', 'Right eye', 'right sleeve', 'hand'], []]);
  assert.deepEqual(called(r, 'right arm').components.Transform3D, { position: [0.25, 1.2, 0] });
  assert.equal(called(r, 'right forearm').parent, called(r, 'right arm').id);
  assert.equal(called(r, 'Right eye').parent, called(r, 'head').id);
  const eye = (name: string) => called(r, name).components.Transform3D as { position: number[]; rotation: number[] };
  near(eye('Right eye').position, [0.1, 0.2, -0.2]);
  const [x, y, z, w] = eye('Left eye').rotation as [number, number, number, number];
  near(eye('Right eye').rotation, [x, -y, -z, w]);
  const hands = entities(r).filter((e) => e.name === 'hand');
  assert.deepEqual(
    hands.map((h) => h.parent),
    [called(r, 'left forearm').id, called(r, 'right forearm').id],
    'what names no side goes with its bone',
  );

  await r.call('skeleton.attach', { ...hero, bone: 'right forearm', mesh: 'limb', name: 'sword' });
  await r.call('component.set', { scene: 'main', entity: called(r, 'left arm shape').id, name: 'MeshRenderer', value: { mesh: 'limb', tint: '#ff0000' } });
  const count = entities(r).length;
  const second = await r.call('skeleton.mirror', hero);
  assert.deepEqual([(second.made as string[]).length, (second.updated as string[]).length], [0, 6]);
  assert.equal(entities(r).length, count);
  assert.equal(called(r, 'right arm shape').components.MeshRenderer?.tint, '#ff0000');
  assert.equal(called(r, 'sword').parent, called(r, 'right forearm').id);
  assert.match((await r.fail('skeleton.mirror', { ...hero, from: 'west', to: 'east' })).message, /nothing below entity \d+ has "west" in its name/);
  assert.match((await r.fail('skeleton.mirror', { ...hero, from: 'left', to: 'Left' })).message, /the same word/);
});

test('poses are in degrees, and the engine says where they put the bones', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  // The bones are asked for in a small project of their own, in which this chapter has no place to begin.
  await r.call('progress.set', { id: 'morning', kind: 'chapter', start: { scene: 'main' } });
  const rest = await r.call('skeleton.query', hero);
  const bones = rest.bones as { name: string; parent?: string; joint: number[]; end: number[]; length: number; parts: JsonObject[] }[];
  assert.deepEqual(
    bones.map((b) => [b.name, b.parent, b.length, b.parts.length]),
    [
      ['left arm', undefined, 0.3, 1],
      ['left forearm', 'left arm', 0.3, 2],
    ],
  );
  near(bones[1]?.joint, [-0.25, 0.9, 0], 'the elbow');
  near(bones[1]?.end, [-0.25, 0.6, 0], 'the wrist');

  // Half way through, the arm points forward and the forearm up.
  await r.call('animation3D.create', {
    ...hero,
    name: 'lift',
    duration: 1,
    poses: [{ time: 0.5, bones: { 'left arm': { degrees: [90, 0, 0] }, 'left forearm': { degrees: [90, 0, 0] } } }],
  });
  const player = called(r, 'Hero').components.AnimationPlayer as {
    clip: string;
    blend: number;
    clips: Record<string, { tracks: { target: string; keys: number[][] }[] }>;
  };
  assert.deepEqual([player.clip, player.blend, Object.keys(player.clips)], ['lift', 0.15, ['lift']]);
  assert.deepEqual(
    player.clips.lift?.tracks.map((x) => [x.target, x.keys]),
    [
      [
        'left arm',
        [
          [0, 0],
          [0.5, 1.570796],
          [1, 0],
        ],
      ],
      [
        'left forearm',
        [
          [0, 0],
          [0.5, 1.570796],
          [1, 0],
        ],
      ],
    ],
  );
  const posed = await r.call('skeleton.query', { ...hero, clip: 'lift', time: 0.5 });
  const [arm, forearm] = posed.bones as typeof bones;
  near(arm?.end, [-0.25, 1.2, -0.3], 'the elbow in front of the shoulder');
  near(forearm?.end, [-0.25, 1.5, -0.3], 'the hand above the elbow');

  // The movement is looked at alone: a cinematic of the game is no part of that.
  await r.call('cinematic.create', { id: 'intro', scene: 'main', seconds: 4 });
  const seen = await r.call('animation3D.preview', { ...hero, name: 'lift', samples: 3, bones: ['left forearm'] });
  assert.deepEqual(
    [seen.duration, seen.loop, seen.closes, seen.interpolation, seen.keys, seen.moves, seen.missing],
    [1, true, true, 'smooth', [0, 0.5, 1], ['left arm', 'left forearm'], []],
  );
  const poses = seen.poses as { time: number; bones: Record<string, { end: number[] }>; bounds: { min: number[]; max: number[] } }[];
  assert.deepEqual(
    poses.map((p) => p.time),
    [0, 0.5, 1],
  );
  near(poses[0]?.bones['left forearm']?.end, [-0.25, 0.6, 0]);
  near(poses[1]?.bones['left forearm']?.end, [-0.25, 1.5, -0.3]);
  near(poses[2]?.bones['left forearm']?.end, [-0.25, 0.6, 0]);
  // The hand is a capsule across, 0.4 long: at rest its middle is 0.35 below the elbow.
  near(poses[0]?.bounds.min, [-0.45, 0.5, -0.05]);
  assert.match((await r.fail('skeleton.query', { ...hero, time: 1 })).message, /`time` goes with `clip`/);
  assert.match((await r.fail('skeleton.query', { ...hero, clip: 'fly' })).message, /no clip "fly"; its clips are "lift"/);
  assert.match((await r.fail('animation3D.preview', { ...hero, name: 'lift', times: [2] })).message, /is 1 s long, and 2 s is after its end/);
});

test('keys are set, copied in the mirror, moved and taken away; the start and the end of a loop stay one', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  await r.call('skeleton.mirror', hero);
  await r.call('animation3D.create', { ...hero, name: 'walk', duration: 1 });
  const clip = () =>
    (
      called(r, 'Hero').components.AnimationPlayer as {
        clips: Record<string, { duration: number; loop?: unknown; next?: string; tracks: { target?: string; property: string; keys: number[][] }[] }>;
      }
    ).clips;
  const tracks = () =>
    Object.fromEntries((clip().walk?.tracks ?? []).map((x) => [`${x.target ?? ''} ${x.property}`, x.keys.map((k) => k.join(':')).join(' ')]));
  assert.deepEqual(tracks(), { ' position.y': '0:0' }, 'a new clip stands still');

  const walk = { ...hero, name: 'walk' };
  await r.call('animation3D.setPose', { ...walk, time: 0, bones: { 'left arm': { degrees: [30, 0, 10] } }, self: { move: [0, 0.05, 0] } });
  assert.deepEqual(tracks(), {
    ' position.y': '0:0.05 1:0.05',
    'left arm rotation.x': '0:0.523599 1:0.523599',
    'left arm rotation.z': '0:0.174533 1:0.174533',
  });
  const half = await r.call('animation3D.copyPose', { ...walk, from: 0, to: 0.5, mirror: true });
  assert.deepEqual([half.keys, half.times], [3, [0, 0.5, 1]]);
  assert.deepEqual(tracks()['right arm rotation.z'], '0:0 0.5:-0.174533 1:0', 'the other arm, away from the body on its own side');
  assert.deepEqual(tracks()[' position.y'], '0:0.05 0.5:0.05 1:0.05');

  await r.call('animation3D.copyPose', { ...walk, from: 0.5, to: 0.25, move: true, bones: ['right arm'] });
  assert.deepEqual(tracks()['right arm rotation.x'], '0:0 0.25:0.523599 1:0');
  await r.call('animation3D.setPose', { ...walk, time: 0.25, bones: { 'right arm': null } });
  assert.deepEqual(tracks()['right arm rotation.x'], '0:0 1:0');
  const cleared = await r.call('animation3D.setPose', { ...walk, time: 1, clear: true });
  assert.deepEqual(cleared.times, [0.5], 'the end is the start');
  await r.call('animation3D.setPose', { ...walk, time: 0.5, clear: true });
  assert.deepEqual(tracks(), { ' position.y': '0:0' }, 'and it stands still again');

  assert.match((await r.fail('animation3D.copyPose', { ...walk, from: 0.3, to: 0.5 })).message, /has no keys at 0.3 s; it has keys at 0 s/);
  assert.match((await r.fail('animation3D.copyPose', { ...walk, from: 0, to: 1 })).message, /the same moment/);
  assert.match((await r.fail('animation3D.setPose', { ...walk, time: 1.5, self: { move: [0, 1, 0] } })).message, /is 1 s long, and 1.5 s is after its end/);
  assert.match((await r.fail('animation3D.setPose', { ...walk, time: 0 })).message, /give a pose/);
  assert.match(
    (await r.fail('animation3D.setPose', { ...walk, time: 0, bones: { 'left leg': { degrees: [1, 0, 0] } } })).message,
    /nothing below entity \d+ "Hero" is called "left leg"; its bones are "left arm", "right arm", "left forearm", "right forearm"/,
  );
});

test('the keys of a bone that was deleted do not stand in the way: the movement can be copied, and its moments moved', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  const wave = { ...hero, name: 'wave' };
  await r.call('animation3D.create', {
    ...wave,
    duration: 1,
    loop: false,
    poses: [{ time: 0.25, bones: { 'left arm': { degrees: [30, 0, 0] }, 'left forearm': { degrees: [60, 0, 0] } } }],
  });
  await r.call('entity.delete', { scene: 'main', id: called(r, 'left forearm').id });
  const clips = () => called(r, 'Hero').components.AnimationPlayer?.clips as Record<string, { tracks: { target?: string; keys: number[][] }[] }>;
  const { tracks } = clips().wave as { tracks: JsonObject[] };
  assert.ok(tracks.some((x) => x.target === 'left forearm'));
  await r.call('animation3D.create', { ...hero, name: 'wave-2', duration: 1, tracks });
  assert.deepEqual(clips()['wave-2']?.tracks, tracks, 'a copy has the same keys, those of the bone that is gone too');
  await r.call('animation3D.copyPose', { ...wave, from: 0.25, to: 0.5, move: true });
  assert.ok(clips().wave?.tracks.every((x) => x.keys.every(([at]) => at !== 0.25)));
  // A name that comes from the caller is still looked up: it may be a slip of the pen.
  assert.match((await r.fail('animation3D.create', { ...hero, name: 'x', tracks: [{ ...tracks[0], target: 'left hand' }] })).message, /is called "left hand"/);
  assert.match(
    (await r.fail('animation3D.setPose', { ...wave, time: 0, bones: { 'left forearm': { degrees: [1, 0, 0] } } })).message,
    /is called "left forearm"/,
  );
});

test('a movement that the settings of the script name takes them along when it is renamed', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('script.write', {
    path: 'scripts/door.ts',
    asset: 'door',
    source: "import { Script } from 'retro32';\nexport default class Door extends Script {\n  opens = '';\n}\n",
  });
  await r.call('component.set', { scene: 'main', entity: hero.entity, name: 'Script', value: { script: 'door', props: { opens: 'swing', says: 'swing it' } } });
  await r.call('animation3D.create', { ...hero, name: 'shut' });
  await r.call('animation3D.create', { ...hero, name: 'swing' });
  const props = () => called(r, 'Hero').components.Script?.props;
  const who = `entity ${hero.entity} "Hero"`;
  const renamed = await r.call('animation3D.rename', { ...hero, name: 'swing', to: 'open' });
  assert.deepEqual([renamed.settings, props()], [[{ who, setting: 'opens', script: 'scripts/door.ts' }], { opens: 'open', says: 'swing it' }]);
  assert.deepEqual((await r.call('animation3D.delete', { ...hero, name: 'open' })).settings, [{ who, setting: 'opens', script: 'scripts/door.ts' }]);
});

test('the tracks of a movement can be changed one by one, and the whole movement made slower', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  const look = { ...hero, name: 'look' };
  await r.call('animation3D.create', {
    ...look,
    loop: false,
    interpolation: 'linear',
    tracks: [
      {
        target: 'left arm',
        property: 'rotation.x',
        keys: [
          [0, 0],
          [0.5, 1],
        ],
      },
      {
        property: 'yaw',
        keys: [
          [0, 0],
          [0.4, 1],
        ],
      },
    ],
    events: [{ time: 0.25, name: 'step' }],
  });
  const clip = () => (called(r, 'Hero').components.AnimationPlayer as { clips: Record<string, JsonObject> }).clips.look as JsonObject;
  assert.deepEqual([clip().duration, clip().loop, clip().interpolation], [0.5, false, 'linear'], 'as long as its last key');
  const slow = await r.call('animation3D.setKeyframes', {
    ...look,
    duration: 1,
    stretch: true,
    tracks: [
      {
        target: 'left arm',
        property: 'rotation.x',
        keys: [
          [0, 0],
          [1, 0.5],
        ],
      },
    ],
  });
  assert.deepEqual(slow.times, [0, 0.8, 1]);
  assert.deepEqual(clip().events, [{ time: 0.5, name: 'step' }]);
  assert.match((await r.fail('animation3D.setKeyframes', { ...look, duration: 0.9 })).message, /has a key at 1 s, after its end at 0.9 s: `stretch`/);
  assert.match((await r.fail('animation3D.setKeyframes', { ...look, stretch: true, loop: true })).message, /`stretch` goes with `duration`/);
  assert.match(
    (await r.fail('animation3D.setKeyframes', { ...look, tracks: [{ target: 'tail', property: 'yaw', keys: [[0, 0]] }] })).message,
    /is called "tail"/,
  );
  await r.call('animation3D.setKeyframes', { ...look, tracks: [{ property: 'yaw', keys: [] }], loop: true });
  assert.deepEqual([(clip().tracks as JsonObject[]).length, clip().loop], [1, undefined]);
  const seen = await r.call('animation3D.preview', look);
  assert.equal(seen.closes, false, 'it ends with the arm up and starts with it down');

  await r.call('animation3D.create', { ...hero, name: 'nod', loop: false, next: 'look', poses: [{ time: 0.2, self: { degrees: [-20, 0, 0] } }] });
  assert.match((await r.fail('animation3D.create', { ...hero, name: 'nod' })).message, /already has a clip "nod"/);
  assert.match((await r.fail('animation3D.create', { ...hero, name: 'jump', next: 'land', loop: false })).message, /has no clip "land"/);
  assert.match((await r.fail('animation3D.delete', look)).message, /is needed: the character starts with it, clip "nod" goes on with it/);
  await r.call('animation3D.rename', { ...look, to: 'peek' });
  const player = () => called(r, 'Hero').components.AnimationPlayer as { clip: string; clips: Record<string, JsonObject> } | undefined;
  assert.deepEqual([player()?.clip, Object.keys(player()?.clips ?? {}), player()?.clips.nod?.next], ['peek', ['peek', 'nod'], 'peek']);
  await r.call('animation3D.delete', { ...hero, name: 'nod' });
  await r.call('animation3D.delete', { ...hero, name: 'peek' });
  assert.equal(player(), undefined, 'the player goes with its last clip');
  assert.match((await r.fail('animation3D.preview', look)).message, /has no clip "look"; it has no clips yet/);
});

test('a bone that gets another name is still found by the clips', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  await r.call('animation3D.create', {
    ...hero,
    name: 'lift',
    poses: [
      { time: 0.5, bones: { 'left arm': { degrees: [90, 0, 0] } } },
      { time: 1, bones: {} },
    ],
  });
  await r.call('entity.update', { scene: 'main', id: called(r, 'left arm').id, name: 'wing' });
  const seen = await r.call('animation3D.preview', { ...hero, name: 'lift' });
  assert.deepEqual([seen.moves, seen.missing], [['wing'], []]);
  assert.match(
    (await r.fail('entity.update', { scene: 'main', id: called(r, 'wing').id, name: 'hand' })).message,
    /something else below "Hero" is called "hand"/,
  );
  await r.call('entity.update', { scene: 'main', id: called(r, 'hand').id, name: 'claw' });
  await r.call('entity.delete', { scene: 'main', id: called(r, 'wing').id });
  assert.deepEqual((await r.call('animation3D.preview', { ...hero, name: 'lift' })).missing, ['wing'], 'what is gone is named');
});

test('a part that nothing moves gets no name with which it would be found in the place of a bone that is moved', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  await r.call('animation3D.create', { ...hero, name: 'lift', duration: 1, poses: [{ time: 0.5, bones: { 'left forearm': { degrees: [90, 0, 0] } } }] });
  const { id: hat } = await r.call('entity.create', { scene: 'main', name: 'hat', parent: hero.entity, components: { Transform3D: {} } });
  const forearm = called(r, 'left forearm').id;
  assert.match(
    (await r.fail('entity.update', { scene: 'main', id: hat as number, name: 'left forearm' })).message,
    new RegExp(`the clips of "Hero" move entity ${forearm} by the name "left forearm", and they would find this one in its place`),
  );
  await r.call('entity.update', { scene: 'main', id: hat as number, name: 'cap' });
  // A name that a clip has and nobody else is a way to give the movement back to somebody.
  await r.call('entity.delete', { scene: 'main', id: forearm });
  await r.call('entity.update', { scene: 'main', id: hat as number, name: 'left forearm' });
  assert.deepEqual((await r.call('animation3D.preview', { ...hero, name: 'lift' })).missing, []);
});

test('a movement for one bone plays over the others: nobody starts with it or goes on with it, and it knows the bone by its new name', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  await r.call('animation3D.create', { ...hero, name: 'walk' });
  const poses = [{ time: 0.5, bones: { 'left forearm': { degrees: [90, 0, 0] } } }];
  await r.call('animation3D.create', { ...hero, name: 'wave', loop: false, over: 'left arm', poses });
  const clips = () => called(r, 'Hero').components.AnimationPlayer?.clips as Record<string, { over?: string; next?: string; loop?: boolean }>;
  assert.equal(clips().wave?.over, 'left arm');
  await r.call('entity.update', { scene: 'main', id: called(r, 'left arm').id, name: 'wing' });
  assert.equal(clips().wave?.over, 'wing');
  const seen = await r.call('animation3D.preview', { ...hero, name: 'wave' });
  assert.deepEqual([seen.over, seen.missing], ['wing', []]);

  const no = async (command: string, params: JsonObject, message: RegExp) => assert.match((await r.fail(command, { ...hero, ...params })).message, message);
  await no('animation3D.setKeyframes', { name: 'walk', over: 'wing' }, /the character starts with "walk"/);
  await no('animation3D.setKeyframes', { name: 'walk', loop: false, next: 'wave' }, /"wave" plays over the others \(it moves "wing"\)/);
  await no('animation3D.setKeyframes', { name: 'wave', next: 'walk' }, /has no `next`/);
  await no('animation3D.create', { name: 'nod', over: 'head' }, /is called "head"/);
  await no('component.set', { id: hero.entity, name: 'AnimationPlayer', value: { clip: 'wave', clips: clips() as unknown as JsonObject } }, /.*/);

  await r.call('animation3D.setKeyframes', { ...hero, name: 'wave', over: null, next: 'walk' });
  assert.deepEqual([clips().wave?.over, clips().wave?.next], [undefined, 'walk']);
  await r.call('animation3D.setKeyframes', { ...hero, name: 'wave', over: 'hand' });
  assert.deepEqual([clips().wave?.over, clips().wave?.next, clips().wave?.loop], ['hand', undefined, false]);
});

test('a model can have the movements, so that many figures have them once', async (t) => {
  const { r, hero } = await heroGame(t);
  await r.call('skeleton.create', { ...hero, bones: ARM });
  const poses = [{ time: 0.5, bones: { 'left forearm': { degrees: [90, 0, 0] } } }];
  await r.call('animation3D.create', { ...hero, name: 'walk', poses });
  await r.call('animation3D.create', { ...hero, name: 'wave', loop: false, next: 'walk', poses, events: [{ time: 0.2, name: 'hello' }] });
  const copy = async (name: string) => {
    const { id } = await r.call('entity.duplicate', { scene: 'main', id: hero.entity });
    await r.call('entity.update', { scene: 'main', id, name });
    return id;
  };
  const twin = await copy('Twin');
  const other = { scene: 'main', entity: twin as number };
  await r.call('animation3D.create', { ...other, name: 'bow', poses });
  const stranger = await copy('Stranger');
  await r.call('animation3D.setKeyframes', { scene: 'main', entity: stranger, name: 'walk', duration: 2, stretch: true });

  const moves = (name: string) => called(r, name).components.AnimationPlayer as { clip: string; model?: string; clips?: Record<string, unknown> };
  const walk = async () => ({ ...(await r.call('animation3D.preview', { ...hero, name: 'walk' })), revision: 0 });
  const before = await walk();
  assert.match((await r.fail('animation3D.share', { ...hero, names: ['wave'] })).message, /"wave" goes on with "walk": share that one too/);
  const shared = await r.call('animation3D.share', hero);
  assert.deepEqual([shared.model, shared.shared, shared.figures], ['limb', ['walk', 'wave'], 3]);
  assert.deepEqual([moves('Hero').model, moves('Hero').clips, moves('Hero').clip], ['limb', undefined, 'walk']);
  assert.deepEqual([moves('Twin').model, Object.keys(moves('Twin').clips ?? {})], ['limb', ['bow']]);
  assert.deepEqual(Object.keys(moves('Stranger').clips ?? {}), ['walk'], 'what is another one stays');
  assert.deepEqual(Object.keys(asset(r, 'limb')?.moves as object), ['walk', 'wave']);
  assert.deepEqual(await walk(), before, 'nothing looks different');
  assert.deepEqual(((await r.call('skeleton.query', hero)).clips as { name: string }[]).map((c) => c.name).sort(), ['walk', 'wave']);

  // The engine plays them, and goes on with the next one.
  await r.call('runtime.run', { runner: 'trusted' }, player);
  await r.call('runtime.step', { ticks: 5 }, player);
  const now = await r.call('runtime.state', { name: 'Hero', fields: ['AnimationPlayer'], vars: false }, player);
  assert.equal((now.entities as unknown as Entity[])[0]?.components.AnimationPlayer?.clip, 'walk');

  const no = async (command: string, params: JsonObject, message: RegExp) => assert.match((await r.fail(command, { ...hero, ...params })).message, message);
  await no('animation3D.setPose', { name: 'walk', time: 0, self: {} }, /belongs to the model "limb".*animation3D\.unshare gives entity \d+ its own first/);
  await no('animation3D.delete', { name: 'walk' }, /belongs to the model "limb"/);
  await no('animation3D.share', {}, /has no movements of its own/);
  await no('animation3D.preview', { name: 'jump' }, /its clips are "walk", "wave"/);
  assert.match(
    (
      await r.fail('entity.update', {
        scene: 'main',
        id: entities(r)
          .filter((e) => e.name === 'left forearm')
          .at(-1)?.id,
        name: 'wing',
      })
    ).message,
    /the movements of the model "limb" find "left forearm" by its name, and other figures have them too/,
  );

  // One that is its own goes before that of the model, also when it goes on with one of the model.
  await r.call('animation3D.create', { ...hero, name: 'nod', loop: false, next: 'walk', poses });
  assert.deepEqual((await r.call('animation3D.unshare', { ...hero, names: ['walk'] })).own, ['walk']);
  await r.call('animation3D.setKeyframes', { ...hero, name: 'walk', duration: 1, stretch: true });
  assert.equal((await r.call('animation3D.preview', { ...hero, name: 'walk' })).duration, 1);
  assert.equal((await r.call('animation3D.preview', { ...other, name: 'walk' })).duration, 0.5);
  await no('animation3D.share', { names: ['walk'] }, /the model "limb" has another movement "walk": rename one of the two first/);
  await r.call('animation3D.delete', { ...hero, name: 'walk' });
  assert.equal((await r.call('animation3D.preview', { ...hero, name: 'walk' })).duration, 0.5, 'that of the model is there again');
  await r.call('animation3D.delete', { ...hero, name: 'nod' });
  assert.deepEqual([moves('Hero').clips, moves('Hero').model], [undefined, 'limb']);
  await r.call('animation3D.unshare', hero);
  assert.deepEqual([moves('Hero').model, Object.keys(moves('Hero').clips ?? {})], [undefined, ['walk', 'wave']]);
  await no('animation3D.unshare', {}, /has no movements of a model/);
  assert.deepEqual(await walk(), before);
});

test('a door without bones and a coin in 2D can move too', async (t) => {
  const { r } = await heroGame(t);
  const { id: door } = await r.call('entity.create', {
    scene: 'main',
    name: 'Door',
    components: { Transform3D: { position: [1, 0, 0] }, MeshRenderer: { mesh: 'limb' } },
  });
  await r.call('animation3D.create', { scene: 'main', entity: door, name: 'open', loop: false, poses: [{ time: 1, self: { degrees: [0, 90, 0] } }] });
  assert.match(
    (await r.fail('animation3D.create', { scene: 'main', entity: door, name: 'x', poses: [{ time: 1, bones: { hinge: {} } }] })).message,
    /is called "hinge"; it has no bones yet/,
  );
  const { id: coin } = await r.call('entity.create', { scene: 'main', name: 'Coin', components: { Transform2D: {} } });
  await r.call('animation3D.create', {
    scene: 'main',
    entity: coin,
    name: 'bob',
    duration: 1,
    tracks: [
      {
        property: 'position.y',
        keys: [
          [0, 0],
          [0.5, -4],
          [1, 0],
        ],
      },
    ],
  });
  assert.match((await r.fail('animation3D.preview', { scene: 'main', entity: coin, name: 'bob' })).message, /has no Transform3D/);
});
