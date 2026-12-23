import assert from 'node:assert/strict';
import test from 'node:test';
import { grownCollider } from './collider-model.ts';

test('a collision shape grows with the thing that it belongs to, by as much as the scale changes', () => {
  const box = { Transform3D: { scale: [2, 1, 1] }, Collider3D: { shape: 'box', size: [2, 1, 1], offset: [0.5, 0.25, 0] } };
  assert.deepEqual(grownCollider(box, 'Transform3D', { scale: [3, 1, 0.5] }), {
    name: 'Collider3D',
    value: { size: [3, 1, 0.5], offset: [0.75, 0.25, 0] },
  });
  assert.deepEqual(grownCollider(box, 'Transform3D', { scale: null }), { name: 'Collider3D', value: { size: [1, 1, 1], offset: [0.25, 0.25, 0] } });
  const ball = { Transform3D: {}, Collider3D: { shape: 'sphere', radius: 0.5 } };
  assert.deepEqual(grownCollider(ball, 'Transform3D', { scale: [1, 3, 2] }), { name: 'Collider3D', value: { radius: 1.5 } });
  const flat = { Transform2D: { position: [4, 4] }, Collider2D: { shape: 'rect', size: [16, 8], offset: [0, -4] } };
  assert.deepEqual(grownCollider(flat, 'Transform2D', { scale: [-2, 2] }), { name: 'Collider2D', value: { size: [32, 16], offset: [0, -8] } });
});

test('nothing changes when the scale does not, when there is no shape, or when a scale of nothing says no size', () => {
  const box = { Transform3D: { scale: [2, 2, 2] }, Collider3D: { shape: 'box', size: [2, 2, 2] } };
  assert.equal(grownCollider(box, 'Transform3D', { position: [1, 0, 0] }), undefined);
  assert.equal(grownCollider(box, 'Transform3D', { scale: [2, 2, 2] }), undefined);
  assert.equal(grownCollider(box, 'Transform3D', { scale: [0, 1, 1] }), undefined);
  assert.equal(grownCollider({ ...box, Transform3D: { scale: [0, 1, 1] } }, 'Transform3D', { scale: [1, 1, 1] }), undefined);
  assert.equal(grownCollider(box, 'Transform3D', { scale: 'large' }), undefined);
  assert.equal(grownCollider({ Transform3D: {} }, 'Transform3D', { scale: [2, 2, 2] }), undefined);
});
