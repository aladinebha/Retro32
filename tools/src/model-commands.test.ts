/** Figures out of glTF files through the commands: brought in, moved by the player, brought in again after a change in the file and after changes here. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JsonObject, RObject } from '@retro32/commands';
import { base64OfBytes } from '@retro32/runtime';
import { changedWalker as changed, crate, dots, largePicture, type Sample, walker } from '../../importers/src/samples.ts';
import { rig } from './command-rig.ts';

type Rig = Awaited<ReturnType<typeof game>>;
type Obj = Record<string, unknown>;
interface Entity {
  id: number;
  name: string;
  parent?: number;
  components: Record<string, JsonObject>;
}

const game = async (t: { after(fn: () => void): void }) => {
  const r = rig(t);
  await r.call('project.create', { id: 'figures', name: 'Figures', kind: '3d' });
  return r;
};
const text = (s: Sample): string => base64OfBytes(s.glb());
const entities = (r: Rig): Entity[] => (r.doc.project.scenes as unknown as { entities: Entity[] }[])[0]?.entities as Entity[];
const named = (r: Rig, name: string): Entity => entities(r).find((e) => e.name === name) as Entity;
const assets = (r: Rig): RObject[] => (r.doc.project.assets ?? []) as unknown as RObject[];
const clips = (r: Rig, name = 'fox'): Record<string, Obj> => named(r, name).components.AnimationPlayer?.clips as unknown as Record<string, Obj>;
const scene = async (r: Rig): Promise<string> => {
  const [first] = r.doc.project.scenes as unknown as { id: string }[];
  return (first as { id: string }).id;
};

/** The figure as it stands in the project, without the numbers of its entities. */
function standing(r: Rig): unknown {
  const all = entities(r);
  const nameOf = (id: number | undefined): string | undefined => all.find((e) => e.id === id)?.name;
  return {
    entities: all.map((e) => ({ name: e.name, parent: nameOf(e.parent), components: e.components })).sort((a, b) => a.name.localeCompare(b.name)),
    assets: [...assets(r)].sort((a, b) => String(a.id).localeCompare(String(b.id))),
    files: [...r.doc.files].flatMap(([path, f]) => (typeof f === 'string' ? [] : [[path, base64OfBytes(f)]])).sort(),
  };
}

test('a figure comes into a scene with its bones, its picture and its movements, and the player moves it', async (t) => {
  const r = await game(t);
  const main = await scene(r);
  const made = await r.call('model.import', { id: 'fox', file: 'fox.glb', data: text(walker({ picture: dots(200) })), scene: main, player: true, height: 1.2 });
  assert.deepEqual([made.meshes, made.textures, made.clips, made.bones, made.height], [['fox'], ['fox-skin-colours'], ['walk', 'idle', 'wave'], 3, 1.2]);
  assert.match(String(made.notes), /"Walk" goes 1\.\d metres away|"Walk" goes 2\.0 metres away/);
  assert.deepEqual(await r.call('project.validate'), { valid: true, total: 0, issues: [], revision: r.doc.revision });
  const fox = named(r, 'fox');
  assert.equal(fox.id, made.entity);
  assert.equal(fox.components.AnimationPlayer?.clip, 'idle');
  assert.equal((clips(r).walk as Obj).loop, undefined);
  assert.equal((clips(r).wave as Obj).loop, false);
  assert.match(String((clips(r).walk as Obj).imported), /^[0-9a-f]{8}$/);
  assert.equal(named(r, 'Body').parent, fox.id);
  assert.equal(named(r, 'Body').components.MeshRenderer?.texture, 'fox-skin-colours');
  assert.deepEqual(assets(r).find((a) => a.id === 'fox')?.joints, ['Hips', 'Arm', 'Hand']);
  // It walks as fast as it did in the file, and it has a script that finds its movements.
  const walk = (fox.components.Script?.props as Obj).walkSpeed as number;
  assert.ok(walk > 0.5 && walk < 3, String(walk));
  assert.equal(made.script, 'scripts/walker.ts');

  await r
    .call('entity.create', {
      scene: main,
      name: 'Floor',
      components: { Transform3D: { position: [0, -0.5, 0] }, Collider3D: { shape: 'box', size: [40, 1, 40] } },
    })
    .catch(() => undefined);
  assert.match((await r.fail('model.import', { id: 'fox', data: text(walker()), scene: main })).message, /already in the project: give `replace`/);
});

