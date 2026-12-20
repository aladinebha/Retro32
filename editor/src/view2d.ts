/**
 * The 2D viewport's camera: which part of the world is shown, and the maths between the screen and the world. All
 * lengths on the screen are CSS pixels measured from the top-left of the viewport; the world is the project's own units
 * (pixels of the game's picture), y down, as in the game. None of this is part of the project.
 */

export interface View {
  /** The world point at the middle of the viewport. */
  cx: number;
  cy: number;
  /** CSS pixels on the screen for one world unit. */
  zoom: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 64;
/** The zoom levels the buttons step through. */
export const ZOOM_STEPS: readonly number[] = [0.1, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 64];

export const clampZoom = (z: number): number => (Number.isFinite(z) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) : 1);

export function toScreen(view: View, size: Size, wx: number, wy: number): [number, number] {
  return [(wx - view.cx) * view.zoom + size.width / 2, (wy - view.cy) * view.zoom + size.height / 2];
}

export function toWorld(view: View, size: Size, sx: number, sy: number): [number, number] {
  return [(sx - size.width / 2) / view.zoom + view.cx, (sy - size.height / 2) / view.zoom + view.cy];
}

/** Zooms by `factor` and keeps the world point under the screen point (sx, sy) where it is. */
export function zoomAt(view: View, size: Size, sx: number, sy: number, factor: number): View {
  const zoom = clampZoom(view.zoom * factor);
  const [wx, wy] = toWorld(view, size, sx, sy);
  return { zoom, cx: wx - (sx - size.width / 2) / zoom, cy: wy - (sy - size.height / 2) / zoom };
}

/** Moves the picture with the pointer: after `panBy(v, dx, dy)` what was under the pointer is under the pointer moved by (dx, dy). */
export function panBy(view: View, dx: number, dy: number): View {
  return { ...view, cx: view.cx - dx / view.zoom, cy: view.cy - dy / view.zoom };
}

/** The view that shows `rect` as large as fits, with `margin` pixels around it. */
export function fitRect(rect: Rect, size: Size, margin = 24): View {
  const w = Math.max(1e-6, rect.maxX - rect.minX);
  const h = Math.max(1e-6, rect.maxY - rect.minY);
  const zoom = clampZoom(Math.min(Math.max(1, size.width - 2 * margin) / w, Math.max(1, size.height - 2 * margin) / h));
  return { cx: (rect.minX + rect.maxX) / 2, cy: (rect.minY + rect.maxY) / 2, zoom };
}

/**
 * Two fingers: the picture follows the middle of the fingers, and the distance between them sets the zoom. `start` is
 * the view when the second finger came down and where the fingers were; `now` is where they are.
 */
export function pinch(
  start: { view: View; a: readonly [number, number]; b: readonly [number, number] },
  now: { a: readonly [number, number]; b: readonly [number, number] },
  size: Size,
): View {
  const d0 = Math.hypot(start.a[0] - start.b[0], start.a[1] - start.b[1]);
  const d1 = Math.hypot(now.a[0] - now.b[0], now.a[1] - now.b[1]);
  const factor = d0 < 1 ? 1 : d1 / d0;
  const zoom = clampZoom(start.view.zoom * factor);
  const m0: [number, number] = [(start.a[0] + start.b[0]) / 2, (start.a[1] + start.b[1]) / 2];
  const m1: [number, number] = [(now.a[0] + now.b[0]) / 2, (now.a[1] + now.b[1]) / 2];
  // The world point that was under the first middle ends up under the second.
  const [wx, wy] = toWorld(start.view, size, m0[0], m0[1]);
  return { zoom, cx: wx - (m1[0] - size.width / 2) / zoom, cy: wy - (m1[1] - size.height / 2) / zoom };
}

/**
 * The view that shows a rectangle (the game's picture) as large as fits. When it fits at least once, the zoom is a whole
 * number, so that the pixels of the game are drawn as whole pixels, as the game itself draws them.
 */
export function fitCrisp(rect: Rect, size: Size, margin = 8): View {
  const v = fitRect(rect, size, margin);
  return v.zoom >= 1 ? { ...v, zoom: Math.floor(v.zoom) } : v;
}

/** The next zoom level up (`dir` 1) or down (-1) from `zoom`. */
export function stepZoom(zoom: number, dir: 1 | -1): number {
  const eps = 1e-6;
  if (dir > 0) return ZOOM_STEPS.find((z) => z > zoom + eps) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - eps) ?? MIN_ZOOM;
}

/** "100%" for a zoom of 1. */
export const percent = (zoom: number): string => `${Math.round(zoom * 100)}%`;

/** The grid step to draw: `step` doubled until the lines are at least `minPixels` apart. */
export function visibleGridStep(step: number, zoom: number, minPixels = 10): number {
  let s = Math.max(1e-6, step);
  while (s * zoom < minPixels && s < 1e9) s *= 2;
  return s;
}

/**
 * The grid the viewport draws (and snaps to) at a zoom: 16 units, halved while the lines are 64 or more pixels apart (so a
 * close view has a finer grid) and doubled while they are closer than 12 pixels (so a far view stays readable).
 */
export function gridStepFor(zoom: number, base = 16): number {
  let step = base;
  while (step > 1 && step * zoom >= 64) step /= 2;
  return visibleGridStep(step, zoom, 12);
}
