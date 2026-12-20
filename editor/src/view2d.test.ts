import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampZoom,
  fitCrisp,
  fitRect,
  gridStepFor,
  MAX_ZOOM,
  MIN_ZOOM,
  panBy,
  percent,
  pinch,
  stepZoom,
  toScreen,
  toWorld,
  visibleGridStep,
  zoomAt,
} from './view2d.ts';

const size = { width: 800, height: 600 };
const near = (a: number, b: number, eps = 1e-9): void => assert.ok(Math.abs(a - b) <= eps, `${a} is not within ${eps} of ${b}`);

test('zooming keeps the point under the pointer where it is, at every level, and stays within the limits', () => {
  let view = { cx: 100, cy: 50, zoom: 1 };
  for (const [sx, sy, f] of [
    [100, 100, 1.5],
    [700, 500, 0.5],
    [400, 300, 2],
    [0, 0, 1.1],
  ] as const) {
    const [wx, wy] = toWorld(view, size, sx, sy);
    view = zoomAt(view, size, sx, sy, f);
    const [ux, uy] = toScreen(view, size, wx, wy);
    near(ux, sx, 1e-6);
    near(uy, sy, 1e-6);
  }
  assert.equal(zoomAt({ cx: 0, cy: 0, zoom: 60 }, size, 0, 0, 10).zoom, MAX_ZOOM);
  assert.equal(zoomAt({ cx: 0, cy: 0, zoom: 0.1 }, size, 0, 0, 0.001).zoom, MIN_ZOOM);
  assert.equal(clampZoom(Number.NaN), 1);
});

test('panning moves the picture with the pointer', () => {
  const view = { cx: 10, cy: 10, zoom: 4 };
  const [sx, sy] = toScreen(view, size, 30, 40);
  const moved = panBy(view, 20, -8);
  const [ux, uy] = toScreen(moved, size, 30, 40);
  near(ux, sx + 20);
  near(uy, sy - 8);
});

test('fitting shows the whole rectangle with a margin, centred', () => {
  const v = fitRect({ minX: 0, minY: 0, maxX: 320, maxY: 224 }, size, 20);
  near(v.cx, 160);
  near(v.cy, 112);
  const [x0, y0] = toScreen(v, size, 0, 0);
  const [x1, y1] = toScreen(v, size, 320, 224);
  assert.ok(x0 >= 20 - 1e-6 && y0 >= 20 - 1e-6 && x1 <= 780 + 1e-6 && y1 <= 580 + 1e-6);
  assert.ok(Math.abs(x0 - 20) < 1e-6 || Math.abs(y0 - 20) < 1e-6, 'it touches the margin on one side');
  assert.equal(fitRect({ minX: 5, minY: 5, maxX: 5, maxY: 5 }, size).zoom, MAX_ZOOM, 'a point is shown as large as allowed');
});

test('two fingers: the middle follows the fingers and the distance sets the zoom; the world point under the first middle ends under the second', () => {
  const view = { cx: 50, cy: 80, zoom: 2 };
  const start = { view, a: [300, 300] as const, b: [500, 300] as const };
  const [wx, wy] = toWorld(view, size, 400, 300);
  const now = { a: [250, 350] as const, b: [650, 350] as const };
  const v = pinch(start, now, size);
  near(v.zoom, 4);
  const [ux, uy] = toScreen(v, size, wx, wy);
  near(ux, 450, 1e-6);
  near(uy, 350, 1e-6);
  assert.deepEqual(pinch(start, { a: start.a, b: start.b }, size), view, 'no movement, no change');
  assert.equal(pinch({ ...start, a: [400, 300], b: [400, 300] }, now, size).zoom, 2, 'two fingers on one spot do not zoom');
});

test('zoom steps go through the levels and stop at the ends; percent and grid helpers', () => {
  assert.equal(stepZoom(1, 1), 2);
  assert.equal(stepZoom(1, -1), 0.5);
  assert.equal(stepZoom(1.3, 1), 2);
  assert.equal(stepZoom(1.3, -1), 1);
  assert.equal(stepZoom(64, 1), MAX_ZOOM);
  assert.equal(stepZoom(0.1, -1), MIN_ZOOM);
  assert.equal(percent(1), '100%');
  assert.equal(percent(0.25), '25%');
  assert.equal(visibleGridStep(8, 1), 16, 'lines closer than 10 pixels are thinned out');
  assert.equal(visibleGridStep(8, 4), 8);
  assert.equal(visibleGridStep(16, 0.1), 128);
});

test('the game view uses a whole zoom when the picture fits at least once, so that its pixels stay whole', () => {
  const rect = { minX: 0, minY: 0, maxX: 320, maxY: 240 };
  const big = fitCrisp(rect, { width: 1000, height: 640 });
  assert.equal(big.zoom, 2, 'a zoom of 2.47 becomes 2');
  near(big.cx, 160);
  near(big.cy, 120);
  const small = fitCrisp(rect, { width: 300, height: 200 });
  assert.ok(small.zoom < 1 && !Number.isInteger(small.zoom), 'a picture larger than the view is fitted as it is');
  assert.equal(fitCrisp(rect, { width: 3000, height: 2000 }).zoom, 8);
});

test('the grid has lines 16 units apart at the game’s own size, finer when zoomed in and coarser when zoomed out, never closer than 12 pixels or 64 apart', () => {
  assert.equal(gridStepFor(1), 16);
  assert.equal(gridStepFor(2), 16);
  assert.equal(gridStepFor(4), 8);
  assert.equal(gridStepFor(8), 4);
  assert.equal(gridStepFor(64), 1);
  assert.equal(gridStepFor(0.25), 64);
  for (const zoom of [0.05, 0.1, 0.3, 0.7, 1, 1.5, 3, 5, 9, 20, 64]) {
    const px = gridStepFor(zoom) * zoom;
    assert.ok(px >= 12, `at ${zoom} the lines are ${px} pixels apart`);
    assert.ok(px < 128 || gridStepFor(zoom) === 1, `at ${zoom} the lines are ${px} pixels apart`);
  }
});