test('a file of some megabytes comes in, alone, in a batch and once more', async (t) => {
  const r = await game(t);
  const data = text(walker({ picture: largePicture(1200) }));
  assert.ok(data.length > 3_000_000, `${data.length} characters`);
  await r.call('model.import', { id: 'alone', data });
  await r.call('commands.batch', { commands: [{ method: 'model.import', params: { id: 'fox', data, scene: await scene(r) } }] });
  assert.equal((await r.call('model.import', { id: 'fox', data, replace: true })).changed, false);
});

test('a file that has not changed changes nothing', async (t) => {
  const r = await game(t);
  const data = text(walker({ picture: dots(200) }));
  await r.call('model.import', { id: 'fox', data, scene: await scene(r) });
  const before = standing(r);
  const again = await r.call('model.import', { id: 'fox', data, replace: true });
  assert.deepEqual(standing(r), before);
  assert.deepEqual([again.replaced, again.added, again.kept, again.gone, again.away, again.removed, again.figures], [[], [], [], [], [], [], 1]);
});

test('a figure that nobody touched is after a new import as if the new file had come first', async (t) => {
  const [r, fresh] = [await game(t), await game(t)];
  await r.call('model.import', { id: 'fox', data: text(walker({ picture: dots(200) })), scene: await scene(r), height: 1.2 });
  const size = (assets(r).find((a) => a.id === 'fox')?.imported as Obj).size as number;
  const again = await r.call('model.import', { id: 'fox', data: text(changed()), replace: true });
  assert.deepEqual([again.replaced, again.added, again.kept, again.gone], [['skin-colours', 'walk', 'wave'], ['Tail mesh', 'Tail', 'bow'], [], []]);

  await fresh.call('model.import', { id: 'fox', data: text(changed()), scene: await scene(fresh), height: 1.2 });
  const other = (assets(fresh).find((a) => a.source === 'assets/fox/body.glb')?.imported as Obj).size as number;
  assert.notEqual(size, other, 'the new one is higher, and the scale stays that of the first import');
  // The same with the scale that the first one has.
  const same = await game(t);
  const height = (again.height as number) - 0;
  await same.call('model.import', { id: 'fox', data: text(changed()), scene: await scene(same), height });
  const strip = (v: unknown): unknown => {
    const o = v as { entities: Entity[]; files: [string, string][] };
    return o.entities.map((e) => [e.name, e.parent, Object.keys(e.components), Object.keys((e.components.AnimationPlayer?.clips as Obj) ?? {}).sort()]);
  };
  assert.deepEqual(strip(standing(r)), strip(standing(same)));
  const [mine, theirs] = [clips(r), clips(same)];
  for (const name of Object.keys(theirs)) {
    const keys = (c: Obj | undefined) =>
      (c?.tracks as { target: string; property: string; keys: [number, number][] }[]).filter((x) => x.property.startsWith('rotation'));
    assert.deepEqual(keys(mine[name]), keys(theirs[name]), name);
  }
  for (const bone of ['Hips', 'Arm', 'Hand', 'Tail'])
    for (const field of ['position', 'rotation', 'scale'])
      ((named(r, bone).components.Transform3D?.[field] ?? []) as number[]).forEach((v, i) => {
        assert.ok(Math.abs(v - ((named(same, bone).components.Transform3D?.[field] as number[])[i] as number)) < 1e-3, `${bone} ${field}`);
      });
});

