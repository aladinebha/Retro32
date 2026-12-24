/** The people and animals that `character.create` makes: what is in the project afterwards, how their feet go, and how they move in a running game. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Clip, type JsonObject, keyTimes } from '@retro32/commands';
import { player, type Rig, rig } from './command-rig.ts';

type V = [number, number, number];
interface Entity {
  id: number;
  name: string;
  parent?: number;
  components: Record<string, Record<string, unknown>>;
}
const entities = (r: Rig): Entity[] => (r.doc.project.scenes as unknown as { entities: Entity[] }[])[0]?.entities ?? [];
const meshIds = (r: Rig): string[] =>
  ((r.doc.project.assets ?? []) as unknown as { id: string; kind: string }[]).filter((a) => a.kind === 'mesh').map((a) => a.id);
const entity = (r: Rig, id: number): Entity => entities(r).find((e) => e.id === id) as Entity;

async function game(t: { after(fn: () => void): void }): Promise<Rig> {
  const r = rig(t);
  await r.call('project.create', { id: 'bodies', name: 'Bodies', kind: '3d' });
  return r;
}
const make = async (r: Rig, params: JsonObject) =>
  (await r.call('character.create', { scene: 'main', ...params })) as unknown as {
    id: number;
    bones: Record<string, number>;
    clips: string[];
    meshes: string[];
    script?: string;
  };

interface PoseAt {
  time: number;
  bones: Record<string, { joint: V; end: V }>;
  bounds: { min: V; max: V };
}
async function poses(r: Rig, entity: number, name: string, times: number[], bones: string[]): Promise<PoseAt[]> {
  const all: PoseAt[] = [];
  for (let i = 0; i < times.length; i += 16)
    all.push(...((await r.call('animation3D.preview', { scene: 'main', entity, name, times: times.slice(i, i + 16), bones })).poses as unknown as PoseAt[]));
  return all;
}

test('a person and an animal are bones, shapes and clips; two of a kind share their meshes', async (t) => {
  const r = await game(t);
  const before = meshIds(r).length;
  const ann = await make(r, { kind: 'person', name: 'Ann', position: [2, 0, -3], facing: 180, height: 1.36, colors: { top: '#c03040' } });
  assert.deepEqual(ann.clips, ['idle', 'walk', 'run', 'jump', 'fall', 'wave']);
  const root = entity(r, ann.id);
  assert.deepEqual(
    [root.name, root.parent, root.components.Transform3D?.position, root.components.Transform3D?.scale],
    ['Ann', undefined, [2, 0, -3], [0.8, 0.8, 0.8]],
  );
  assert.deepEqual(Object.keys(root.components), ['Transform3D', 'AnimationPlayer'], 'nobody moves it, so it needs no box and no script');
  assert.equal(root.components.AnimationPlayer?.clip, 'idle');
  const parts = entities(r).filter((e) => e.components.MeshRenderer);
  assert.deepEqual(new Set(parts.filter((e) => /torso|sleeve/.test(e.name)).map((e) => e.components.MeshRenderer?.tint)), new Set(['#c03040']));
  assert.equal(meshIds(r).length - before, ann.meshes.length);

  const bones = (await r.call('skeleton.query', { scene: 'main', entity: ann.id })) as unknown as {
    bones: { name: string; parent?: string }[];
    bounds: { min: V; max: V };
  };
  assert.deepEqual(new Set(bones.bones.map((b) => b.name)), new Set(Object.keys(ann.bones)));
  for (const b of bones.bones.filter((x) => x.name.startsWith('left'))) assert.ok(ann.bones[b.name.replace('left', 'right')], `${b.name} has a twin`);
  assert.ok(Math.abs(bones.bounds.max[1] - bones.bounds.min[1] - 1.36) < 0.02, `as high as it was asked to be: ${JSON.stringify(bones.bounds)}`);

  const ben = await make(r, { kind: 'person' });
  assert.deepEqual([entity(r, ben.id).name, ben.meshes], ['Person', ann.meshes], 'no second set of the same meshes');
  await r.call('mesh.setGeometry', { id: 'person-head', size: [0.5, 0.39, 0.35] });
  const cat = await make(r, { kind: 'person', name: 'Cat' });
  assert.deepEqual(
    cat.meshes.filter((m) => !ann.meshes.includes(m)),
    ['person-head-2'],
    'a mesh that was changed meanwhile is not taken for the usual one',
  );

  const fox = await make(r, { kind: 'animal' });
  assert.deepEqual([entity(r, fox.id).name, fox.clips], ['Fox', ['idle', 'walk', 'run', 'jump', 'sit']]);
  assert.equal((await r.call('project.validate')).valid, true);
  await r.call('history.undo');
  assert.equal(
    entities(r).some((e) => e.name === 'Fox'),
    false,
    'one step to take it back',
  );
  assert.equal(
    meshIds(r).some((m) => m.startsWith('animal')),
    false,
  );

  assert.match(
    (await r.fail('character.create', { scene: 'main', kind: 'animal', colors: { hair: '#ffffff' } })).message,
    /an animal has no colour "hair"; it has fur, belly, dark/,
  );
});

test('the camera that the scene is seen through follows a new hero when that is asked for, and keeps what else it has', async (t) => {
  const r = await game(t);
  await r.call('component.set', { scene: 'main', entity: 1, name: 'Camera3D', value: { fovY: 45 } });
  await r.call('entity.create', { scene: 'main', name: 'Other camera', components: { Transform3D: {}, Camera3D: {} } });
  const { id } = await make(r, { kind: 'person', name: 'Hero', player: true, camera: true, height: 3.2 });
  const camera = entity(r, 1).components.Camera3D as { follow: number; fovY: number; offset: V; lookOffset: V };
  assert.deepEqual([camera.follow, camera.fovY], [id, 45]);
  // From behind (it looks to -z), and further away from somebody who is taller.
  assert.ok(camera.offset[2] > 3.2 && camera.offset[1] > 3.2 && camera.lookOffset[1] > 1 && camera.lookOffset[1] < 3.2, JSON.stringify(camera));
  assert.deepEqual(entities(r).find((e) => e.name === 'Other camera')?.components.Camera3D, {});
  await r.call('history.undo');
  assert.deepEqual(entity(r, 1).components.Camera3D, { fovY: 45 }, 'one step to take both back');

  await r.call('scene.create', { id: 'dark', name: 'Dark' });
  const none = await r.fail('character.create', { scene: 'dark', kind: 'person', camera: true });
  assert.match(none.message, /scene "dark" has no Camera3D that could follow the character: add one first/);
});

test('a creature is the least that is a character: one bone that breathes, to build on', async (t) => {
  const r = await game(t);
  const { id, bones, clips } = await make(r, { kind: 'creature', colors: { body: '#80c040' } });
  assert.deepEqual([entity(r, id).name, Object.keys(bones), clips], ['Creature', ['body'], ['idle']]);
  const body = (await r.call('skeleton.query', { scene: 'main', entity: id })) as unknown as { bounds: { min: V; max: V } };
  assert.ok(Math.abs(body.bounds.min[1]) < 0.03 && Math.abs(body.bounds.max[1] - 0.9) < 0.03, `it stands on the ground: ${JSON.stringify(body.bounds)}`);
  await r.call('skeleton.addBone', {
    scene: 'main',
    entity: id,
    name: 'left ear',
    parent: 'body',
    tip: [-0.1, 0.3, 0],
    parts: [{ mesh: 'creature-body', scale: [0.2, 0.3, 0.1] }],
  });
  await r.call('skeleton.mirror', { scene: 'main', entity: id });
  await r.call('animation3D.setPose', {
    scene: 'main',
    entity: id,
    name: 'idle',
    time: 0.9,
    bones: { 'left ear': { degrees: [0, 0, 20] }, 'right ear': { degrees: [0, 0, -20] } },
  });
  assert.equal((await r.call('project.validate')).valid, true);
});

/** Which feet each body has, and where the middle of the sole is from the joint of the bone. */
const FEET = { person: ['left foot', 'right foot'], animal: ['left front shin', 'right front shin', 'left back shin', 'right back shin'] };

