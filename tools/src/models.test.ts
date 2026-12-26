/** Models of a project: what the page reads, bends and refuses, held against the engine. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { bonesOfBodies, modelOf, modelProblems, type RObject } from '@retro32/commands';
import { modelFileOf } from '@retro32/importers';
import { type AssetEntry, bentCorners, bindAssets, GameCore, type ProjectFile, unpackArt } from '@retro32/runtime';
import { visualsOf3, worldTransforms3 } from '../../editor/src/geometry3d.ts';
import { meshLookup } from '../../editor/src/mesh-shapes.ts';
import { artOf } from '../../editor/src/pictures.ts';
import { sceneOf } from '../../editor/src/project-view.ts';
import { bendingArm } from '../../importers/src/samples.ts';
import { root } from './runtime-build.ts';
import { readWasm, SHIPPED_WASM } from './script-runner.ts';

const folder = `${root}tests/games/bending-arm`;
const text = readFileSync(`${folder}/project.json`, 'utf8');
const project = JSON.parse(text) as ProjectFile & RObject;
const files = new Map([['assets/arm.glb', new Uint8Array(readFileSync(`${folder}/assets/arm.glb`))]]);
const core = await GameCore.fromBytes(readWasm(SHIPPED_WASM));

/** The bones of the first scene, as the engine writes them for the renderer. */
function bonesOf(core: GameCore): Float32Array {
  const packet = core.packet(1).slice();
  const v = new DataView(packet.buffer);
  const [at, length] = [v.getUint32(56, true), v.getUint32(60, true)];
  const count = v.getUint32(at + 212, true);
  return new Float32Array(packet.buffer.slice(at + length - count * 48, at + length));
}

test('the arm of the test game is the one that is made here', () => {
  const { mesh, bones } = bendingArm();
  assert.deepEqual(Buffer.from(modelFileOf(mesh, bones, 'Arm')), Buffer.from(files.get('assets/arm.glb') as Uint8Array));
  assert.deepEqual(modelOf(files, 'assets/arm.glb').bones, bones);
});

test('the page bends a mesh where the engine has its bones', () => {
  // Turned and stretched by hand, and without the clips, which the page knows nothing of.
  const project = JSON.parse(text.replace(/"AnimationPlayer": \{[\s\S]*?\n {12}\}/g, '"Tags": ["arm"]')) as ProjectFile & RObject;
  const things = sceneOf(project, 'main')?.entities ?? [];
  Object.assign(things.find((e) => e.id === 12)?.components.Transform3D as object, { rotation: [0, 0, 0.6, 0.8], scale: [1.5, 1, 0.5] });
  core.load(JSON.stringify(project));
  const { mesh } = modelOf(files, 'assets/arm.glb');
  const scene = sceneOf(project, 'main');
  assert.ok(scene);
  const visuals = visualsOf3(scene, worldTransforms3(scene), meshLookup(project, files));
  const rows = bonesOf(core);
  assert.equal(rows.length, 4 * 12);
  for (const [k, id] of [13, 23].entries()) {
    const shown = visuals.find((v) => v.id === id)?.mesh;
    assert.ok(shown);
    assert.deepEqual(shown.at.position, [0, 0, 0], 'it is bent into the world itself, wherever the mesh is');
    // Worked out here once more, corner by corner, from what the engine says.
    const { bends, rest } = mesh.skin as { bends: Uint8Array; rest: Float32Array };
    for (let i = 0; i < bends.length / 8; i += 7)
      for (let row = 0; row < 3; row++) {
        let sum = 0;
        for (let n = 0; n < 4; n++) {
          const bone = bends[i * 8 + n] as number;
          const p = [0, 1, 2].map((a) => (mesh.vertices[i * 9 + a] as number) + (rest[bone * 16 + 12 + a] as number));
          const m = (c: number): number => rows[(k * 2 + bone) * 12 + row * 4 + c] as number;
          sum += ((bends[i * 8 + 4 + n] as number) / 255) * (m(0) * (p[0] as number) + m(1) * (p[1] as number) + m(2) * (p[2] as number) + m(3));
        }
        assert.ok(Math.abs(sum - (shown.shape.positions[i * 3 + row] as number)) < 1e-4, `entity ${id}, corner ${i}`);
      }
  }
});