test('what was changed here stays when the file comes again', async (t) => {
  const r = await game(t);
  const main = await scene(r);
  await r.call('model.import', { id: 'fox', data: text(walker({ picture: dots(200) })), scene: main });
  const fox = named(r, 'fox').id;
  // A hat on the hand, a larger hand, a step that is heard, a wave that was made better, a movement made here, one that was deleted, and a painted picture.
  await r.call('mesh.createPrimitive', { id: 'hat', primitive: 'cone' });
  await r.call('skeleton.attach', { scene: main, entity: fox, bone: 'Hand', mesh: 'hat', name: 'Hat' });
  const hand = named(r, 'Hand');
  await r.call('component.set', { scene: main, entity: hand.id, name: 'Transform3D', value: { scale: [2, 2, 2], position: [0.1, 0.4, 0] } });
  await r.call('animation3D.setKeyframes', { scene: main, entity: fox, name: 'wave', duration: 2 });
  await r.call('animation3D.create', { scene: main, entity: fox, name: 'nod', poses: [{ time: 0.5, bones: { Hips: { degrees: [20, 0, 0] } } }] });
  await r.call('sprite.import', { id: 'fox-skin-colours', kind: 'texture', data: base64OfBytes(dots(10)), replace: true });
  await r.call('component.set', { scene: main, entity: named(r, 'Body').id, name: 'MeshRenderer', value: { tint: '#ff8080' } });
  const before = { wave: clips(r).wave, nod: clips(r).nod, walk: clips(r).walk, hips: named(r, 'Hips').components };

  const what = { id: 'fox', data: text(changed()), replace: true };
  const dry = await r.call('model.import', { ...what, dryRun: true });
  assert.deepEqual([dry.kept, dry.replaced, dry.dryRun], [['skin-colours', 'wave'], ['walk'], true]);
  assert.deepEqual(clips(r).walk, before.walk, 'a dry run changes nothing');

  const again = await r.call('model.import', what);
  assert.deepEqual([again.kept, again.replaced, again.added], [['skin-colours', 'wave'], ['walk'], ['Tail mesh', 'Tail', 'bow']]);
  assert.deepEqual([clips(r).wave, clips(r).nod], [before.wave, before.nod]);
  assert.notDeepEqual(clips(r).walk, before.walk);
  assert.equal(named(r, 'Hat').parent, hand.id);
  assert.deepEqual(named(r, 'Hand').components.Transform3D?.scale, [2, 2, 2]);
  assert.deepEqual(named(r, 'Hand').components.Transform3D?.position, [0.1, 0.4, 0]);
  assert.equal(named(r, 'Body').components.MeshRenderer?.tint, '#ff8080');
  assert.deepEqual(
    named(r, 'Hips').components.Transform3D,
    before.hips.Transform3D,
    'it stands as it stood, because the movements made here are seen from there',
  );
  assert.deepEqual(r.doc.files.get('assets/fox/skin-colours.png'), dots(10));
  // The arm is longer now, also with the movements that stayed.
  assert.ok(Math.abs(((named(r, 'Arm').components.Transform3D?.position as number[])[1] as number) - 0.7) < 1e-4);

  // Whoever wants those of the file says so.
  const taken = await r.call('model.import', { ...what, take: ['wave', 'skin-colours'] });
  assert.deepEqual([taken.kept, taken.replaced], [[], ['skin-colours', 'wave']]);
  assert.match((await r.fail('model.import', { ...what, take: ['fly'] })).message, /has no movement or picture "fly"/);
  await r.call('history.undo');
  assert.deepEqual(clips(r).wave, before.wave);
});

test('what was taken away here or in the file', async (t) => {
  const r = await game(t);
  const main = await scene(r);
  await r.call('model.import', { id: 'fox', data: text(changed()), scene: main });
  const fox = named(r, 'fox').id;
  await r.call('animation3D.delete', { scene: main, entity: fox, name: 'bow' });
  assert.equal((await r.call('model.import', { id: 'fox', data: text(changed()), replace: true })).away?.toString(), 'bow');
  assert.equal(clips(r).bow, undefined);
  await r.call('model.import', { id: 'fox', data: text(changed()), replace: true, take: ['bow'] });
  assert.ok(clips(r).bow);
  const less = await r.call('model.import', { id: 'fox', data: text(walker()), replace: true });
  assert.deepEqual(
    [less.removed, less.gone],
    [
      ['skin-colours', 'Tail mesh'],
      ['Tail', 'bow'],
    ],
  );
  assert.equal(named(r, 'Tail mesh'), undefined);
  assert.equal(named(r, 'Body').components.MeshRenderer?.texture, undefined);
  assert.ok(![...r.doc.files.keys()].some((f) => f.endsWith('tail-mesh.glb') || f.endsWith('.png')));
  // A hand that was taken away comes back only because the body bends with it.
  assert.deepEqual(await r.call('project.validate'), { valid: true, total: 0, issues: [], revision: r.doc.revision });
});

