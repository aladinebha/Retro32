/**
 * What the 2D viewport draws over the picture, on a canvas of its own: the grid, the edge of the game's picture, the shapes
 * the entities cover, the outline of the selected entity and the handles of the tool. All numbers come from `geometry2d.ts`;
 * lengths are CSS pixels (the context is scaled by `ratio`, the canvas's device pixels per CSS pixel).
 */
import type { CellRect } from '@retro32/commands';
import { frameBounds, frameCount, frameRect as frameOf } from '@retro32/runtime';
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
import { cellsBox, cellsIn, type MapView, type Stamp } from './tile-model.ts';
import { canvasFont, INK, LETTERS, sheer } from './ui/ink.ts';
import { type Rect, type Size, toScreen, toWorld, type View } from './view2d.ts';

/** Colours of the overlay (the frame around a thing is ice). */
export const OVERLAY_COLORS = {
  grid: sheer(INK.text, 0.08),
  gridMajor: sheer(INK.text, 0.16),
  axisX: sheer(INK.axisX, 0.55),
  axisY: sheer(INK.axisY, 0.55),
  dim: sheer(INK.stage, 0.5),
  frame: INK.text,
  collider: INK.good,
  trigger: INK.look,
  camera: INK.look,
  marker: INK.second,
  lamp: INK.lamp,
  selected: INK.ice,
  handle: INK.ice,
  handleActive: INK.white,
  handleInk: INK.onLight,
  moveX: INK.axisX,
  moveY: INK.axisY,
  paint: INK.ice,
  erase: INK.broken,
  pick: INK.look,
  readoutBack: sheer(INK.stage, 0.88),
  readoutInk: INK.text,
} as const;

export interface OverlayModel {
  size: Size;
  view: View;
  /** Device pixels per CSS pixel of the canvas. */
  ratio: number;
  frame: GameFrame | undefined;
  visuals: readonly Visual[];
  selected: Visual | undefined;
  /** The rest of the selection, or what a frame that is being drawn would select. */
  others?: readonly Visual[];
  /** The frame that is being drawn, from one corner to the other. */
  framed?: { x: number; y: number; to: Pt } | undefined;
  tool: Tool;
  handles: readonly Handle[];
  /** The handle being dragged, if any. */
  active: HandleId | undefined;
  grid: { show: boolean; step: number };
  /** A tile map is being painted: its cells take the place of the grid, and nothing else is pointed out. */
  paint?: PaintOverlay | undefined;
  /** Draw the collision shapes of every entity (the selected entity's are always drawn). */
  colliders: boolean;
  /** A line of text next to the pointer while something is dragged. */
  readout: { text: string; at: Pt } | undefined;
}

/** What is shown while a tile map is painted. */
export interface PaintOverlay {
  map: MapView;
  /** The cells that the next press or the one that is going on is about, and what it does to them. */
  cells: CellRect | undefined;
  does: 'paint' | 'erase' | 'pick';
  /** What a press would put there: drawn see-through, before it is done. */
  ghost: { stamp: Stamp; at: readonly [number, number]; picture: CanvasImageSource } | undefined;
}

const FONT = canvasFont(LETTERS.small);