test('every key of a ready-made movement can be taken hold of at the time that is stored, also after the movement was made faster', async (t) => {
  const r = await game(t);
  for (const kind of ['person', 'animal', 'creature'] as const) {
    const { id, clips } = await make(r, { kind, name: kind });
    for (const name of clips) {
      const clip = { scene: 'main', entity: id, name };
      const stored = () => (entity(r, id).components.AnimationPlayer?.clips as Record<string, Clip>)[name] as Clip;
      await r.call('animation3D.setKeyframes', { ...clip, duration: Math.round(stored().duration * 700) / 1000, stretch: true });
      const times = keyTimes(stored());
      for (const time of times.slice(1, -1)) {
        const before = JSON.stringify(stored());
        const posed = await r.call('animation3D.setPose', { ...clip, time, self: { move: [0, 0.1, 0] } });
        assert.deepEqual(keyTimes(stored()).length, times.length, `${kind} ${name} ${time}: posing at a key makes no second one, but ${posed.times}`);
        await r.call('animation3D.copyPose', { ...clip, from: time, to: time + 0.001, move: true });
        await r.call('history.undo', { steps: 2 });
        assert.equal(JSON.stringify(stored()), before);
      }
    }
  }
});

test('every movement that repeats ends as it begins, and those on the ground stay on it', async (t) => {
  const r = await game(t);
  for (const kind of ['person', 'animal'] as const) {
    const { id, clips } = await make(r, { kind });
    for (const name of clips) {
      const { duration, loop, closes, missing } = await r.call('animation3D.preview', { scene: 'main', entity: id, name });
      assert.deepEqual([missing, closes], [[], loop === true ? true : undefined], `${kind} ${name}`);
      const at = await poses(
        r,
        id,
        name,
        Array.from({ length: 32 }, (_, i) => ((duration as number) * i) / 32),
        ['hips'],
      );
      const lowest = at.map((p) => p.bounds.min[1]);
      // What is done in the air may point its toes down.
      if (name === 'jump' || name === 'fall') continue;
      assert.ok(Math.min(...lowest) > -0.03, `${kind} ${name}: ${Math.min(...lowest)} m`);
      if (name === 'idle' || name === 'walk' || name === 'sit' || name === 'wave')
        assert.ok(Math.max(...lowest) < 0.03, `${kind} ${name} stays on the ground: ${Math.max(...lowest)} m`);
      if (name === 'run') assert.ok(Math.max(...lowest) > 0.03, `${kind}: a run has a moment in the air: ${Math.max(...lowest)} m`);
    }
  }
});

