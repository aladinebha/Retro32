import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figureOf, openGltf, posedCorners } from '@retro32/importers';
import { box, Sample } from '../../importers/src/samples.ts';
import { drawFigure } from './figure-view.ts';

/** Two boxes behind each other: a small red one at +z, where a figure of glTF looks to, and a large blue one. */
function two() {
  const s = new Sample();
  const part = (min: number[], max: number[], color: number[]): void => {
    const b = box(min, max);
    s.json.materials = [...((s.json.materials as object[]) ?? []), { pbrMetallicRoughness: { baseColorFactor: [...color, 1] } }];
    s.json.meshes.push({
      primitives: [
        {
          attributes: { POSITION: s.floats(b.places, 'VEC3'), NORMAL: s.floats(b.normals, 'VEC3') },
          indices: s.list(new Uint16Array(b.order), 'SCALAR'),
          material: s.json.meshes.length,
        },
      ],
    });
    s.json.nodes.push({ mesh: s.json.meshes.length - 1 });
  };
  part([-0.2, 0.4, 0.5], [0.2, 0.8, 0.7], [1, 0, 0]);
  part([-0.5, 0, -0.5], [0.5, 1, 0.5], [0, 0, 1]);
  s.json.scenes = [{ nodes: [0, 1] }] as never;
  return figureOf(openGltf(s.glb()), { turn: true });
}

test('a figure is seen from its front, what is nearer hides what is behind, and the rest stays clear', () => {
  const figure = two();
  const look = { width: 80, height: 60, box: figure.box, tilt: 0 };
  const at = (yaw: number, x: number, y: number): number[] => {
    const { data } = drawFigure(figure, posedCorners(figure, undefined, 0), [], { ...look, yaw });
    return [...data.subarray((y * 80 + x) * 4, (y * 80 + x) * 4 + 4)];
  };
  const front = at(0, 40, 24);
  assert.ok((front[0] as number) > 120 && front[2] === 0 && front[3] === 255, `the red box is in front: ${front}`);
  const behind = at(Math.PI, 40, 24);
  assert.ok(behind[0] === 0 && (behind[2] as number) > 120, `from behind only the blue one is seen: ${behind}`);
  assert.deepEqual(at(0, 2, 2), [0, 0, 0, 0]);
});