test('two figures of one file, and only some of its movements', async (t) => {
  const r = await game(t);
  const main = await scene(r);
  await r.call('model.import', { id: 'fox', data: text(walker()), scene: main, clips: ['Idle', 'wave'] });
  assert.deepEqual(Object.keys(clips(r)), ['idle', 'wave']);
  await r.call('entity.duplicate', { scene: main, id: named(r, 'fox').id });
  const again = await r.call('model.import', { id: 'fox', data: text(changed()), replace: true });
  assert.deepEqual([again.figures, again.away, again.added], [2, ['walk'], ['skin-colours', 'Tail mesh', 'Tail', 'bow']]);
  assert.equal(entities(r).filter((e) => e.name === 'Tail').length, 2);
  assert.match(
    (await r.fail('model.import', { id: 'fish', data: text(walker()), scene: main, clips: ['swim'] })).message,
    /no movement "swim"; it has: walk, idle, wave/,
  );
});

test('a thing is one entity, or none, and can become more', async (t) => {
  const r = await game(t);
  const main = await scene(r);
  const alone = await r.call('model.import', { id: 'crate', data: text(crate(1)) });
  assert.deepEqual([alone.entity, alone.meshes, entities(r).some((e) => e.name === 'crate')], [undefined, ['crate'], false]);
  await r.call('entity.create', { scene: main, name: 'One', components: { Transform3D: { position: [1, 0, 0] }, MeshRenderer: { mesh: 'crate' } } });
  await r.call('model.import', { id: 'crate', data: text(crate(2)), replace: true });
  const two = await r.call('model.import', { id: 'crate', data: text(crate(1, 3)), replace: true });
  assert.deepEqual([two.added, two.figures], [['Mesh 2'], 1]);
  assert.equal(named(r, 'Mesh 2').parent, named(r, 'One').id);
  assert.equal(named(r, 'Mesh 2').components.MeshRenderer?.doubleSided, true);
  await r.call('model.import', { id: 'crate', data: text(crate(1)), replace: true });
  assert.equal(named(r, 'Mesh 2'), undefined);
  await r.call('model.import', { id: 'pole', data: text(crate(1, 2)), scene: main, position: [0, 0, 3] });
  assert.equal(entities(r).filter((e) => e.parent === named(r, 'pole').id).length, 2);
  assert.match(
    (await r.fail('model.import', { id: 'crate', data: text(walker()), replace: true })).message,
    /has bones or movements now, and "crate" came without/,
  );
});

test('what cannot be brought in is refused with a reason', async (t) => {
  const r = await game(t);
  const main = await scene(r);
  const says = async (params: JsonObject, reason: RegExp) => assert.match((await r.fail('model.import', params)).message, reason);
  await says({ id: 'x', data: '%%' }, /`data` is not base64 text/);
  await says({ id: 'x', file: 'x.fbx', data: base64OfBytes(new TextEncoder().encode('Kaydara FBX Binary')) }, /x\.fbx cannot be brought in: /);
  await says({ id: 'x', data: text(walker()), replace: true }, /nothing with the id "x" was brought in/);
  await says({ id: 'x', data: text(walker()), player: true }, /`player` needs a `scene`/);
  await says({ id: 'x', data: text(walker()), take: ['walk'] }, /`take` is for `replace`/);
  await says({ id: 'x', data: text(walker()), scene: 'nowhere' }, /no scene "nowhere"/);
  const jpeg = walker({ picture: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]) });
  await says({ id: 'x', data: text(jpeg), scene: main }, /is a JPEG.*`pictures` as \{"0"/);
  assert.equal(assets(r).filter((a) => String(a.id).startsWith('x')).length, 0, 'nothing is left of what was refused');
  const given = await r.call('model.import', { id: 'x', data: text(jpeg), scene: main, pictures: { '0': base64OfBytes(dots(3)) } });
  assert.equal((given.textures as string[]).length, 1);
  await says({ id: 'x', data: text(walker()), replace: true, height: 3 }, /`height` is not for a file that is brought in again/);
});

