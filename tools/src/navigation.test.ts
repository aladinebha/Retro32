import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cmdNavigation, staleScenes } from './headless/navigation-cli.ts';
import { bake, type NavScene, outOfDate, solids } from './navigation.ts';
import { IDLE, type MiniOptions, scripted, startMini } from './script-test-kit.ts';

const box = (id: number, name: string, position: number[], size: number[], more: Record<string, unknown> = {}) => ({
  id,
  name,
  components: { Transform3D: { position }, Collider3D: { shape: 'box', size }, ...more },
});
/** A yard of twenty by twenty metres with a long wall in the middle that is open at its right end. */
const yard = (...more: ReturnType<typeof box>[]): NavScene => ({
  id: 'main',
  entities: [box(1, 'Floor', [0, -0.5, 0], [20, 1, 20]), box(2, 'Wall', [-2, 1.5, 0], [16, 3, 1]), ...more],
});

test('Recast finds the ground, keeps away from the wall and leaves out what is inside of it', async () => {
  const n = await bake(yard());
  assert.ok(n.polygons.length > 0 && n.polygons.every((p) => p.length >= 3 && p.length <= 6));
  for (let i = 0; i < n.vertices.length; i += 3) {
    const [x, y, z] = n.vertices.slice(i, i + 3) as [number, number, number];
    if (y > 1) continue; // the top of the wall, on which one could walk, too
    assert.ok(Math.abs(x) < 9.8 && Math.abs(z) < 9.8, `${x} ${z} is at the edge`);
    assert.ok(!(x < 6.2 && Math.abs(z) < 0.7), `${x} ${z} is too near to the wall`);
  }
});

test('what moves is no wall, and a moved wall makes the surface out of date', async () => {
  const tram = box(3, 'Tram', [0, 1, 5], [4, 2, 2], { Tags: ['moves'] });
  const guard = box(4, 'Guard', [0, 1, -5], [0.6, 1.8, 0.6], { CharacterController3D: {} });
  const door = box(5, 'Door', [0, 1, -8], [2, 2, 1]);
  (door.components.Collider3D as Record<string, unknown>).trigger = true;
  const scene = yard(tram, guard, door);
  assert.equal(solids(scene).length, 2);
  scene.navigation = await bake(scene);
  assert.equal(outOfDate(scene), false);
  (scene.entities[1]?.components.Transform3D as { position: number[] }).position = [2, 1.5, 0];
  assert.equal(outOfDate(scene), true);
});

test('a wall that hangs on something turned and scaled stands where the engine puts it', () => {
  const s = Math.SQRT1_2;
  const scene: NavScene = {
    id: 'main',
    entities: [
      { id: 1, name: 'House', components: { Transform3D: { position: [10, 0, 0], rotation: [0, s, 0, s], scale: [2, 2, 2] } } },
      { ...box(2, 'Wall', [0, 1, 3], [1, 2, 4]), parent: 1 },
    ],
  };
  const [b] = solids(scene);
  assert.deepEqual(
    [...(b?.low ?? []), ...(b?.high ?? [])].map((v) => Math.round(v * 100) / 100),
    [15.5, 1, -2, 16.5, 3, 2],
  );
});

test('a script gets the way round the wall, and walks it', async () => {
  const seeker = `
    import { Behavior, log, physics, world } from 'retro32';
    export default class Seeker extends Behavior {
      onStart() {
        const way = physics.path3D({ x: -6, y: 0, z: -4 }, { x: -6, y: 0, z: 4 });
        if (!way) throw new Error('no way');
        log.info(way.reaches + ' ' + way.points.length);
        for (const p of way.points) log.info([p.x, p.z].map((v) => Math.round(v)).join(' '));
        log.info(String(physics.path3D({ x: 60, y: 0, z: 0 }, { x: 0, y: 0, z: 4 })));
        log.info(String(physics.path3D({ x: 0, y: 0, z: 4 }, { x: 60, y: 0, z: 4 })?.reaches));
      }
    }
  `;
  const scene = yard();
  const navigation = await bake(scene);
  const me = scripted(9, 'Seeker', 'seeker');
  me.components = { Transform3D: {}, Script: { script: 'seeker' } };
  const project = { in3d: {}, scenes: [{ id: 'main', name: 'Main', navigation, entities: [...scene.entities, me] }] } as unknown as MiniOptions;
  const game = await startMini({ seeker }, project);
  const r = game.sim.frame([IDLE], undefined);
  assert.deepEqual(
    r.logs.map((l) => l.text),
    ['true 4', '-6 -4', '6 -1', '6 1', '-6 4', 'undefined', 'false'],
  );
});

test('`retro32 navigation` writes it into the scene, takes what it was baked for from there the next time, and says what is wrong', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'retro32-nav-'));
  t.after(() => rmSync(dir, { recursive: true }));
  mkdirSync(join(dir, 'scenes'));
  writeFileSync(join(dir, 'project.json'), '{}');
  const file = join(dir, 'scenes', 'main.json');
  const read = (): NavScene => JSON.parse(readFileSync(file, 'utf8')) as NavScene;
  writeFileSync(file, JSON.stringify(yard()));
  let said = '';
  const io = { stdout: (x: string) => (said += x), stderr: () => undefined } as unknown as Parameters<typeof cmdNavigation>[0];
  await assert.rejects(cmdNavigation(io, dir, {}), /no scene has a navigation yet; name one with --scene/);
  await assert.rejects(cmdNavigation(io, dir, { scene: ['moon'] }), /there is no scenes\/moon\.json/);
  await assert.rejects(cmdNavigation(io, dir, { scene: ['main'], radius: 'wide' }), /--radius must be a number of metres/);
  await assert.rejects(cmdNavigation(io, dir, { scene: ['main'], area: '1,1,0,0' }), /--area must be x,z,x,z/);
  assert.equal(await cmdNavigation(io, dir, { scene: ['main'], radius: '0.6', area: '-10,-10,10,0' }), 0);
  assert.match(said, /scene "main": \d+ pieces, \d+ corners/);
  assert.deepEqual([read().navigation?.radius, read().navigation?.area], [0.6, [-10, -10, 10, 0]]);
  assert.deepEqual(staleScenes(dir), []);
  const moved = read();
  (moved.entities[1]?.components.Transform3D as { position: number[] }).position = [2, 1.5, -3];
  writeFileSync(file, JSON.stringify(moved));
  assert.deepEqual(staleScenes(dir), ['main']);
  await cmdNavigation(io, dir, {});
  assert.deepEqual([staleScenes(dir), read().navigation?.radius], [[], 0.6]);
});
