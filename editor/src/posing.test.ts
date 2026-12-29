import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { type Clip, clipsOf, type RObject } from '@retro32/commands';
import { GameCore } from '@retro32/runtime';
import {
  changeMovement,
  deleteKeys,
  deleteMovement,
  goToKey,
  hasKey,
  keepPose,
  moveKeys,
  newMovement,
  openOf,
  ownMovement,
  putPose,
  renameMovement,
  selectedBone,
  shareMovement,
  startWith,
  togglePlay,
} from './character-edits.ts';
import { bodyOf, keysOf, type Poses, posesOf } from './character-model.ts';
import { Edits } from './edit.ts';
import { localOf3, type T3, T3_IDENTITY } from './geometry3d.ts';
import { ENTITY_PRESETS } from './presets.ts';
import { clipNames, entityOf, sceneOf, subtreeIds } from './project-view.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { toasts } from './toasts.ts';
import { EditorUi } from './ui-state.ts';
import { projectForView, type ShownPose } from './view-project.ts';

const root = new URL('../../', import.meta.url).pathname;
const wasm = readFileSync(`${root}dist/wasm/retro32_ffi.wasm`);

/** A 3D project with a ready-made body that has been added by the Add menu, and the engine's own answer to where its limbs are. */
async function rig(preset = 'person', kind: '3d' | 'hybrid' = '3d') {
  toasts.set([]);
  const { host } = await newHost(memoryLibrary(), { kind });
  await host.call('project.create', { id: 'pose-test', name: 'Pose test', kind });
  const ui = new EditorUi(host);
  const edits = new Edits(host, ui);
  const s = { host, ui, edits };
  const id = (await edits.addPreset(ENTITY_PRESETS.find((p) => p.id === preset) as (typeof ENTITY_PRESETS)[number])) as number;
  const scene = () => {
    const found = sceneOf(host.project, ui.scene);
    assert.ok(found);
    return found;
  };
  const named = (name: string): number => {
    const found = scene().entities.find((e) => e.name === name);
    assert.ok(found, name);
    return found.id;
  };
  const core = await GameCore.fromBytes(wasm);
  /** What the scene view does for every moment: the poses go to the store, as the engine has them. */
  const look = (): Poses => {
    const o = openOf(s);
    assert.ok(o?.clip && o.posing.clip !== undefined);
    const pose: ShownPose = { entity: o.body.id, clip: o.posing.clip, time: o.posing.time, playing: false };
    core.load(JSON.stringify(projectForView(host.project, undefined, ui.scene, undefined, pose)));
    const world = new Map<number, T3>();
    const reply = JSON.parse(core.scriptCall(JSON.stringify({ op: 'inspect', fields: ['Transform3D'], ids: subtreeIds(scene(), o.body.id) })));
    for (const e of reply.entities) world.set(e.id, e.components.Transform3D.world ?? { ...T3_IDENTITY, ...e.components.Transform3D });
    const poses = posesOf(o.body, o.clip, o.posing.time, world, undefined, (x) => localOf3(entityOf(scene(), x)?.components ?? {}));
    ui.posed.set({ entity: o.body.id, clip: o.posing.clip, time: o.posing.time, poses });
    return poses;
  };
  const clip = (name: string): Clip => clipsOf(entityOf(scene(), id)?.components as RObject)[name] as Clip;
  return { host, ui, edits, s, id, scene, named, look, clip, core };
}