test('a foot on the ground goes back as fast as the body goes forward, so it does not slide', async (t) => {
  const r = await game(t);
  for (const kind of ['person', 'animal'] as const) {
    const { id, clips } = await make(r, { kind, player: true });
    assert.ok(clips.includes('walk') && clips.includes('run'));
    const { walkSpeed, runSpeed } = (entity(r, id).components.Script as { props: { walkSpeed: number; runSpeed: number } }).props;
    for (const [name, speed] of [
      ['walk', walkSpeed],
      ['run', runSpeed],
    ] as const) {
      const { duration } = (await r.call('animation3D.preview', { scene: 'main', entity: id, name, samples: 1 })) as { duration: number };
      const steps = 64;
      const at = await poses(
        r,
        id,
        name,
        Array.from({ length: steps }, (_, i) => (duration * i) / steps),
        FEET[kind],
      );
      for (const foot of FEET[kind]) {
        const where = at.map((p) => (kind === 'person' ? p.bones[foot]?.joint : p.bones[foot]?.end) as V);
        const z = (i: number): number => (where[i % steps] as V)[2];
        // A foot goes back while it is on the ground, and forward while it is lifted. Of the time on the ground, the middle half counts: then it stands.
        const down = Array.from({ length: steps }, (_, i) => i).find((i) => z(i) <= z(i + steps - 1) && z(i + 1) > z(i)) ?? 0;
        let up = down;
        while (z(up + 1) > z(up)) up++;
        const [from, to] = [Math.round(down + (up - down) / 4), Math.round(up - (up - down) / 4)];
        const back = ((z(to) - z(from)) * steps) / ((to - from) * duration);
        assert.ok(
          // The feet of a run are down so shortly that nobody sees them slip a little.
          Math.abs(back - speed) < speed * (name === 'walk' ? 0.1 : 0.2),
          `${kind} ${name}: ${foot} goes back at ${back.toFixed(2)} m/s, the body forward at ${speed}`,
        );
        const share = (up - down) / steps;
        assert.ok(name === 'walk' ? share > 0.55 : share < 0.5, `${kind} ${name}: ${foot} is on the ground for ${share} of the time`);
        const height = (i: number): number => (where[i % steps] as V)[1];
        const standing = Math.max(height(from), height(to));
        assert.ok(Math.max(...where.map((p) => p[1])) > standing + 0.05, `${kind} ${name}: ${foot} is lifted on its way forward`);
      }
    }
  }
});