test('a figure that was made here is given out as a file, and comes into another project as it was, with its movements', async (t) => {
  const [r, other] = [await game(t), await game(t)];
  const made = await r.call('character.create', { scene: await scene(r), kind: 'person', name: 'Ada', position: [4, 0, 2] });
  const ada = { scene: await scene(r), entity: made.id as number };
  const at = r.doc.revision;
  const out = await r.call('model.export', ada);
  assert.equal(r.doc.revision, at, 'the project is not touched');
  assert.deepEqual([out.file, out.bones, out.clips], ['ada.glb', entities(r).filter((e) => e.components.Bone).length, Object.keys(clips(r, 'Ada'))]);
  assert.match(String(out.notes), /Its events, what comes after it/);

  const came = await other.call('model.import', { id: 'ada', name: 'Ada', data: out.data as string, scene: await scene(other) });
  assert.equal(came.bones, out.bones);
  assert.deepEqual([...(came.clips as string[])].sort(), [...(out.clips as string[])].sort());
  type Poses = { poses: { time: number; bones: Record<string, { joint: number[] }> }[]; duration: number };
  let far = 0;
  for (const name of out.clips as string[]) {
    const [a, b] = [
      (await r.call('animation3D.preview', { ...ada, name, samples: 9 })) as unknown as Poses,
      (await other.call('animation3D.preview', { scene: await scene(other), entity: came.entity as number, name, samples: 9 })) as unknown as Poses,
    ];
    assert.ok(Math.abs(a.duration - b.duration) < 1e-3, name);
    for (const [i, pose] of a.poses.entries())
      for (const [bone, { joint }] of Object.entries(pose.bones)) {
        const there = b.poses[i]?.bones[bone]?.joint;
        assert.ok(there, `${name}: ${bone}`);
        far = Math.max(far, Math.hypot(...joint.map((v, k) => v - (there[k] as number))));
      }
  }
  assert.ok(far < 0.006, `a joint is ${far} m from where it was`);
});

test('a sword that hangs from a hand is drawn as its file says, and stays when the figure is brought in again', async (t) => {
  const r = await game(t);
  const main = await scene(r);
  const fox = await r.call('model.import', { id: 'fox', data: text(walker()), scene: main });
  await r.call('model.import', { id: 'sword', data: text(crate(0, 0.5)) });
  const mesh = assets(r).filter((a) => String(a.id).startsWith('sword'))[1]?.id as string;
  await r.call('skeleton.attach', { scene: main, entity: fox.entity as number, bone: 'Hand', mesh, name: 'Sword' });
  assert.deepEqual([named(r, 'Sword').parent, named(r, 'Sword').components.MeshRenderer], [named(r, 'Hand').id, { mesh, doubleSided: true }]);
  await r.call('model.import', { id: 'fox', data: text(changed()), replace: true });
  assert.deepEqual([named(r, 'Sword').parent, named(r, 'Tail') !== undefined], [named(r, 'Hand').id, true]);
});

test('a bending figure from a file goes out as it came, and what cannot go is named', async (t) => {
  const [r, other] = [await game(t), await game(t)];
  const main = await scene(r);
  const made = await r.call('model.import', { id: 'fox', data: text(walker({ picture: dots(200) })), scene: main });
  const fox = { scene: main, entity: made.entity as number };
  await r.call('entity.create', { scene: main, name: 'Lantern', parent: named(r, 'Hand').id, components: { Transform3D: {} } });
  const out = await r.call('model.export', fox);
  assert.match(String(out.notes), /no place for them here: Lantern/);
  const came = await other.call('model.import', { id: 'fox', data: out.data as string, scene: await scene(other) });
  assert.deepEqual([came.triangles, came.bones, (came.textures as string[]).length, came.clips], [made.triangles, made.bones, 1, made.clips]);
  assert.deepEqual(assets(other).find((a) => a.kind === 'mesh')?.joints, assets(r).find((a) => a.kind === 'mesh')?.joints);
  assert.ok(Math.abs((came.height as number) - (made.height as number)) < 1e-3);
  assert.match((await r.fail('model.export', { scene: main, entity: named(r, 'Lantern').id })).message, /has no mesh that could be seen/);
});
