/**
 * What the 2D viewport draws over the picture, on a canvas of its own: the grid, the edge of the game's picture, the shapes
 * the entities cover, the outline of the selected entity and the handles of the tool. All numbers come from `geometry2d.ts`;
 * lengths are CSS pixels (the context is scaled by `ratio`, the canvas's device pixels per CSS pixel).
 */
import {
  ARROW_LENGTH,
  frameRect,
  type GameFrame,
  type Handle,
  type HandleId,
  originOnScreen,
  outlineOf,
  type Pt,
  RING_RADIUS,
  scaleBox,
  type Tool,
  type Visual,
} from './geometry2d.ts';
import { type Size, toScreen, toWorld, type View } from './view2d.ts';

/** Colours of the overlay (the accent is the editor's own). */
export const OVERLAY_COLORS = {
  grid: 'rgba(255, 255, 255, 0.07)',
  gridMajor: 'rgba(255, 255, 255, 0.16)',
  axisX: 'rgba(252, 129, 129, 0.55)',
  axisY: 'rgba(104, 211, 145, 0.55)',
  dim: 'rgba(6, 6, 14, 0.5)',
  frame: '#4fd1c5',
  collider: '#68d391',
  trigger: '#f6ad55',
  camera: '#f6ad55',
  marker: '#a3a3c2',
  selected: '#4fd1c5',
  handle: '#4fd1c5',
  handleActive: '#ffffff',
  handleInk: '#052a27',
  moveX: '#fc8181',
  moveY: '#68d391',
  readoutBack: 'rgba(10, 10, 20, 0.88)',
  readoutInk: '#e8e8f4',
} as const;

export interface OverlayModel {
  size: Size;
  view: View;
  /** Device pixels per CSS pixel of the canvas. */
  ratio: number;
  frame: GameFrame | undefined;
  visuals: readonly Visual[];
  selected: Visual | undefined;
  tool: Tool;
  handles: readonly Handle[];
  /** The handle being dragged, if any. */
  active: HandleId | undefined;
  grid: { show: boolean; step: number };
  /** Draw the collision shapes of every entity (the selected entity's are always drawn). */
  colliders: boolean;
  /** A line of text next to the pointer while something is dragged. */
  readout: { text: string; at: Pt } | undefined;
}

const FONT = '12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export function drawOverlay(ctx: CanvasRenderingContext2D, m: OverlayModel): void {
  ctx.setTransform(m.ratio, 0, 0, m.ratio, 0, 0);
  ctx.clearRect(0, 0, m.size.width, m.size.height);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([]);
  if (m.grid.show) drawGrid(ctx, m);
  if (m.frame) drawFrame(ctx, m, m.frame);
  for (const v of m.visuals) drawShapes(ctx, m, v);
  if (m.selected) drawSelected(ctx, m, m.selected);
  drawHandles(ctx, m);
  if (m.readout) drawReadout(ctx, m.readout, m.size);
}

/** A line one device pixel wide stays sharp when it sits in the middle of a pixel. */
const crisp = (v: number, ratio: number): number => (Math.round(v * ratio) + 0.5) / ratio;

function drawGrid(ctx: CanvasRenderingContext2D, m: OverlayModel): void {
  const { size, view, grid } = m;
  const step = grid.step;
  if (!(step > 0)) return;
  const [x0, y0] = toWorld(view, size, 0, 0);
  const [x1, y1] = toWorld(view, size, size.width, size.height);
  const first = Math.floor(x0 / step);
  const last = Math.ceil(x1 / step);
  const firstY = Math.floor(y0 / step);
  const lastY = Math.ceil(y1 / step);
  if (last - first > 600 || lastY - firstY > 600) return;
  ctx.lineWidth = 1 / m.ratio;
  for (const major of [false, true]) {
    ctx.strokeStyle = major ? OVERLAY_COLORS.gridMajor : OVERLAY_COLORS.grid;
    ctx.beginPath();
    for (let i = first; i <= last; i++) {
      if ((i % 4 === 0) !== major) continue;
      const [sx] = toScreen(view, size, i * step, 0);
      const x = crisp(sx, m.ratio);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size.height);
    }
    for (let j = firstY; j <= lastY; j++) {
      if ((j % 4 === 0) !== major) continue;
      const [, sy] = toScreen(view, size, 0, j * step);
      const y = crisp(sy, m.ratio);
      ctx.moveTo(0, y);
      ctx.lineTo(size.width, y);
    }
    ctx.stroke();
  }
  // The two axes through the origin of the world.
  const [ox, oy] = toScreen(view, size, 0, 0);
  ctx.lineWidth = 1.5;
  if (oy >= 0 && oy <= size.height) {
    ctx.strokeStyle = OVERLAY_COLORS.axisX;
    ctx.beginPath();
    ctx.moveTo(0, crisp(oy, m.ratio));
    ctx.lineTo(size.width, crisp(oy, m.ratio));
    ctx.stroke();
  }
  if (ox >= 0 && ox <= size.width) {
    ctx.strokeStyle = OVERLAY_COLORS.axisY;
    ctx.beginPath();
    ctx.moveTo(crisp(ox, m.ratio), 0);
    ctx.lineTo(crisp(ox, m.ratio), size.height);
    ctx.stroke();
  }
}