test('a character that the player moves shows what it does: stand, walk, run, jump, fall', async (t) => {
  const r = await game(t);
  await r.call('entity.create', {
    scene: 'main',
    name: 'Ground',
    components: { Transform3D: { position: [0, -0.5, 0] }, Collider3D: { shape: 'box', size: [200, 1, 200] } },
  });
  const hero = await make(r, { kind: 'person', name: 'Hero', player: true });
  const fox = await make(r, { kind: 'animal', player: true, position: [4, 0, 0] });
  assert.deepEqual([hero.script, fox.script], ['scripts/walker.ts', 'scripts/walker.ts'], 'one script for both');
  assert.deepEqual((await r.call('script.validate')).diagnostics, []);
  await r.call('runtime.run', { runner: 'trusted' }, player);
  const state = async (name: string) => {
    const s = await r.call('runtime.state', { name, fields: ['AnimationPlayer', 'CharacterController3D', 'Transform3D'], vars: false }, player);
    const c = ((s.entities as unknown as Entity[])[0] as Entity).components;
    return {
      clip: c.AnimationPlayer?.clip,
      speed: c.AnimationPlayer?.speed as number,
      up: c.CharacterController3D?.velocityY,
      at: c.Transform3D?.position as V,
    };
  };
  const both = async () => [(await state('Hero')).clip, (await state('Fox')).clip];
  await r.call('runtime.step', { ticks: 20 }, player);
  assert.deepEqual(await both(), ['idle', 'idle']);
  await r.call('runtime.step', { ticks: 60, move: [0, 45] }, player);
  assert.deepEqual(await both(), ['walk', 'walk'], 'the stick is only pushed a little');
  await r.call('runtime.step', { ticks: 60, move: [0, 127] }, player);
  const running = await state('Hero');
  assert.deepEqual([await both(), running.speed], [['run', 'run'], 1]);
  assert.ok(running.at[2] < -4, `it ran to -z: ${running.at}`);
  await r.call('runtime.step', { ticks: 6, buttons: ['jump'] }, player);
  assert.deepEqual(await both(), ['jump', 'jump']);
  await r.call('runtime.step', { ticks: 16 }, player);
  assert.deepEqual(await both(), ['fall', 'jump'], 'an animal has no movement for falling');
  await r.call('runtime.step', { ticks: 60 }, player);
  assert.deepEqual(await both(), ['idle', 'idle']);
});
