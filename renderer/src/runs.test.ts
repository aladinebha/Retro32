import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { arrange, MOST_IN_RUN, type Part3D, type Run, type Thing } from './renderer-3d/runs.ts';
import { DRAW_UNIFORM_STRIDE } from './renderer-3d/uniforms.ts';

/** Numbers that look random and are the same each time. */
function dice(seed: number): (below: number) => number {
  let s = seed;
  return (below) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * below);
  };
}

const PLAIN: Thing = {
  meshHandle: 1,
  textureHandle: 0,
  doubleSided: false,
  bent: false,
  casts: true,
  clear: undefined,
  holes: false,
  glowHandle: 0,
  detailHandle: 0,
  beyond: false,
  seen: { here: true, sun: true, mirror: true },
  far: 10,
  near: 9,
};
const ALL = { mirrored: true, beyond: true };

/** The things of a list of runs, in the order in which they are drawn. */
const drawn = (order: readonly number[], runs: readonly Run[]): number[] => runs.flatMap((r) => order.slice(r.at, r.at + r.count));
const sorted = (all: number[]): number[] => [...all].sort((a, b) => a - b);

test('a hundred things in any mixture: each picture has every thing that it shows, once, and only with those that are alike', () => {
  const roll = dice(5);
  for (let round = 0; round < 60; round++) {
    const kinds = 1 + roll(12);
    const things = Array.from({ length: 1 + roll(160) }, (): Thing => {
      const kind = roll(kinds);
      const clear = kind % 5 === 4 ? (kind % 2 ? 'glass' : 'light') : undefined;
      const far = roll(400) - 50;
      return {
        ...PLAIN,
        meshHandle: 1 + (kind % 4),
        textureHandle: kind % 3,
        doubleSided: kind % 7 === 1,
        holes: kind % 6 === 2,
        glowHandle: kind > 9 ? 7 : 0,
        detailHandle: kind > 10 ? 8 : 0,
        bent: kind === 3,
        casts: !clear && kind % 8 !== 6,
        clear,
        beyond: kind === 7,
        seen: { here: roll(3) > 0, sun: roll(2) > 0, mirror: roll(2) > 0 },
        far,
        near: far - roll(9),
      };
    });
    const wanted = { mirrored: roll(2) > 0, beyond: roll(2) > 0 };
    const { order, runs } = arrange(things, wanted);
    assert.equal(new Set(order).size, order.length, 'nothing has two places');
    const should = (part: Part3D, clear: boolean): number[] =>
      things.flatMap((it, i) => {
        if ((it.clear !== undefined) !== clear) return [];
        if (part === 'beyond') return it.beyond && it.seen.mirror && wanted.beyond ? [i] : [];
        if (it.beyond || (part === 'mirror' && !wanted.mirrored) || (part === 'sun' && !it.casts)) return [];
        return it.seen[part] ? [i] : [];
      });
    for (const part of ['sun', 'here', 'mirror', 'beyond'] as const) assert.deepEqual(sorted(drawn(order, runs[part])), should(part, false), part);
    assert.deepEqual(sorted(drawn(order, runs.first)), should('here', false), 'what is asked how far away it is, is what is here');
    for (const part of ['here', 'mirror', 'beyond'] as const) {
      const through = drawn(order, runs.through[part]);
      assert.deepEqual(sorted(through), should(part, true), `through, ${part}`);
      through.forEach((which, k) => {
        assert.ok(k === 0 || things[through[k - 1]!]!.far >= things[which]!.far, 'the farthest first');
      });
    }
    const shown = new Set([...(['sun', 'here', 'mirror', 'beyond'] as const).flatMap((p) => [...should(p, false), ...(p === 'sun' ? [] : should(p, true))])]);
    assert.equal(order.length, shown.size, 'what no picture shows has no place');
    for (const run of [runs.sun, runs.first, runs.here, runs.mirror, runs.beyond, ...Object.values(runs.through)].flat()) {
      assert.ok(run.count > 0 && run.count <= MOST_IN_RUN);
      for (const i of order.slice(run.at, run.at + run.count)) {
        const { seen: _, far: __, near, ...kind } = things[i]!;
        const { seen: _s, far: _f, near: _n, ...of } = run.kind as Thing;
        assert.deepEqual(kind, of, 'alike');
        assert.ok(near >= run.near || kind.clear, 'none begins before what the run says');
      }
    }
  }
});

test('those that are alike need one order in each picture, whoever sees them, and the sun two', () => {
  const things = Array.from({ length: 56 }, (_, i): Thing => ({ ...PLAIN, seen: { here: (i & 1) > 0, sun: (i & 2) > 0, mirror: (i & 4) > 0 } }));
  const { runs } = arrange(things, ALL);
  assert.deepEqual([runs.here.length, runs.first.length, runs.mirror.length, runs.sun.length], [1, 1, 1, 2]);
  const dry = arrange(things, { mirrored: false, beyond: false });
  assert.deepEqual([dry.runs.here.length, dry.runs.sun.length, dry.runs.mirror.length], [1, 1, 0], 'where nothing mirrors, the sun needs one as well');
  assert.equal(dry.order.length, 42);
});

test('more than one order can draw are drawn with several', () => {
  const { runs } = arrange(
    Array.from({ length: 150 }, () => PLAIN),
    ALL,
  );
  assert.deepEqual(
    runs.here.map((r) => [r.at, r.count]),
    [
      [0, 64],
      [64, 64],
      [128, 22],
    ],
  );
});

test('what is asked first how far away it is: solid before holes, near before far, and the older one where both begin at the same place', () => {
  const things = [
    { near: 40, holes: false },
    { near: 3, holes: true },
    { near: -200, holes: false },
    { near: 3, holes: false },
    { near: 1, holes: true },
    { near: 3, holes: false },
  ].map((it, i): Thing => ({ ...PLAIN, ...it, meshHandle: i + 1 }));
  const { order, runs } = arrange(things, ALL);
  assert.deepEqual(drawn(order, runs.first), [2, 3, 5, 0, 4, 1]);
  assert.deepEqual(drawn(order, runs.mirror), [2, 3, 5, 0, 4, 1], 'and a mirrored picture, which finds that out while it is drawn, takes the same order');
  assert.deepEqual(drawn(order, runs.here), [0, 1, 2, 3, 4, 5], 'later the order does not matter');
  assert.deepEqual(arrange([], ALL).order, []);
});

test('what is seen through is drawn from far to near, and only neighbours are drawn together', () => {
  const glass = (meshHandle: number, far: number): Thing => ({ ...PLAIN, clear: 'glass', casts: false, meshHandle, far, near: far - 1 });
  const { order, runs } = arrange([glass(1, 5), glass(1, 30), PLAIN, glass(2, 20), glass(1, 29), glass(1, 6)], ALL);
  assert.deepEqual(drawn(order, runs.through.here), [1, 4, 3, 5, 0]);
  assert.deepEqual(
    runs.through.here.map((r) => r.count),
    [2, 1, 2],
  );
  assert.deepEqual(drawn(order, runs.here), [2]);
});

test('the shader for WebGL 2 has room for a run, and every browser gives it that', () => {
  const shader = readFileSync(new URL('./shaders/glsl/scene3d.vert', import.meta.url), 'utf8');
  assert.match(shader, new RegExp(`Draw draws\\[${MOST_IN_RUN}\\];`));
  // What WebGL 2 promises for one block of numbers.
  assert.ok(MOST_IN_RUN * DRAW_UNIFORM_STRIDE <= 16_384);
});
