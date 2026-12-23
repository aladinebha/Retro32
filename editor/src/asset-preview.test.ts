import assert from 'node:assert/strict';
import test from 'node:test';
import { fitScale, projectMesh, thumbCrop } from './asset-preview.ts';
import { meshOfSource } from './mesh-shapes.ts';
import { imageOfSource } from './pictures.ts';

test('the sources the engine makes are the pictures and meshes the browser shows, made once', () => {
  const hero = imageOfSource('builtin:hero');
  assert.equal(hero?.width, 128);
  assert.equal(hero?.height, 32);
  assert.equal(imageOfSource('builtin:hero'), hero, 'made once');
  assert.equal(imageOfSource('builtin:cube'), undefined, 'a mesh is not a picture');
  assert.equal(imageOfSource('builtin:nothing'), undefined);
  assert.ok(meshOfSource('builtin:cube'));
  assert.equal(meshOfSource('builtin:hero'), undefined, 'a picture is not a mesh');
  // every built-in source can be shown
  for (const source of ['hero', 'tiles', 'level', 'coin', 'flag', 'font', 'banner', 'crate', 'checker']) assert.ok(imageOfSource(`builtin:${source}`), source);
  for (const source of ['cube', 'sphere', 'cylinder', 'cone', 'capsule', 'plane', 'gem', 'disc']) assert.ok(meshOfSource(`builtin:${source}`), source);
  const tall = meshOfSource('builtin:cube', { size: [1, 3, 1] });
  assert.equal(meshOfSource('builtin:cube', { size: [1, 3, 1] }), tall, 'made once for each shape');
  assert.notEqual(tall, meshOfSource('builtin:cube'));
  assert.equal(meshOfSource('builtin:plane', { size: [1, 3, 1] }), undefined, 'a plane cannot be shaped');
});

test('a thumbnail shows the first frame of a sprite sheet and all of a texture', () => {
  const image = { width: 128, height: 32 };
  assert.deepEqual(thumbCrop('atlas', { grid: { cell: [32, 32], columns: 4, frames: 4 } }, image), { x: 0, y: 0, w: 32, h: 32 });
  assert.deepEqual(thumbCrop('atlas', { grid: { cell: [16, 8], origin: [20, 4], columns: 2, frames: 2 } }, image), { x: 20, y: 4, w: 16, h: 8 });
  assert.deepEqual(
    thumbCrop('atlas', { grid: { cell: [200, 32], columns: 1, frames: 1 } }, image),
    { x: 0, y: 0, w: 128, h: 32 },
    'a grid that does not fit shows the whole picture',
  );
  assert.deepEqual(thumbCrop('atlas', undefined, image), { x: 0, y: 0, w: 128, h: 32 });
  const grid = { cell: [8, 8] as [number, number], columns: 16, frames: 20 };
  assert.deepEqual(thumbCrop('atlas', { grid, font: { chars: ' xA' } }, image), { x: 16, y: 0, w: 8, h: 8 }, 'a sheet of letters shows its A');
  assert.deepEqual(thumbCrop('atlas', { grid, font: { chars: ' 1' } }, image), { x: 8, y: 0, w: 8, h: 8 }, 'or the first one that is not a space');
  assert.deepEqual(thumbCrop('texture', undefined, image), { x: 0, y: 0, w: 128, h: 32 });
});

test('pictures are enlarged by whole numbers and shrunk by fractions', () => {
  assert.equal(fitScale(32, 32, 48, 48), 1);
  assert.equal(fitScale(16, 16, 48, 48), 3);
  assert.equal(fitScale(16, 16, 50, 100), 3, 'the smaller side decides');
  assert.equal(fitScale(128, 32, 300, 168), 2);
  assert.equal(fitScale(128, 32, 48, 48), 0.375);
  assert.ok(fitScale(4096, 4096, 1, 1) > 0, 'never zero');
});

test('a mesh is drawn from above and the side, flat shaded, back faces left out, far to near', () => {
  const size = 100;
  const cube = projectMesh(meshOfSource('builtin:cube') ?? { vertices: new Float32Array(), indices: new Uint16Array() }, size);
  assert.equal(cube.length, 6, 'three faces of two triangles');
  for (const t of cube) {
    for (const v of t.points) assert.ok(v >= 0 && v <= size, `inside the picture: ${v}`);
    for (const c of t.rgb) assert.ok(Number.isInteger(c) && c >= 0 && c <= 255);
  }
  assert.deepEqual(
    cube.map((t) => t.depth),
    [...cube.map((t) => t.depth)].sort((a, b) => a - b),
    'the nearest is drawn last',
  );
  assert.ok(new Set(cube.map((t) => t.rgb.join())).size >= 2, 'faces turned differently are shaded differently');
  const xs = cube.flatMap((t) => [t.points[0], t.points[2], t.points[4]]);
  const ys = cube.flatMap((t) => [t.points[1], t.points[3], t.points[5]]);
  assert.ok(Math.max(...xs) - Math.min(...xs) > size * 0.5 && Math.max(...ys) - Math.min(...ys) > size * 0.5, 'it fills most of the picture');
  const gem = projectMesh(meshOfSource('builtin:gem') ?? { vertices: new Float32Array(), indices: new Uint16Array() }, size);
  assert.ok(gem.length > 0 && gem.length < 8, `some of the 8 faces face away: ${gem.length}`);
  const plane = projectMesh(meshOfSource('builtin:plane') ?? { vertices: new Float32Array(), indices: new Uint16Array() }, size);
  assert.equal(plane.length, 512, 'a plane that faces up is seen from above');
  assert.deepEqual(projectMesh({ vertices: new Float32Array(), indices: new Uint16Array() }, size), []);
});
