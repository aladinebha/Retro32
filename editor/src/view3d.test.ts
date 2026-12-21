import assert from 'node:assert/strict';
import test from 'node:test';
import type { Vec3 } from './math.ts';
import {
  AXES,
  add,
  closestOnLine,
  cross,
  distanceToSegment,
  dot,
  length,
  lookAt,
  mul,
  mulMat,
  perspective,
  qAxisAngle,
  qConjugate,
  qMul,
  qNormalize,
  qRotate,
  type Ray,
  rayBox,
  rayPlane,
  raySphere,
  rayTriangle,
  sub,
  transformDir,
  transformPoint,
  trs,
} from './math3d.ts';
import {
  type Cam,
  cameraOf,
  clipPlanes,
  clipSegment,
  DEFAULT_VIEW,
  eyeOf,
  fitSphere,
  gridStep3,
  groundAxes,
  MAX_DISTANCE,
  MAX_PITCH,
  MIN_DISTANCE,
  matrices,
  orbitBy,
  panView,
  pinchView,
  pixelSize,
  projectPoint,
  rayAt,
  segmentOnScreen,
  type View3,
  viewFromEye,
  zoomView,
} from './view3d.ts';

const near = (a: number, b: number, eps = 1e-6): void => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);
const nearV = (a: readonly number[], b: readonly number[], eps = 1e-6): void => {
  assert.equal(a.length, b.length);
  for (const [i, v] of a.entries()) near(v, b[i] as number, eps);
};