test('animating starts with the character of what is selected and its first movement, and ends when something else is picked', async () => {
  const { ui, edits, id, named, host } = await rig();
  const box = (await edits.createEntity('Box', { Transform3D: {} })) as number;
  ui.select(named('left hand'));
  ui.pose(named('left hand'));
  assert.deepEqual(ui.posing.get(), { entity: id, clip: 'idle', time: 0, playing: false });
  assert.equal(ui.entity, named('left hand'), 'what was selected stays selected');
  ui.select(named('head'));
  assert.equal(ui.posing.get()?.entity, id, 'its bones and shapes are picked meanwhile');
  ui.setPosing({ clip: 'walk', time: 99 });
  assert.equal(ui.posing.get()?.time, bodyOf(sceneOf(host.project, ui.scene) as never, id, host.project)?.clips.walk?.duration, 'not beyond the end');
  ui.setPosing({ clip: 'nonsense' });
  assert.equal(ui.posing.get()?.clip, 'walk');
  ui.select(box);
  assert.equal(ui.posing.get(), undefined);
  // A thing without bones is animated as a whole; a camera is not.
  ui.pose(box);
  assert.deepEqual(ui.posing.get(), { entity: box, clip: undefined, time: 0, playing: false });
  ui.pose(named('Camera'));
  assert.equal(ui.posing.get(), undefined);
  // Another scene, and a character that is deleted.
  ui.pose(id, 'run');
  assert.equal(ui.posing.get()?.clip, 'run');
  await edits.createScene('Elsewhere');
  assert.equal(ui.posing.get(), undefined);
  ui.showScene('main');
  ui.pose(id);
  await edits.deleteEntity(id);
  assert.equal(ui.posing.get(), undefined);
  assert.equal(ui.entity, undefined);
});

test('painting and animating never go on at the same time', async () => {
  const { ui, edits, id } = await rig('person', 'hybrid');
  assert.equal(await edits.startPainting(), true);
  assert.ok(ui.painting.get());
  ui.pose(id);
  assert.equal(ui.painting.get(), undefined);
  assert.ok(ui.posing.get());
  await edits.startPainting();
  assert.ok(ui.painting.get());
  assert.equal(ui.posing.get(), undefined);
});

test('the pose at a moment is the one the engine shows, and values that have a key are the values of the key', async () => {
  const { ui, id, look, clip } = await rig();
  ui.pose(id, 'walk');
  const poses = look();
  const x = clip('walk').tracks.find((t) => t.target === 'left arm' && t.property === 'rotation.x')?.keys[0]?.[1] as number;
  assert.equal(poses.get('left arm')?.degrees[0], Number(((x * 180) / Math.PI).toFixed(2)));
  ui.setPosing({ time: 0.05 });
  assert.notEqual(look().get('left arm')?.degrees[0], poses.get('left arm')?.degrees[0]);
  assert.deepEqual(poses.get('head')?.scale, [1, 1, 1]);
});

test('a pose is copied to another moment, and mirrored: the second step of a walk is the first one in the mirror', async () => {
  const { ui, id, look, s, host, clip } = await rig();
  ui.pose(id, 'walk');
  const first = look();
  const half = clip('walk').duration / 2;
  const before = host.doc.revision;
  await newMovement(s, 'step');
  assert.deepEqual(ui.posing.get(), { entity: id, clip: 'step', time: 0, playing: false }, 'a new movement is opened');
  assert.equal(await putPose(s, first), true);
  await changeMovement(s, { duration: half * 2 });
  ui.setPosing({ time: half });
  assert.equal(await putPose(s, first, true), true);
  assert.equal(host.doc.revision, before + 4, 'each of them is one change');
  const second = look();
  ui.setPosing({ clip: 'walk', time: half });
  const walked = look();
  for (const name of ['left leg', 'right leg', 'left shin', 'right arm']) {
    const [a, b] = [second.get(name)?.degrees, walked.get(name)?.degrees];
    assert.ok(a && b && a.every((n, i) => Math.abs(n - (b[i] as number)) < 0.6), `${name}: ${a} is not ${b}`);
  }
});

