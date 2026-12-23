import assert from 'node:assert/strict';
import test from 'node:test';
import { cube } from '@retro32/renderer/primitives';
import { type MeshData, validateMesh } from '@retro32/renderer/resources';
import { meshBounds, SHAPE_KINDS, type Shape, type ShapeKind, shapeMesh } from './shapes.ts';

const WORDS = 9;
type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

interface Vertex {
  p: V3;
  n: V3;
  uv: [number, number];
  color: string;
}

function triangles(m: MeshData): [Vertex, Vertex, Vertex][] {
  const bytes = new Uint8Array(m.vertices.buffer);
  const vertex = (i: number): Vertex => {
    const f = [...m.vertices.subarray(i * WORDS, i * WORDS + 8)];
    const c = [...bytes.subarray(i * WORDS * 4 + 32, i * WORDS * 4 + 36)];
    return {
      p: f.slice(0, 3) as V3,
      n: f.slice(3, 6) as V3,
      uv: f.slice(6, 8) as [number, number],
      color: c.map((b) => b.toString(16).padStart(2, '0')).join(''),
    };
  };
  return Array.from({ length: m.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => vertex(m.indices[t * 3 + k] as number)) as [Vertex, Vertex, Vertex]);
}

/** How much room is inside: only right for a surface without holes whose faces all look outwards. */
const volume = (m: MeshData): number => triangles(m).reduce((sum, [a, b, c]) => sum + dot(a.p, cross(b.p, c.p)) / 6, 0);

const round = (n: number) => Math.round(n * 1e4) / 1e4;

/** Shapes of every kind, thin and thick, with few and with many corners, tapered or not. */
const ALL: [ShapeKind, Shape][] = SHAPE_KINDS.flatMap((kind) =>
  [3, 4, 5, 6, 8, 12, 32].flatMap((segments) =>
    [false, true].flatMap((smooth) =>
      (
        [
          [[1, 1, 1], undefined],
          [
            [0.2, 2, 0.4],
            [0.5, 0.8],
          ],
          [
            [3, 0.5, 1],
            [1, 0],
          ],
          [
            [1, 1, 1],
            [2, 0.3],
          ],
        ] as [V3, [number, number] | undefined][]
      ).map(([size, taper]): [ShapeKind, Shape] => [kind, { size, segments, smooth, ...(taper ? { taper } : {}) }]),
    ),
  ),
);

/**
 * A top pressed to a line, like a roof, has corners in front and behind at the same places only when their number is even.
 * With an odd number the sides are a little twisted there: allowed, but not what these tests can measure.
 */
const MANY = ALL.filter(([kind, shape]) => kind === 'cube' || shape.taper?.[1] !== 0 || (shape.segments as number) % 2 === 0);

test('every shape can be drawn, and has no empty faces', () => {
  for (const [kind, shape] of ALL) {
    const mesh = shapeMesh(kind, shape);
    validateMesh(mesh);
    for (const [a, b, c] of triangles(mesh)) {
      assert.ok(Math.hypot(...cross(sub(b.p, a.p), sub(c.p, a.p))) > 1e-6, `${kind} ${JSON.stringify(shape)}`);
      for (const v of [a, b, c]) assert.ok(Math.abs(Math.hypot(...v.n) - 1) < 1e-5);
    }
  }
});

test('every shape is a closed surface: each edge belongs to two faces that go along it in opposite directions', () => {
  for (const [kind, shape] of MANY) {
    const mesh = shapeMesh(kind, shape);
    const edges = new Map<string, number>();
    for (const t of triangles(mesh))
      for (let i = 0; i < 3; i++) {
        const [a, b] = [t[i] as Vertex, t[(i + 1) % 3] as Vertex].map((v) =>
          v.p
            .map(round)
            .map((x) => x + 0)
            .join(),
        );
        edges.set(`${a} ${b}`, (edges.get(`${a} ${b}`) ?? 0) + 1);
      }
    for (const [edge, n] of edges) {
      const back = edge.split(' ').reverse().join(' ');
      assert.equal(edges.get(back), n, `${kind} ${JSON.stringify(shape)}: ${edge}`);
    }
  }
});

test('faces look outwards, and so do their normals', () => {
  for (const [kind, shape] of MANY) {
    const mesh = shapeMesh(kind, shape);
    // Neighbours look the same way, as the test before showed, so this says it for all of them together.
    assert.ok(volume(mesh) > 0, kind);
    const smoothed = shape.smooth && kind !== 'cube';
    for (const [a, b, c] of triangles(mesh)) {
      const flat = cross(sub(b.p, a.p), sub(c.p, a.p));
      // Sides that taper more one way than the other are a little twisted.
      if (!shape.taper) assert.ok(dot(flat, a.p) > 0, `${kind} ${JSON.stringify(shape)}`);
      for (const v of [a, b, c]) {
        // Bending the light around needs more than three corners, and no sharp edges like that of a roof.
        if (!smoothed || (shape.segments !== 3 && !shape.taper)) assert.ok(dot(v.n, flat) > 0, `${kind} ${JSON.stringify(shape)}: ${v.n} on ${flat}`);
      }
    }
  }
});

test('a shape fills the box of its size, in the middle of the origin', () => {
  for (const kind of SHAPE_KINDS)
    for (const segments of [3, 4, 5, 6, 7, 8, 32])
      for (const size of [
        [1, 1, 1],
        [0.2, 0.9, 0.3],
      ] as V3[]) {
        const { min, max } = meshBounds(shapeMesh(kind, { size, segments }));
        for (const axis of [0, 1, 2] as const) {
          assert.ok(Math.abs(max[axis] - size[axis] / 2) < 1e-6, `${kind} with ${segments}: ${max} of ${size}`);
          assert.ok(Math.abs(min[axis] + size[axis] / 2) < 1e-6, `${kind} with ${segments}: ${min} of ${size}`);
        }
      }
});