/** A repeatable stream of numbers in [0, 1), so that the tests do not depend on a random source. */
function stream(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('quaternions: the product turns like the product of the matrices, a vector is turned like the matrix turns it, and the conjugate undoes a turn', () => {
  const rnd = stream(7);
  for (let i = 0; i < 40; i++) {
    const a = qNormalize([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
    const b = qNormalize([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
    const v: Vec3 = [rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2];
    nearV(trs([0, 0, 0], qMul(a, b), [1, 1, 1]), mulMat(trs([0, 0, 0], a, [1, 1, 1]), trs([0, 0, 0], b, [1, 1, 1])), 1e-9);
    nearV(qRotate(a, v), transformDir(trs([0, 0, 0], a, [1, 1, 1]), v), 1e-9);
    nearV(qRotate(qConjugate(a), qRotate(a, v)), v, 1e-9);
  }
  // A quarter turn about +y takes +x to -z (right-handed), and about +x takes +y to +z.
  nearV(qRotate(qAxisAngle([0, 1, 0], Math.PI / 2), [1, 0, 0]), [0, 0, -1], 1e-9);
  nearV(qRotate(qAxisAngle([1, 0, 0], Math.PI / 2), [0, 1, 0]), [0, 0, 1], 1e-9);
  // Something that is not a rotation is no turn.
  assert.deepEqual(qNormalize([0, 0, 0, 0]), [0, 0, 0, 1]);
});

test('matrices: trs scales, then turns, then moves; lookAt and perspective put the eye at the origin looking down -z', () => {
  const m = trs([1, 2, 3], qAxisAngle([0, 1, 0], Math.PI / 2), [2, 3, 4]);
  // The local point (1, 0, 0) is scaled to (2, 0, 0), turned to (0, 0, -2) and moved to (1, 2, 1).
  nearV(transformPoint(m, [1, 0, 0]), [1, 2, 1], 1e-9);
  const view = lookAt([3, 4, 5], [3, 4, 0], [0, 1, 0]);
  nearV(transformPoint(view, [3, 4, 5]), [0, 0, 0], 1e-9);
  nearV(transformPoint(view, [3, 4, 0]), [0, 0, -5], 1e-9);
  // The projection maps the near plane to depth 0 and the far plane to depth 1, and the edges of the view to +-1.
  const p = perspective(Math.PI / 2, 2, 0.5, 50);
  nearV(transformPoint(p, [0, 0, -0.5]), [0, 0, 0], 1e-9);
  nearV(transformPoint(p, [0, 0, -50]), [0, 0, 1], 1e-9);
  const edge = transformPoint(p, [2, 1, -1]);
  nearV([edge[0], edge[1]], [1, 1], 1e-9);
  // Looking straight up or down is still a valid view (no NaN).
  assert.ok(lookAt([0, 5, 0], [0, 0, 0]).every(Number.isFinite));
  assert.ok(lookAt([1, 1, 1], [1, 1, 1]).every(Number.isFinite));
});

test('rays: triangles, boxes, spheres, planes and the closest point of a line, with the cases that are misses', () => {
  const down: Ray = { origin: [0.2, 5, 0.2], dir: [0, -1, 0] };
  near(rayTriangle(down, [0, 0, 0], [1, 0, 0], [0, 0, 1]) as number, 5);
  assert.equal(rayTriangle(down, [1, 0, 1], [2, 0, 1], [1, 0, 2]), undefined);
  assert.equal(rayTriangle({ origin: [0.2, -5, 0.2], dir: [0, -1, 0] }, [0, 0, 0], [1, 0, 0], [0, 0, 1]), undefined, 'behind the ray');
  near(rayBox(down, [0, 0, 0], [1, 1, 1]) as number, 4);
  assert.equal(rayBox(down, [2, 0, 0], [3, 1, 1]), undefined);
  near(rayBox({ origin: [0.5, 0.5, 0.5], dir: [0, 1, 0] }, [0, 0, 0], [1, 1, 1]) as number, 0, 1e-9);
  near(raySphere(down, [0.2, 0, 0.2], 1) as number, 4);
  near(raySphere({ origin: [0, 0, 0], dir: [0, 0, 1] }, [0, 0, 0], 2) as number, 2, 1e-9);
  assert.equal(raySphere(down, [5, 0, 0], 1), undefined);
  near(rayPlane(down, [0, 1, 0], [0, 1, 0]) as number, 4);
  assert.equal(rayPlane({ origin: [0, 1, 0], dir: [1, 0, 0] }, [0, 0, 0], [0, 1, 0]), undefined, 'parallel');
  assert.equal(rayPlane({ origin: [0, 1, 0], dir: [0, 1, 0] }, [0, 0, 0], [0, 1, 0]), undefined, 'behind');
  // A line along x through the origin, and a ray that passes over it at x = 3: the nearest point of the line is at x = 3.
  near(closestOnLine([0, 0, 0], [1, 0, 0], { origin: [3, 5, 0], dir: [0, -1, 0] }) as number, 3);
  assert.equal(closestOnLine([0, 0, 0], [1, 0, 0], { origin: [0, 5, 0], dir: [1, 0, 0] }), undefined, 'parallel lines have no nearest point');
  near(distanceToSegment([0, 1], [-1, 0], [1, 0]), 1);
  near(distanceToSegment([3, 0], [-1, 0], [1, 0]), 2);
  near(distanceToSegment([5, 5], [1, 1], [1, 1]), Math.hypot(4, 4));
});

const SIZE = { width: 800, height: 500 };
const aspectOf = (size = SIZE): number => size.width / size.height;

test('the camera on the screen is the camera of the packet: the analytic projection equals view x projection of the matrices, and a ray goes back through the point', () => {
  const rnd = stream(11);
  for (let i = 0; i < 60; i++) {
    const view: View3 = {
      target: [rnd() * 10 - 5, rnd() * 4, rnd() * 10 - 5],
      yaw: (rnd() - 0.5) * 6,
      pitch: (rnd() - 0.5) * 2.6,
      distance: 1 + rnd() * 40,
      fovY: 0.4 + rnd(),
    };
    const aspect = 0.5 + rnd() * 2;
    const cam = cameraOf(view, SIZE, aspect);
    const { view: vm, projection } = matrices(view, aspect);
    for (let k = 0; k < 6; k++) {
      const p: Vec3 = [rnd() * 20 - 10, rnd() * 10 - 2, rnd() * 20 - 10];
      const clip = transformPoint(mulMat(projection, vm), p);
      const mine = projectPoint(cam, p);
      if (!mine.front) continue;
      near(mine.x, (clip[0] * 0.5 + 0.5) * SIZE.width, 1e-6);
      near(mine.y, (0.5 - clip[1] * 0.5) * SIZE.height, 1e-6);
      near(clip[2], mine.depth > cam.near ? (cam.far * (mine.depth - cam.near)) / (mine.depth * (cam.far - cam.near)) : 0, 1e-9);
      // The ray through that point of the screen passes through the point.
      const ray = rayAt(cam, mine.x, mine.y);
      const t = dot(sub(p, ray.origin), ray.dir);
      nearV(add(ray.origin, mul(ray.dir, t)), p, 1e-6);
    }
  }
});

test('the eye is where the matrices put it, and the target is in the middle of the picture', () => {
  for (const view of [DEFAULT_VIEW, { ...DEFAULT_VIEW, yaw: 3, pitch: -0.7, distance: 3, target: [4, 1, -2] as Vec3 }]) {
    const cam = cameraOf(view, SIZE);
    nearV(cam.eye, eyeOf(view));
    const { view: vm } = matrices(view, aspectOf());
    nearV(transformPoint(vm, cam.eye), [0, 0, 0], 1e-9);
    const c = projectPoint(cam, view.target);
    near(c.x, SIZE.width / 2, 1e-6);
    near(c.y, SIZE.height / 2, 1e-6);
    near(c.depth, view.distance, 1e-9);
  }
});

const screenOfTarget = (cam: Cam, p: Vec3): [number, number] => {
  const q = projectPoint(cam, p);
  return [q.x, q.y];
};

test('dragging turns the scene with the pointer: the near side of the target follows a drag to the right and a drag down', () => {
  const view = DEFAULT_VIEW;
  const cam = cameraOf(view, SIZE);
  // A point between the camera and the target: what is in front of the thing being looked at.
  const front = add(view.target, mul(sub(cam.eye, view.target), 0.4));
  const [x0, y0] = screenOfTarget(cam, front);
  const [x1] = screenOfTarget(cameraOf(orbitBy(view, 60, 0), SIZE), front);
  assert.ok(x1 > x0, `a drag to the right moved the near side to ${x1} from ${x0}`);
  const [, y1] = screenOfTarget(cameraOf(orbitBy(view, 0, 60), SIZE), front);
  assert.ok(y1 > y0, `a drag down moved the near side to ${y1} from ${y0}`);
  // The target stays in the middle, the look never goes past straight up or down, and the distance does not change.
  const turned = orbitBy(view, 5000, 5000);
  assert.ok(turned.pitch <= MAX_PITCH + 1e-12);
  near(turned.distance, view.distance);
  assert.ok(orbitBy(view, -5000, -5000).pitch >= -MAX_PITCH - 1e-12);
  assert.ok(Math.abs(turned.yaw) <= Math.PI + 1e-9);
});

test('panning slides the picture with the pointer: what was in the middle ends up under the pointer, at any distance', () => {
  for (const view of [DEFAULT_VIEW, { ...DEFAULT_VIEW, distance: 3.5, yaw: -2, pitch: 0.2 }, { ...DEFAULT_VIEW, distance: 300, pitch: -0.4 }]) {
    const moved = panView(view, SIZE, 40, -25);
    const [x, y] = screenOfTarget(cameraOf(moved, SIZE), view.target);
    near(x, SIZE.width / 2 + 40, 1e-6);
    near(y, SIZE.height / 2 - 25, 1e-6);
    near(moved.distance, view.distance);
    near(moved.yaw, view.yaw);
  }
});

test('zooming moves along the view and stops at the ends; two fingers zoom with their spread and slide with their middle', () => {
  near(zoomView(DEFAULT_VIEW, 0.5).distance, DEFAULT_VIEW.distance / 2);
  assert.equal(zoomView(DEFAULT_VIEW, 1e-9).distance, MIN_DISTANCE);
  assert.equal(zoomView(DEFAULT_VIEW, 1e9).distance, MAX_DISTANCE);
  assert.equal(zoomView(DEFAULT_VIEW, Number.NaN).distance, DEFAULT_VIEW.distance);
  const start = { view: DEFAULT_VIEW, a: [300, 250] as const, b: [500, 250] as const };
  // Fingers twice as far apart: half the distance. Both moved 30 pixels to the right: the picture follows them.
  const spread = pinchView(start, { a: [200, 250], b: [600, 250] }, SIZE);
  near(spread.distance, DEFAULT_VIEW.distance / 2);
  nearV(spread.target, DEFAULT_VIEW.target, 1e-9);
  const slid = pinchView(start, { a: [330, 250], b: [530, 250] }, SIZE);
  near(slid.distance, DEFAULT_VIEW.distance);
  const [x] = screenOfTarget(cameraOf(slid, SIZE), DEFAULT_VIEW.target);
  near(x, SIZE.width / 2 + 30, 1e-6);
  // Two fingers that start on the same spot have no spread to measure: the distance stays, and nothing else changes if they stay.
  near(pinchView({ view: DEFAULT_VIEW, a: [10, 10], b: [10, 10] }, { a: [10, 10], b: [90, 10] }, SIZE).distance, DEFAULT_VIEW.distance);
  nearV(pinchView({ view: DEFAULT_VIEW, a: [10, 10], b: [10, 10] }, { a: [10, 10], b: [10, 10] }, SIZE).target, DEFAULT_VIEW.target, 1e-9);
});

test('framing a ball fits it in the picture, in a wide and in a tall viewport, and looks the same way', () => {
  for (const size of [
    { width: 1000, height: 500 },
    { width: 390, height: 700 },
  ]) {
    const aspect = aspectOf(size);
    const centre: Vec3 = [3, 1, -4];
    const radius = 2.5;
    const fitted = fitSphere(DEFAULT_VIEW, centre, radius, aspect);
    assert.equal(fitted.yaw, DEFAULT_VIEW.yaw);
    assert.equal(fitted.pitch, DEFAULT_VIEW.pitch);
    const cam = cameraOf(fitted, size, aspect);
    for (const d of [...AXES, [-1, 0, 0] as Vec3, [0, -1, 0] as Vec3, [0, 0, -1] as Vec3]) {
      // Points of the ball, taken in the directions of the screen, are inside the picture.
      for (const dir of [cam.right, cam.up, mul(cam.right, -1), mul(cam.up, -1)]) {
        const p = add(centre, mul(dir, radius));
        const q = projectPoint(cam, p);
        assert.ok(q.front && q.x >= 0 && q.x <= size.width && q.y >= 0 && q.y <= size.height, `${JSON.stringify(size)}: ${JSON.stringify(q)}`);
      }
      assert.ok(length(d) === 1);
    }
    // And it is not framed far too small: the ball takes at least a third of the narrower side.
    const side = Math.min(size.width, size.height);
    const a = projectPoint(cam, add(centre, mul(cam.right, radius)));
    const b = projectPoint(cam, add(centre, mul(cam.right, -radius)));
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > side / 3);
  }
});

test('the game camera as an orbit view: the eye is where the game has it and the target is what it looks at, from any side and any height', () => {
  for (const [eye, target] of [
    [
      [0, 9.5, 12.5],
      [0, 1, 5],
    ],
    [
      [-3, 2, 4],
      [8, -1, -6],
    ],
    [
      [0, 10, 0.5],
      [0, 0, 0],
    ],
    [
      [2, 0, 2],
      [2, 0, -5],
    ],
  ] as [Vec3, Vec3][]) {
    const v = viewFromEye(eye, target, Math.PI / 3);
    nearV(eyeOf(v), eye, 1e-3);
    nearV(v.target, target, 1e-9);
  }
  // A camera straight above its target is held a degree short of straight down (the view needs a "up" on the screen).
  const above = viewFromEye([0, 10, 0], [0, 0, 0], Math.PI / 3);
  assert.equal(above.pitch, MAX_PITCH);
  assert.ok(distanceToSegment([eyeOf(above)[0], eyeOf(above)[2]], [0, 0], [0, 0]) < 0.2);
  // A camera that sits on its target still gives a view; a nonsense field of view gives the default one.
  const same = viewFromEye([1, 2, 3], [1, 2, 3], 5);
  assert.ok(Number.isFinite(same.yaw) && same.distance >= MIN_DISTANCE);
  assert.equal(same.fovY, DEFAULT_VIEW.fovY);
});

test('clipping: a segment partly behind the camera is cut at the near plane, and one wholly behind it is not drawn', () => {
  const cam = cameraOf({ ...DEFAULT_VIEW, yaw: 0, pitch: 0, distance: 10, target: [0, 0, 0] }, SIZE);
  // The eye is at (0, 0, 10) looking toward -z.
  const cut = clipSegment(cam, [0, 0, 5], [0, 0, 20]);
  assert.ok(cut);
  near((cut as [Vec3, Vec3])[0][2], 5);
  near((cut as [Vec3, Vec3])[1][2], 10 - cam.near, 1e-9);
  assert.equal(clipSegment(cam, [0, 0, 12], [0, 0, 20]), undefined);
  assert.deepEqual(clipSegment(cam, [0, 0, 0], [1, 0, 0]), [
    [0, 0, 0],
    [1, 0, 0],
  ]);
  assert.equal(segmentOnScreen(cam, [0, 0, 12], [3, 0, 20]), undefined);
  const s = segmentOnScreen(cam, [0, 0, 0], [1, 0, 0]);
  assert.ok(s && s[2] > s[0], 'x grows to the right');
});

test('the world length of a pixel grows with the distance, and the view ends keep what is near and what is far', () => {
  const cam = cameraOf(DEFAULT_VIEW, SIZE);
  near(pixelSize(cam, 20) / pixelSize(cam, 10), 2, 1e-9);
  // One pixel at the depth of the target is 2 d tan(fov / 2) / height.
  near(pixelSize(cam, DEFAULT_VIEW.distance), (2 * DEFAULT_VIEW.distance * Math.tan(DEFAULT_VIEW.fovY / 2)) / SIZE.height, 1e-12);
  for (const d of [0.25, 2, 14, 400, 4000]) {
    const { near: n, far: f } = clipPlanes({ ...DEFAULT_VIEW, distance: d });
    assert.ok(n > 0 && n < d && f > d * 10 && f / n < 1e6, `distance ${d}: near ${n}, far ${f}`);
  }
});

test('the arrow keys move along the world axis that is nearest to right and to away on the screen, whichever way the camera is turned', () => {
  const at = (yaw: number, pitch = 0.4): { right: Vec3; away: Vec3 } => groundAxes({ ...DEFAULT_VIEW, yaw, pitch });
  assert.deepEqual(at(0), { right: [1, 0, 0], away: [0, 0, -1] });
  assert.deepEqual(at(Math.PI / 2), { right: [0, 0, -1], away: [-1, 0, 0] });
  assert.deepEqual(at(Math.PI), { right: [-1, 0, 0], away: [0, 0, 1] });
  assert.deepEqual(at(-Math.PI / 2), { right: [0, 0, 1], away: [1, 0, 0] });
  // Looking straight down, "away" is the top of the screen.
  assert.deepEqual(at(0, MAX_PITCH), { right: [1, 0, 0], away: [0, 0, -1] });
  assert.deepEqual(at(Math.PI / 2, MAX_PITCH), { right: [0, 0, -1], away: [-1, 0, 0] });
  for (let i = 0; i < 24; i++) {
    const { right, away } = at((i / 24) * Math.PI * 2 - Math.PI, 0.3);
    near(length(right), 1);
    near(length(away), 1);
    near(dot(right, away), 0);
    near(length(cross(right, away)), 1);
  }
});

test('the grid grows with the distance in steps that are easy to read, and never gets finer than a quarter', () => {
  const steps = [0.5, 3, 7, 14, 28, 60, 200, 1000, 3000].map(gridStep3);
  assert.deepEqual(steps, [0.25, 0.25, 0.25, 0.5, 1, 2, 10, 50, 100]);
  for (let i = 1; i < steps.length; i++) assert.ok((steps[i] as number) >= (steps[i - 1] as number));
  assert.equal(gridStep3(1e9), 1000);
});

test('a camera that is exactly beside a line does not give numbers that are not numbers', () => {
  const cam = cameraOf({ ...DEFAULT_VIEW, pitch: MAX_PITCH, yaw: 0 }, SIZE);
  for (const p of [
    [0, 0, 0],
    [0, 100, 0],
    [1e6, 0, 1e6],
    [0, 5e3, 0],
  ] as Vec3[]) {
    const q = projectPoint(cam, p);
    assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.depth));
  }
  const r = rayAt(cam, 400, 250);
  assert.ok(Math.abs(length(r.dir) - 1) < 1e-12);
});