test('keeping the pose of a moment between two keys does not change what is seen there', async () => {
  const { ui, id, look, s, clip } = await rig();
  ui.pose(id, 'walk');
  const keys = keysOf(clip('walk'));
  const time = Math.round((((keys[0] as number) + (keys[1] as number)) / 2) * 1000) / 1000;
  ui.setPosing({ time });
  const o = openOf(s);
  assert.ok(o);
  assert.equal(hasKey(o), false);
  const seen = look();
  assert.equal(await keepPose(s), true);
  assert.ok(keysOf(clip('walk')).includes(time));
  for (const [name, pose] of look()) {
    const was = seen.get(name);
    assert.ok(was && pose.degrees.every((n, i) => Math.abs(n - (was.degrees[i] as number)) < 0.02), `${name} stays where it was`);
  }
  // Only what the movement moves got a key.
  assert.equal(clip('walk').tracks.length, bodyOf(sceneOf(s.host.project, ui.scene) as never, id, s.host.project)?.clips.walk?.tracks.length);
});

test('a movement of the model is seen and played, and becomes one of its own before it is changed', async () => {
  const { ui, host, id, look, s, clip, scene } = await rig();
  ui.pose(id, 'walk');
  const seen = look();
  const all = Object.keys(openOf(s)?.body.clips ?? {});
  assert.equal(await shareMovement(s), true);
  assert.equal(clip('walk'), undefined, 'it left the figure');
  assert.deepEqual([...(openOf(s)?.body.shared ?? [])], ['walk']);
  assert.deepEqual(Object.keys(openOf(s)?.body.clips ?? {}).sort(), [...all].sort());
  assert.deepEqual(clipNames(host.project, entityOf(scene(), id), 'AnimationPlayer').sort(), [...all].sort());
  assert.deepEqual(ui.posing.get(), { entity: id, clip: 'walk', time: 0, playing: false });
  assert.deepEqual(look(), seen, 'and nothing looks different');

  const { duration } = openOf(s)?.clip as Clip;
  assert.equal(await changeMovement(s, { duration: duration * 2 }), false, 'it is not changed for all of them by accident');
  assert.equal(await ownMovement(s), true);
  assert.equal(openOf(s)?.body.shared.size, 0);
  assert.equal(await changeMovement(s, { duration: duration * 2 }), true);
  assert.equal(clip('walk').duration, duration * 2);
});

test('keys are moved, and deleted for one bone or for the whole body', async () => {
  const { ui, id, s, clip, named } = await rig();
  ui.pose(id, 'wave');
  const keys = keysOf(clip('wave'));
  const [a, b] = [keys[1] as number, Math.round(((keys[1] as number) + 0.05) * 1000) / 1000];
  assert.equal(await moveKeys(s, a, b), true);
  assert.deepEqual(
    keysOf(clip('wave')),
    [...keys.filter((k) => k !== a), b].sort((x, y) => x - y),
  );
  assert.equal(ui.posing.get()?.time, b, 'the moment that is shown goes along');
  assert.equal(await moveKeys(s, b, b), false, 'nothing to do is no change');

  const arm = [
    ...new Set(
      clip('wave')
        .tracks.filter((t) => t.keys.some(([t0]) => Math.abs(t0 - b) < 1e-6))
        .map((t) => t.target),
    ),
  ][0] as string;
  ui.select(named(arm));
  const o = openOf(s);
  assert.ok(o);
  assert.equal(selectedBone(s, o), arm);
  assert.equal(await deleteKeys(s, arm), true);
  assert.ok(!keysOf(clip('wave'), arm).includes(b));
  assert.equal(await deleteKeys(s, arm), false);
  assert.match(toasts.get().at(-1)?.text ?? '', /has no key at this moment/);
  ui.setPosing({ time: 0 });
  await deleteKeys(s);
  assert.ok(!keysOf(clip('wave')).includes(0));
});