export function drawOverlay(ctx: CanvasRenderingContext2D, m: OverlayModel): void {
  ctx.setTransform(m.ratio, 0, 0, m.ratio, 0, 0);
  ctx.clearRect(0, 0, m.size.width, m.size.height);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([]);
  if (m.grid.show) {
    if (m.paint) drawCells(ctx, m, m.paint.map);
    else drawGrid(ctx, m);
  }
  if (m.frame) drawFrame(ctx, m, m.frame);
  if (m.colliders) for (const v of m.visuals) if (v.map?.solid) drawSolidTiles(ctx, m, v.map);
  if (m.paint) {
    drawPaint(ctx, m, m.paint);
  } else {
    for (const v of m.visuals) drawShapes(ctx, m, v);
    for (const v of m.others ?? []) drawOther(ctx, m, v);
    if (m.selected) drawSelected(ctx, m, m.selected);
    drawHandles(ctx, m);
    if (m.framed) drawFramed(ctx, m.framed);
  }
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

/** The least size of a cell on the screen that lines are still drawn between. */
const LEAST_CELL = 5;
/** Solid tiles are pointed out one by one as long as this few are in view. */
const MOST_SOLID = 6000;

/** The part of the world that the viewport shows. */
export function shownWorld(view: View, size: Size): Rect {
  const [minX, minY] = toWorld(view, size, 0, 0);
  const [maxX, maxY] = toWorld(view, size, size.width, size.height);
  return { minX, minY, maxX, maxY };
}

/** The cells of a tile map as a grid. */
function drawCells(ctx: CanvasRenderingContext2D, m: OverlayModel, map: MapView): void {
  const { size, view } = m;
  if (Math.min(map.cell[0], map.cell[1]) * view.zoom < LEAST_CELL) return;
  const [column, row, columns, rows] = cellsIn(map, shownWorld(view, size));
  ctx.lineWidth = 1 / m.ratio;
  for (const major of [false, true]) {
    ctx.strokeStyle = major ? OVERLAY_COLORS.gridMajor : OVERLAY_COLORS.grid;
    ctx.beginPath();
    for (let c = column; c <= column + columns; c++) {
      // Lines are stronger where the map's blocks of 16 cells meet.
      if ((c % 16 === 0) !== major) continue;
      const x = crisp(toScreen(view, size, map.at.x + c * map.cell[0], 0)[0], m.ratio);
      ctx.moveTo(x, 0);
      ctx.lineTo(x, size.height);
    }
    for (let r = row; r <= row + rows; r++) {
      if ((r % 16 === 0) !== major) continue;
      const y = crisp(toScreen(view, size, 0, map.at.y + r * map.cell[1])[1], m.ratio);
      ctx.moveTo(0, y);
      ctx.lineTo(size.width, y);
    }
    ctx.stroke();
  }
}

/** Where a rectangle of the world is on the screen. */
function onScreen(m: OverlayModel, r: Rect): [x: number, y: number, w: number, h: number] {
  const [x0, y0] = toScreen(m.view, m.size, r.minX, r.minY);
  const [x1, y1] = toScreen(m.view, m.size, r.maxX, r.maxY);
  return [x0, y0, x1 - x0, y1 - y0];
}

/** The parts of a map's tiles that stop a character. */
function drawSolidTiles(ctx: CanvasRenderingContext2D, m: OverlayModel, map: MapView): void {
  const { sheet } = map;
  if (!sheet || Math.min(map.cell[0], map.cell[1]) * m.view.zoom < LEAST_CELL) return;
  const [column, row, columns, rows] = cellsIn(map, shownWorld(m.view, m.size));
  if (columns * rows > MOST_SOLID) return;
  ctx.strokeStyle = OVERLAY_COLORS.collider;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  for (let r = row; r < row + rows; r++) {
    for (let c = column; c < column + columns; c++) {
      const tile = map.get(c, r);
      const b = tile >= 0 ? frameBounds(sheet, tile) : undefined;
      if (!b) continue;
      const [x, y] = [map.at.x + c * map.cell[0] + b[0], map.at.y + r * map.cell[1] + b[1]];
      ctx.rect(...onScreen(m, { minX: x, minY: y, maxX: x + b[2], maxY: y + b[3] }));
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

/** What a press is about to do, or is doing: the cells, and the tiles that would come there. */
function drawPaint(ctx: CanvasRenderingContext2D, m: OverlayModel, p: PaintOverlay): void {
  const { map, ghost } = p;
  if (ghost && map.sheet) {
    const { stamp, picture } = ghost;
    ctx.globalAlpha = 0.65;
    ctx.imageSmoothingEnabled = false;
    stamp.tiles.forEach((tile, i) => {
      if (tile < 0 || !map.sheet || tile >= frameCount(map.sheet)) return;
      const [sx, sy, sw, sh] = frameOf(map.sheet, tile);
      const [x, y] = [ghost.at[0] + (i % stamp.columns), ghost.at[1] + Math.floor(i / stamp.columns)];
      const box = cellsBox(map, [x, y, 1, 1]);
      ctx.drawImage(picture, sx, sy, sw, sh, ...onScreen(m, { ...box, maxX: box.minX + sw, maxY: box.minY + sh }));
    });
    ctx.globalAlpha = 1;
  }
  if (!p.cells) return;
  const [x, y, w, h] = onScreen(m, cellsBox(map, p.cells));
  ctx.lineWidth = 4;
  ctx.strokeStyle = sheer(INK.stage, 0.7);
  ctx.strokeRect(x, y, w, h);
  ctx.lineWidth = 2;
  ctx.strokeStyle = OVERLAY_COLORS[p.does];
  ctx.strokeRect(x, y, w, h);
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
  if (!v.quad && !v.collider && !v.tiles) {
    // Something with a place and nothing to see: a small diamond.
    ctx.strokeStyle = v.lamp === undefined ? OVERLAY_COLORS.marker : OVERLAY_COLORS.lamp;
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
  if (v.lamp !== undefined) {
    // How far it shines.
    const [x, y] = toScreen(view, size, v.world.x, v.world.y);
    ctx.strokeStyle = OVERLAY_COLORS.lamp;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(x, y, v.lamp * view.zoom, 0, Math.PI * 2);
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

/** One of several selected things: its outline, or a small ring where it is. */
function drawOther(ctx: CanvasRenderingContext2D, m: OverlayModel, v: Visual): void {
  const outline = outlineOf(v);
  ctx.strokeStyle = OVERLAY_COLORS.selected;
  ctx.lineWidth = 1.5;
  if (outline.length > 0) polygon(ctx, m.view, m.size, outline);
  else {
    const o = originOnScreen(v, m.view, m.size);
    ctx.beginPath();
    ctx.arc(o.x, o.y, 9, 0, Math.PI * 2);
  }
  ctx.stroke();
}

function drawFramed(ctx: CanvasRenderingContext2D, f: { x: number; y: number; to: Pt }): void {
  const box = [Math.min(f.x, f.to.x), Math.min(f.y, f.to.y), Math.abs(f.to.x - f.x), Math.abs(f.to.y - f.y)] as const;
  ctx.fillStyle = sheer(INK.ice, 0.12);
  ctx.fillRect(...box);
  ctx.strokeStyle = OVERLAY_COLORS.selected;
  ctx.lineWidth = 1;
  ctx.strokeRect(...box);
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
  ctx.fillStyle = sheer(INK.ice, 0.18);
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