test('a cube without settings is the built-in cube, and the room inside a shape is as in a school book', () => {
  assert.deepEqual([...shapeMesh('cube').vertices.map((v) => v + 0)], [...cube().vertices.map((v) => v + 0)]);
  assert.deepEqual([...shapeMesh('cube').indices], [...cube().indices]);
  const near = (kind: ShapeKind, shape: Shape, want: number, within = 0.01) => {
    const got = volume(shapeMesh(kind, shape));
    assert.ok(Math.abs(got / want - 1) < within, `${kind} ${JSON.stringify(shape)}: ${got}, not ${want}`);
  };
  near('cube', { size: [2, 3, 4] }, 24, 1e-6);
  near('cube', { taper: [0, 0] }, 1 / 3, 1e-6);
  near('cube', { taper: [1, 0] }, 1 / 2, 1e-6);
  near('sphere', { segments: 32 }, Math.PI / 6, 0.02);
  near('cylinder', { segments: 32 }, Math.PI / 4);
  near('cone', { segments: 32 }, Math.PI / 12);
  near('capsule', { size: [1, 3, 1], segments: 32 }, Math.PI / 6 + Math.PI / 2, 0.02);
  // A cylinder with four corners is a box, and a cone with four of them a pyramid.
  near('cylinder', { segments: 4 }, 1, 1e-6);
  near('cone', { segments: 4 }, 1 / 3, 1e-6);
});

test('fewer corners make fewer triangles', () => {
  const count = (kind: ShapeKind, segments: number) => shapeMesh(kind, { segments }).indices.length / 3;
  assert.deepEqual(
    SHAPE_KINDS.map((kind) => [3, 4, 6, 8, 12].map((n) => count(kind, n))),
    [
      [12, 12, 12, 12, 12],
      [6, 8, 36, 48, 120],
      [12, 16, 24, 32, 48],
      [6, 8, 12, 16, 24],
      [6, 8, 36, 48, 120],
    ],
  );
  // One that is as high as it is wide is a ball; a higher one has a cylinder in between.
  assert.deepEqual(shapeMesh('capsule'), shapeMesh('sphere'));
  assert.equal(shapeMesh('capsule', { size: [1, 2, 1] }).indices.length / 3, 64);
});

test('a flat shape has a normal for every face, a smooth one bends the light around, but not over the rim of a cylinder', () => {
  const normals = (kind: ShapeKind, smooth: boolean) => {
    const at = new Map<string, Set<string>>();
    for (const t of triangles(shapeMesh(kind, { smooth })))
      for (const { p, n } of t) {
        const key = p.map(round).join();
        at.set(key, (at.get(key) ?? new Set()).add(n.map((x) => x.toFixed(3)).join()));
      }
    return [...at.values()].map((s) => s.size);
  };
  assert.ok(normals('sphere', false).every((n) => n >= 4));
  assert.ok(normals('sphere', true).every((n) => n === 1));
  assert.ok(normals('capsule', true).every((n) => n === 1));
  // The lid and the side.
  assert.deepEqual([...new Set(normals('cylinder', true))].sort(), [1, 2]);
  const side = triangles(shapeMesh('cylinder', { smooth: true, segments: 32 })).flat();
  for (const { p, n } of side) if (Math.abs(n[1]) < 0.5) assert.ok(dot(n, [p[0] * 2, 0, p[2] * 2]) > 0.99, 'like that of a real cylinder');
});

test('a picture is not mirrored on any face, and goes once around', () => {
  for (const [kind, shape] of MANY) {
    const all = triangles(shapeMesh(kind, shape));
    for (const [a, b, c] of all) {
      const area = (b.uv[0] - a.uv[0]) * (c.uv[1] - a.uv[1]) - (c.uv[0] - a.uv[0]) * (b.uv[1] - a.uv[1]);
      assert.ok(area < 1e-7, `${kind} ${JSON.stringify(shape)}: ${a.uv} ${b.uv} ${c.uv}`);
    }
    const u = all.flat().map((v) => v.uv[0]);
    const v = all.flat().map((x) => x.uv[1]);
    for (const list of [u, v]) assert.deepEqual([round(Math.min(...list)), round(Math.max(...list))], [0, 1], kind);
  }
});

test('colours go from the top to the bottom', () => {
  const seen = (shape: Shape) => {
    const at = new Map<number, Set<string>>();
    for (const { p, color } of triangles(shapeMesh('cylinder', shape)).flat()) at.set(round(p[1]), (at.get(round(p[1])) ?? new Set()).add(color));
    return Object.fromEntries([...at].map(([y, c]) => [y, [...c].join()]));
  };
  assert.deepEqual(seen({}), { '-0.5': 'ffffffff', '0.5': 'ffffffff' });
  assert.deepEqual(seen({ colors: ['#ff8000'] }), { '-0.5': 'ff8000ff', '0.5': 'ff8000ff' });
  assert.deepEqual(seen({ size: [1, 2, 1], colors: ['#ff8000', '#00204080'] }), { '-1': '00204080', '1': 'ff8000ff' });
  const middle = triangles(shapeMesh('sphere', { segments: 4, colors: ['#ffffff', '#000000'] })).flat();
  assert.deepEqual([...new Set(middle.filter((v) => v.p[1] === 0).map((v) => v.color))], ['808080ff']);
});