test('movements are made, copied, renamed, made faster, told how to repeat, and deleted', async () => {
  const { ui, id, s, clip, host } = await rig();
  ui.pose(id, 'walk');
  assert.equal(await newMovement(s, 'walk-copy', clip('walk')), true);
  assert.deepEqual(clip('walk-copy'), clip('walk'));
  assert.equal(await renameMovement(s, 'Sneak along'), true);
  assert.equal(ui.posing.get()?.clip, 'sneak-along');
  ui.setPosing({ time: 0.41 });
  assert.equal(await changeMovement(s, { duration: 1.64 }), true);
  assert.equal(clip('sneak-along').duration, 1.64);
  assert.equal(ui.posing.get()?.time, 0.82, 'the same pose is shown');
  assert.equal(await changeMovement(s, { loop: false, next: 'idle' }), true);
  assert.deepEqual([clip('sneak-along').loop, clip('sneak-along').next], [false, 'idle']);
  assert.equal(await changeMovement(s, { loop: 'pingpong', next: null }), true);
  assert.deepEqual([clip('sneak-along').loop, clip('sneak-along').next], ['pingpong', undefined]);
  assert.equal(await startWith(s), true);
  assert.equal(openOf(s)?.body.first, 'sneak-along');
  assert.equal(await deleteMovement(s), false, 'the character starts with it');
  assert.match(toasts.get().at(-1)?.text ?? '', /needed/);
  ui.setPosing({ clip: 'run' });
  assert.equal(await deleteMovement(s), true);
  assert.equal(clip('run'), undefined);
  assert.equal(ui.posing.get()?.clip, 'sneak-along', 'another movement is open');
  assert.match(toasts.get().find((t) => t.text.includes('still plays it'))?.text ?? '', /^$|walker/);
  const revision = host.doc.revision;
  goToKey(s, 1);
  togglePlay(s);
  assert.equal(ui.posing.get()?.playing, true);
  togglePlay(s);
  assert.equal(ui.posing.get()?.playing, false);
  assert.equal(host.doc.revision, revision, 'looking at a movement changes nothing');
});

test('a movement that plays once starts from its beginning when it is over', async () => {
  const { ui, id, s, clip } = await rig();
  ui.pose(id, 'jump');
  ui.setPosing({ time: 99 });
  assert.equal(ui.posing.get()?.time, clip('jump').duration);
  togglePlay(s);
  assert.deepEqual([ui.posing.get()?.time, ui.posing.get()?.playing], [0, true]);
});

test('while a movement plays in the scene view, the engine goes through the same poses, and nobody falls', async () => {
  const { host, ui, id, core } = await rig('hero3d');
  const pose: ShownPose = { entity: id, clip: 'wave', time: 0.25, playing: true };
  const view = projectForView(host.project, undefined, ui.scene, undefined, pose);
  const hero = entityOf(sceneOf(view, ui.scene), id);
  assert.equal(hero?.components.CharacterController3D, undefined);
  assert.deepEqual(Object.keys(clipsOf(hero?.components as RObject)), ['wave']);
  assert.equal((clipsOf(hero?.components as RObject).wave as Clip).next, undefined, 'it does not go on with another one');
  assert.ok(entityOf(sceneOf(host.project, ui.scene), id)?.components.CharacterController3D, 'the project itself is not touched');
  core.load(JSON.stringify(view));
  const at = (name: string): number[] => {
    const e = sceneOf(host.project, ui.scene)?.entities.find((x) => x.name === name);
    const reply = JSON.parse(core.scriptCall(JSON.stringify({ op: 'inspect', fields: ['Transform3D'], ids: [e?.id] })));
    return reply.entities[0].components.Transform3D.world.position;
  };
  const steps = 30;
  for (let i = 0; i < steps; i++) core.step({ buttons: 0, move: [0, 0], look: [0, 0] });
  const played = at('right forearm');
  core.load(JSON.stringify(projectForView(host.project, undefined, ui.scene, undefined, { ...pose, time: 0.25 + steps / core.stepHz, playing: false })));
  const stood = at('right forearm');
  for (const [i, n] of played.entries()) assert.ok(Math.abs(n - (stood[i] as number)) < 2e-3, `${played} is not ${stood}`);
});