function drawFrame(ctx: CanvasRenderingContext2D, m: OverlayModel, frame: GameFrame): void {
  const { size, view } = m;
  const r = frameRect(frame);
  const [x0, y0] = toScreen(view, size, r.minX, r.minY);
  const [x1, y1] = toScreen(view, size, r.maxX, r.maxY);
  // What the game does not show is dimmed.
  ctx.fillStyle = OVERLAY_COLORS.dim;
  ctx.beginPath();
  ctx.rect(0, 0, size.width, size.height);
  ctx.rect(x0, y0, x1 - x0, y1 - y0);
  ctx.fill('evenodd');
  ctx.strokeStyle = OVERLAY_COLORS.frame;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  ctx.setLineDash([]);
  ctx.font = FONT;
  ctx.fillStyle = OVERLAY_COLORS.frame;
  ctx.textBaseline = 'alphabetic';
  const label = `Game view ${frame.vw} × ${frame.vh}`;
  if (x1 > 0 && x0 < size.width && y1 > 0 && y0 < size.height) ctx.fillText(label, Math.max(4, x0), y0 > 18 ? y0 - 6 : Math.max(14, y0 + 16));
}

const polygon = (ctx: CanvasRenderingContext2D, view: View, size: Size, points: readonly Pt[]): void => {
  ctx.beginPath();
  points.forEach((p, i) => {
    const [x, y] = toScreen(view, size, p.x, p.y);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
};

function drawShapes(ctx: CanvasRenderingContext2D, m: OverlayModel, v: Visual): void {
  const { view, size } = m;
  if (v.collider && m.colliders) {
    ctx.strokeStyle = v.collider.trigger ? OVERLAY_COLORS.trigger : OVERLAY_COLORS.collider;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    polygon(ctx, view, size, outlineOf({ ...v, quad: undefined }));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const [x, y] = toScreen(view, size, v.world.x, v.world.y);
  if (v.camera) {
    // A small camera: a body and a lens.
    ctx.strokeStyle = OVERLAY_COLORS.camera;
    ctx.lineWidth = 1.75;
    ctx.strokeRect(x - 9, y - 6, 18, 12);
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }
  if (!v.quad && !v.collider) {
    // Something with a place and nothing to see: a small diamond.
    ctx.strokeStyle = OVERLAY_COLORS.marker;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y - 6);
    ctx.lineTo(x + 6, y);
    ctx.lineTo(x, y + 6);
    ctx.lineTo(x - 6, y);
    ctx.closePath();
    ctx.stroke();
  }
}

function drawSelected(ctx: CanvasRenderingContext2D, m: OverlayModel, v: Visual): void {
  const { view, size } = m;
  if (v.collider && !m.colliders) {
    ctx.strokeStyle = v.collider.trigger ? OVERLAY_COLORS.trigger : OVERLAY_COLORS.collider;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    polygon(ctx, view, size, outlineOf({ ...v, quad: undefined }));
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const outline = outlineOf(v);
  ctx.strokeStyle = OVERLAY_COLORS.selected;
  ctx.lineWidth = 2;
  if (outline.length > 0) {
    polygon(ctx, view, size, outline);
    ctx.stroke();
  }
  const o = originOnScreen(v, view, size);
  ctx.beginPath();
  ctx.moveTo(o.x - 6, o.y);
  ctx.lineTo(o.x + 6, o.y);
  ctx.moveTo(o.x, o.y - 6);
  ctx.lineTo(o.x, o.y + 6);
  ctx.stroke();
}

function arrow(ctx: CanvasRenderingContext2D, from: Pt, to: Pt, colour: string, width: number): void {
  const a = Math.atan2(to.y - from.y, to.x - from.x);
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x - Math.cos(a) * 8, to.y - Math.sin(a) * 8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - Math.cos(a - 0.45) * 14, to.y - Math.sin(a - 0.45) * 14);
  ctx.lineTo(to.x - Math.cos(a + 0.45) * 14, to.y - Math.sin(a + 0.45) * 14);
  ctx.closePath();
  ctx.fill();
}

function knob(ctx: CanvasRenderingContext2D, at: Pt, active: boolean, size = 10): void {
  const s = active ? size + 4 : size;
  ctx.fillStyle = active ? OVERLAY_COLORS.handleActive : OVERLAY_COLORS.handle;
  ctx.strokeStyle = OVERLAY_COLORS.handleInk;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.rect(at.x - s / 2, at.y - s / 2, s, s);
  ctx.fill();
  ctx.stroke();
}

/** The middle handle of the move tool is a see-through ring, so that a small sprite can still be seen under it. */
function centre(ctx: CanvasRenderingContext2D, at: Pt, active: boolean): void {
  ctx.fillStyle = 'rgba(79, 209, 197, 0.18)';
  ctx.strokeStyle = active ? OVERLAY_COLORS.handleActive : OVERLAY_COLORS.handle;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(at.x, at.y, active ? 11 : 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawHandles(ctx: CanvasRenderingContext2D, m: OverlayModel): void {
  const v = m.selected;
  if (!v || m.tool === 'pan') return;
  const o = originOnScreen(v, m.view, m.size);
  const active = (id: HandleId): boolean => m.active === id;
  if (m.tool === 'move') {
    arrow(ctx, o, { x: o.x + ARROW_LENGTH, y: o.y }, OVERLAY_COLORS.moveX, active('moveX') ? 4 : 2.5);
    arrow(ctx, o, { x: o.x, y: o.y + ARROW_LENGTH }, OVERLAY_COLORS.moveY, active('moveY') ? 4 : 2.5);
    centre(ctx, o, active('move'));
    return;
  }
  if (m.tool === 'rotate') {
    ctx.strokeStyle = active('rotate') ? OVERLAY_COLORS.handleActive : OVERLAY_COLORS.handle;
    ctx.lineWidth = active('rotate') ? 3 : 2;
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.arc(o.x, o.y, RING_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // A knob on the ring at the angle the entity is turned to (a drag turns the entity by the angle the pointer moves).
    const a = v.world.rotation;
    knob(ctx, { x: o.x + Math.cos(a) * RING_RADIUS, y: o.y + Math.sin(a) * RING_RADIUS }, active('rotate'), 12);
    return;
  }
  // Scale: the box and its eight handles.
  const box = scaleBox(v, m.view, m.size);
  ctx.strokeStyle = OVERLAY_COLORS.handle;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  box.corners.forEach((p, i) => {
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);
  for (const h of m.handles) knob(ctx, h, active(h.id));
}

/** A line of text next to the pointer while something is dragged (the 3D overlay draws the same). */
export function drawReadout(ctx: CanvasRenderingContext2D, readout: { text: string; at: Pt }, size: Size): void {
  ctx.font = FONT;
  const w = ctx.measureText(readout.text).width + 14;
  const h = 22;
  const x = Math.min(Math.max(4, readout.at.x + 14), Math.max(4, size.width - w - 4));
  const y = Math.min(Math.max(4, readout.at.y - 34), Math.max(4, size.height - h - 4));
  ctx.fillStyle = OVERLAY_COLORS.readoutBack;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.fillStyle = OVERLAY_COLORS.readoutInk;
  ctx.textBaseline = 'middle';
  ctx.fillText(readout.text, x + 7, y + h / 2 + 0.5);
  ctx.textBaseline = 'alphabetic';
}