test('bones are found as the engine finds them', () => {
  // Trees of a few names, with several figures in each other: the engine takes a scene exactly when every bone is there.
  let seed = 7;
  const random = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return (seed >>> 8) % n;
  };
  let taken = 0;
  for (let round = 0; round < 400; round++) {
    const entities = Array.from({ length: 4 + random(9) }, (_, i) => ({
      id: i + 1,
      name: ['Upper', 'Lower', 'Skin', 'Other'][random(4)] as string,
      ...(i > 0 && random(5) > 0 ? { parent: 1 + random(i) } : {}),
      components: {
        Transform3D: { position: [i, 0, 0] },
        ...(random(4) === 0 ? { MeshRenderer: { mesh: 'arm' } } : {}),
      } as Record<string, unknown>,
    }));
    const bent = entities.filter((e) => e.components.MeshRenderer);
    const found = bonesOfBodies(entities, (e) => (e.components.MeshRenderer ? ['Upper', 'Lower'] : undefined));
    let ok = true;
    try {
      core.load(JSON.stringify({ ...project, scenes: [{ id: 'main', name: 'Main', entities }] }));
    } catch (e) {
      assert.match(String(e), /bends with the bone/);
      ok = false;
    }
    assert.equal(ok, found.size === bent.length, JSON.stringify(entities));
    if (!ok || bent.length === 0) continue;
    taken++;
    // Each stands at another place along x, added up over what is above it.
    const x = (id: number): number => {
      const e = entities[id - 1] as (typeof entities)[number];
      return id - 1 + (e.parent === undefined ? 0 : x(e.parent));
    };
    const rows = bonesOf(core);
    const places = Array.from({ length: rows.length / 12 }, (_, i) => rows[i * 12 + 3]);
    assert.deepEqual(
      places,
      bent.flatMap((e) => (found.get(e.id) as number[]).map(x)),
    );
  }
  assert.ok(taken > 20, `${taken} scenes were taken`);
});

test('a model that is missing, damaged or another one is named, and the page shows something in its place', () => {
  assert.deepEqual(modelProblems(project, files), []);
  const asset = (project.assets as AssetEntry[])[0] as AssetEntry;
  const others = (project.assets as AssetEntry[]).slice(1);
  const damaged = new Map([['assets/arm.glb', new Uint8Array([1, 2, 3])]]);
  const renamed = { ...project, assets: [{ ...asset, joints: ['Lower', 'Upper'] }, ...others] } as unknown as typeof project;
  for (const [p, f, says] of [
    [project, new Map(), /asset "arm" \(assets\/arm\.glb\): There is no file/],
    [project, damaged, /asset "arm" \(assets\/arm\.glb\): this is not a model file/],
    [renamed, files, /asset "arm" \(assets\/arm\.glb\): the model bends with 2 bones, and the project names others/],
  ] as const) {
    assert.match(modelProblems(p, f).join('\n'), says);
    const { art, problems } = artOf(p, f);
    assert.equal(problems.length, 1);
    const model = art.models.get('assets/arm.glb');
    assert.deepEqual(model?.bones, (p.assets as AssetEntry[])[0]?.joints);
    assert.equal(model?.mesh.indices.length, 36);
    // It bends like the one that is not there, so that the scene is drawn all the same.
    assert.equal(model?.mesh.skin?.rest.length, 32);
    assert.equal(
      bentCorners(
        model.mesh,
        [0, 1].map((n) => ({ position: [n, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] })),
      ).length,
      24 * 3,
    );
  }
  const sink = { createAtlas: () => {}, createTexture: () => {}, createMesh: () => {} };
  assert.throws(() => bindAssets(sink, renamed.assets as AssetEntry[], unpackArt(files)), /asset "arm" \(assets\/arm\.glb\): the model bends with 2 bones/);
  assert.throws(() => bindAssets(sink, project.assets), /asset "arm" \(assets\/arm\.glb\): the model is not there/);
  assert.throws(() => unpackArt(damaged), /assets\/arm\.glb: this is not a model file/);
});
