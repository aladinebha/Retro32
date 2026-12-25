/**
 * What the 2D viewport knows about the scene, worked out from the project's own data: where each entity is in the world
 * (the same composition the engine uses), the shapes it covers (sprite rectangle, text, collider, camera), which entity is
 * under a point, the handles of the active tool, and what a drag of a handle means. Everything is a plain function of the
 * project and the pointer, so it is tested without a browser; the tests also compare it with the engine's own numbers.
 *
 * Coordinates: the world is in the game's pixels, y down; angles are radians, clockwise on the screen.
 */
import { mapExtent, type RObject } from '@retro32/commands';
import { framePivot, frameRect as sheetFrameRect } from '@retro32/runtime';
import { assetsOf, type EntityView, type SceneView, shownFrame } from './project-view.ts';
import { defaultPivotOf } from './sheet-model.ts';
import { cellAt, cellsBox, type MapView, mapOf } from './tile-model.ts';
import { type Rect, type Size, toScreen, type View } from './view2d.ts';

export interface Pt {
  x: number;
  y: number;
}

/** A 2D transform: position, rotation and scale. */
export interface T2 {
  x: number;
  y: number;
  rotation: number;
  sx: number;
  sy: number;
}

export type Quad = readonly [Pt, Pt, Pt, Pt];

const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const pair = (v: unknown, fx: number, fy: number): [number, number] => (Array.isArray(v) && v.length >= 2 ? [num(v[0], fx), num(v[1], fy)] : [fx, fy]);
const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export function rotate(p: Pt, angle: number): Pt {
  if (angle === 0) return p;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

// -- transforms ------------------------------------------------------------------------------------

/** The entity's own (local) transform, or undefined when it has no Transform2D. */
export function localOf(components: { [name: string]: unknown }): T2 | undefined {
  if (components.Transform2D === undefined) return undefined;
  const t = obj(components.Transform2D);
  const [x, y] = pair(t.position, 0, 0);
  const [sx, sy] = pair(t.scale, 1, 1);
  return { x, y, rotation: num(t.rotation, 0), sx, sy };
}

/** The transform of a child in the world, given its parent's transform in the world (the engine's `compose2d`). */
export function compose(parent: T2, local: T2): T2 {
  const p = rotate({ x: local.x * parent.sx, y: local.y * parent.sy }, parent.rotation);
  return { x: parent.x + p.x, y: parent.y + p.y, rotation: parent.rotation + local.rotation, sx: parent.sx * local.sx, sy: parent.sy * local.sy };
}

/** The local transform that, under `parent`, puts an entity at `world`; the world transform itself when there is no parent. */
export function toLocal(parent: T2 | undefined, world: T2): T2 {
  if (!parent) return world;
  const d = rotate({ x: world.x - parent.x, y: world.y - parent.y }, -parent.rotation);
  return {
    x: parent.sx === 0 ? 0 : d.x / parent.sx,
    y: parent.sy === 0 ? 0 : d.y / parent.sy,
    rotation: world.rotation - parent.rotation,
    sx: parent.sx === 0 ? world.sx : world.sx / parent.sx,
    sy: parent.sy === 0 ? world.sy : world.sy / parent.sy,
  };
}

const MAX_DEPTH = 256;

/** The world transform of every entity of the scene that has a Transform2D. A parent without a Transform2D does not move its children. */
export function worldTransforms(scene: SceneView, override?: ReadonlyMap<number, T2>): Map<number, T2> {
  const byId = new Map(scene.entities.map((e) => [e.id, e]));
  const done = new Map<number, T2 | null>();
  const world = (id: number, depth: number): T2 | undefined => {
    const known = done.get(id);
    if (known !== undefined) return known ?? undefined;
    const e = byId.get(id);
    const local = e ? (override?.get(id) ?? localOf(e.components)) : undefined;
    if (!e || !local) {
      done.set(id, null);
      return undefined;
    }
    const parent = e.parent !== undefined && depth < MAX_DEPTH ? world(e.parent, depth + 1) : undefined;
    const w = parent ? compose(parent, local) : local;
    done.set(id, w);
    return w;
  };
  const out = new Map<number, T2>();
  for (const e of scene.entities) {
    const w = world(e.id, 0);
    if (w) out.set(e.id, w);
  }
  return out;
}

// -- the game's view -----------------------------------------------------------------------------

/** The part of the world the game's camera shows at the start, and the size of the game's picture. */
export interface GameFrame {
  cx: number;
  cy: number;
  /** The game's own zoom (picture pixels per world unit). */
  zoom: number;
  /** The game's picture in its own pixels. */
  vw: number;
  vh: number;
}

export const frameWidth = (f: GameFrame): number => f.vw / f.zoom;
export const frameHeight = (f: GameFrame): number => f.vh / f.zoom;
export const frameRect = (f: GameFrame): Rect => ({
  minX: f.cx - frameWidth(f) / 2,
  minY: f.cy - frameHeight(f) / 2,
  maxX: f.cx + frameWidth(f) / 2,
  maxY: f.cy + frameHeight(f) / 2,
});

/** The size of the game's 2D picture: `settings.render2d`, or the engine's default when a project has none. */
export function pictureSize(project: RObject): [number, number] {
  const r = obj(obj(project.settings).render2d);
  return [num(r.virtualWidth, 320), num(r.virtualHeight, 240)];
}

const fit = (c: number, lo: number, hi: number, half: number): number => (hi - lo <= 2 * half ? (lo + hi) / 2 : Math.min(hi - half, Math.max(lo + half, c)));

/** The engine's own rule for the camera: the Camera2D with the lowest id, centred on what it follows (or itself) plus its offset, kept inside its bounds. */
export function gameFrame(project: RObject, scene: SceneView, world: ReadonlyMap<number, T2>): GameFrame {
  const [vw, vh] = pictureSize(project);
  const cams = scene.entities.filter((e) => e.components.Camera2D !== undefined).sort((a, b) => a.id - b.id);
  const cam = cams[0];
  if (!cam) return { cx: vw / 2, cy: vh / 2, zoom: 1, vw, vh };
  const c = obj(cam.components.Camera2D);
  const zoom = num(c.zoom, 1);
  const own = world.get(cam.id) ?? { x: 0, y: 0 };
  const followed = typeof c.follow === 'number' ? world.get(c.follow) : undefined;
  const base = followed ?? own;
  const [ox, oy] = pair(c.offset, 0, 0);
  let cx = base.x + ox;
  let cy = base.y + oy;
  const b = c.bounds;
  if (Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === 'number') && obj(obj(project.settings).render2d).virtualWidth !== undefined) {
    const half = { x: vw / 2 / zoom, y: vh / 2 / zoom };
    cx = fit(cx, b[0] as number, b[2] as number, half.x);
    cy = fit(cy, b[1] as number, b[3] as number, half.y);
  }
  return { cx, cy, zoom, vw, vh };
}

// -- what is drawn ---------------------------------------------------------------------------------

export interface SpriteGeo {
  cell: [number, number];
  pivot: [number, number];
  flipX: boolean;
  flipY: boolean;
  layer: number;
  order: number;
  visible: boolean;
  /** Drawn in the game's picture (screen space) and not in the world. */
  hud: boolean;
}

/** The sprite of an entity: the size of the frame it shows, its pivot (the component's, the sheet's, or the project's default), and its draw order. */
export function spriteOf(project: RObject, e: EntityView): SpriteGeo | undefined {
  if (e.components.SpriteRenderer === undefined) return undefined;
  const s = obj(e.components.SpriteRenderer);
  const atlas = assetsOf(project, 'atlas').find((a) => a.id === s.atlas);
  const frame = shownFrame(atlas, e.components);
  const [, , width, height] = atlas ? sheetFrameRect(atlas, frame) : [0, 0, 1, 1];
  const dflt = framePivot(atlas ?? {}, frame, defaultPivotOf(project));
  return {
    cell: [width, height],
    pivot: pair(s.pivot, dflt[0], dflt[1]),
    flipX: s.flipX === true,
    flipY: s.flipY === true,
    layer: num(s.layer, 0),
    order: num(s.order, 0),
    visible: s.visible !== false,
    hud: s.space === 'screen',
  };
}

/** Where the engine puts the text of an entity, in pixels seen from the entity: left, top, right, bottom. */
export type TextBox = readonly [number, number, number, number];
/** What stands in for the size of a text while there is no engine to ask (no WebAssembly, no WebGL2). */
const SOME_TEXT: TextBox = [0, 0, 40, 12];

/** The text of an entity, in the form of a sprite that is as big as its words. A text without a letter has nothing to see. */
export function textOf(e: EntityView, box: TextBox = SOME_TEXT): SpriteGeo | undefined {
  if (e.components.Text2D === undefined) return undefined;
  const t = obj(e.components.Text2D);
  const [left, top, right, bottom] = box;
  if (right <= left || bottom <= top) return undefined;
  return {
    cell: [right - left, bottom - top],
    pivot: [-left, -top],
    flipX: false,
    flipY: false,
    layer: num(t.layer, 0),
    order: num(t.order, 0),
    visible: t.visible !== false,
    hud: t.space === 'screen',
  };
}

/** What an entity shows as one picture: its sprite, its text, or a button that is both. */
function pictureOf(project: RObject, e: EntityView, box: TextBox | undefined): SpriteGeo | undefined {
  const sprite = spriteOf(project, e);
  const text = textOf(e, box);
  if (!sprite || !text) return sprite ?? text;
  if (sprite.hud !== text.hud || !text.visible) return sprite;
  if (!sprite.visible) return text;
  const side = (flip: boolean, pivot: number, cell: number): [number, number] => (flip ? [pivot - cell, pivot] : [-pivot, cell - pivot]);
  const [left, right] = side(sprite.flipX, sprite.pivot[0], sprite.cell[0]);
  const [top, bottom] = side(sprite.flipY, sprite.pivot[1], sprite.cell[1]);
  const x = Math.min(left, -text.pivot[0]);
  const y = Math.min(top, -text.pivot[1]);
  const front = sprite.layer * 65536 + sprite.order > text.layer * 65536 + text.order ? sprite : text;
  return {
    ...front,
    flipX: false,
    flipY: false,
    pivot: [-x, -y],
    cell: [Math.max(right, text.cell[0] - text.pivot[0]) - x, Math.max(bottom, text.cell[1] - text.pivot[1]) - y],
  };
}

/** The four corners of a sprite (top-left, top-right, bottom-right, bottom-left of its picture) at a transform; the arithmetic of the renderer. */
export function quadOf(t: T2, s: SpriteGeo): Quad {
  const sx = t.sx * (s.flipX ? -1 : 1);
  const sy = t.sy * (s.flipY ? -1 : 1);
  const x0 = -s.pivot[0];
  const y0 = -s.pivot[1];
  const x1 = s.cell[0] - s.pivot[0];
  const y1 = s.cell[1] - s.pivot[1];
  const c = Math.cos(t.rotation);
  const n = Math.sin(t.rotation);
  const corner = (lx: number, ly: number): Pt => ({ x: t.x + lx * sx * c - ly * sy * n, y: t.y + lx * sx * n + ly * sy * c });
  return [corner(x0, y0), corner(x1, y0), corner(x1, y1), corner(x0, y1)];
}

export type ColliderGeo =
  | { kind: 'rect'; cx: number; cy: number; hw: number; hh: number; trigger: boolean }
  | { kind: 'circle'; cx: number; cy: number; r: number; trigger: boolean };

/** A collider is at the entity's world position plus its offset; rotation and scale do not change it. */
export function colliderOf(e: EntityView, world: T2): ColliderGeo | undefined {
  if (e.components.Collider2D === undefined) return undefined;
  const c = obj(e.components.Collider2D);
  const [ox, oy] = pair(c.offset, 0, 0);
  const cx = world.x + ox;
  const cy = world.y + oy;
  const trigger = c.trigger === true;
  if (c.shape === 'circle') return { kind: 'circle', cx, cy, r: Math.max(0.01, num(c.radius, 8)), trigger };
  const [w, h] = pair(c.size, 16, 16);
  return { kind: 'rect', cx, cy, hw: Math.max(0.005, w / 2), hh: Math.max(0.005, h / 2), trigger };
}

/** One entity as the viewport sees it. */
export interface Visual {
  id: number;
  /** In the viewport's world (for a sprite of the game's picture, mapped to where that picture is). */
  world: T2;
  quad: Quad | undefined;
  /** What it shows: its sprite, its text, or both as one. */
  sprite: SpriteGeo | undefined;
  collider: ColliderGeo | undefined;
  camera: boolean;
  hud: boolean;
  /** It is a lamp that shines this far. */
  lamp?: number | undefined;
  /** Its tile map, and the box that holds all its tiles (undefined while it has none). */
  map?: MapView | undefined;
  tiles?: Rect | undefined;
}

/** Maps a point of the game's picture (HUD, in picture pixels from its top-left) to the world, where the game frame is. */
export function hudToWorld(frame: GameFrame, p: Pt): Pt {
  const r = frameRect(frame);
  return { x: r.minX + p.x / frame.zoom, y: r.minY + p.y / frame.zoom };
}

/** The extent of a map is worked out once for its tiles: a drag asks for the shapes of the scene again and again. */
const extents = new WeakMap<object, ReturnType<typeof mapExtent> | null>();
function extentOf(map: MapView): ReturnType<typeof mapExtent> {
  let known = extents.get(map.chunks);
  if (known === undefined) {
    known = mapExtent(map.chunks) ?? null;
    extents.set(map.chunks, known);
  }
  return known ?? undefined;
}

/** Every entity of the scene that has a Transform2D, with the shapes it covers. `texts` is where the engine says that the texts are. */
export function visualsOf(
  project: RObject,
  scene: SceneView,
  world: ReadonlyMap<number, T2>,
  frame: GameFrame,
  texts: ReadonlyMap<number, TextBox> = new Map(),
): Visual[] {
  const out: Visual[] = [];
  for (const e of scene.entities) {
    const w = world.get(e.id);
    if (!w) continue;
    const sprite = pictureOf(project, e, texts.get(e.id));
    const map = mapOf(project, e, w);
    const extent = map && extentOf(map);
    const hud = sprite?.hud === true || (e.components.ParticleEmitter as { space?: string } | undefined)?.space === 'screen';
    const light = e.components.Light as { kind?: string; range?: number } | undefined;
    let at = w;
    if (hud) {
      const p = hudToWorld(frame, w);
      at = { x: p.x, y: p.y, rotation: w.rotation, sx: w.sx / frame.zoom, sy: w.sy / frame.zoom };
    }
    out.push({
      id: e.id,
      world: at,
      sprite,
      quad: sprite ? quadOf(at, sprite) : undefined,
      collider: hud ? undefined : colliderOf(e, w),
      camera: e.components.Camera2D !== undefined,
      hud,
      ...(light?.kind === 'lamp' ? { lamp: light.range ?? 64 } : {}),
      ...(map ? { map, tiles: extent && cellsBox(map, extent) } : {}),
    });
  }
  return out;
}

// -- picking ---------------------------------------------------------------------------------------

/** Whether `p` is inside the convex quadrilateral (either winding, so flipped sprites work). */
export function inQuad(q: Quad, p: Pt): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i] as Pt;
    const b = q[(i + 1) % 4] as Pt;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross === 0) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function inCollider(c: ColliderGeo, p: Pt, slop: number): boolean {
  if (c.kind === 'circle') return Math.hypot(p.x - c.cx, p.y - c.cy) <= c.r + slop;
  return Math.abs(p.x - c.cx) <= c.hw + slop && Math.abs(p.y - c.cy) <= c.hh + slop;
}

const area = (c: ColliderGeo): number => (c.kind === 'circle' ? Math.PI * c.r * c.r : 4 * c.hw * c.hh);

/**
 * The entities under a world point, the one on top first. A sprite on screen comes before anything else (the game's
 * picture on top of the world, then by layer, order and id, as they are drawn), and so does a tile map where it has a tile
 * (behind the sprites of its own layer and order, as it is drawn); then colliders and cameras, smallest first; then what is
 * switched off; then entities that have nothing to see, by how close they are. `slop` is how far (in world units) a click
 * may miss a thin shape or a marker.
 */
export function pickAll(visuals: readonly Visual[], p: Pt, slop: number): number[] {
  const hits: { id: number; rank: number; key: number; tie: number }[] = [];
  for (const v of visuals) {
    const inSprite = v.quad !== undefined && inQuad(v.quad, p);
    if (inSprite && v.sprite?.visible) {
      const draw = v.sprite.layer * 65536 + v.sprite.order;
      hits.push({ id: v.id, rank: 0, key: -((v.hud ? 1e12 : 0) + draw), tie: -v.id });
      continue;
    }
    const onTile = v.map !== undefined && v.map.get(...cellAt(v.map, p)) >= 0;
    if (onTile && v.map?.visible) {
      hits.push({ id: v.id, rank: 0, key: -(v.map.layer * 65536 + v.map.order), tie: 1e12 - v.id });
      continue;
    }
    if (v.collider && inCollider(v.collider, p, slop)) {
      hits.push({ id: v.id, rank: 1, key: area(v.collider), tie: -v.id });
      continue;
    }
    if (v.camera && Math.hypot(p.x - v.world.x, p.y - v.world.y) <= slop * 1.2) {
      hits.push({ id: v.id, rank: 1, key: 0, tie: -v.id });
      continue;
    }
    if (inSprite || onTile) {
      hits.push({ id: v.id, rank: 2, key: -v.id, tie: 0 });
      continue;
    }
    if (!v.quad && !v.collider && !v.tiles && Math.hypot(p.x - v.world.x, p.y - v.world.y) <= slop) {
      hits.push({ id: v.id, rank: 3, key: Math.hypot(p.x - v.world.x, p.y - v.world.y), tie: -v.id });
    }
  }
  hits.sort((a, b) => a.rank - b.rank || a.key - b.key || a.tie - b.tie);
  return hits.map((h) => h.id);
}

/**
 * What a click at `p` selects. The selected entity is kept when the click is on it (so it can be dragged); a second
 * click on it, without moving, passes to the entity below it (`cycle`).
 */
export function chooseTarget(candidates: readonly number[], selected: number | undefined, cycle: boolean): number | undefined {
  if (candidates.length === 0) return undefined;
  const at = selected === undefined ? -1 : candidates.indexOf(selected);
  if (at < 0) return candidates[0];
  return cycle ? candidates[(at + 1) % candidates.length] : selected;
}

/** The distance from `p` to the closest point of the closed polygon's edges. */
function distanceToEdges(poly: readonly Pt[], p: Pt): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i] as Pt;
    const b = poly[(i + 1) % poly.length] as Pt;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/**
 * The entity whose shape is closest to `p`, when one is within `reach` world units: for a finger that lands next to a
 * small sprite. Entities with no shape count by their position. Undefined when nothing is that close.
 */
export function nearestTo(visuals: readonly Visual[], p: Pt, reach: number): number | undefined {
  let best: { id: number; d: number } | undefined;
  for (const v of visuals) {
    // What is next to a level is not the level: a map is hit where it has a tile.
    if (v.tiles && !v.sprite && !v.collider) continue;
    if (v.sprite && !v.sprite.visible && !v.collider) continue;
    const poly = outlineOf(v);
    const d = poly.length >= 2 ? distanceToEdges(poly, p) : Math.hypot(p.x - v.world.x, p.y - v.world.y);
    if (d <= reach && (!best || d < best.d)) best = { id: v.id, d };
  }
  return best?.id;
}

// -- shapes to draw ----------------------------------------------------------------------------------

const corners = (r: Rect): Pt[] => [
  { x: r.minX, y: r.minY },
  { x: r.maxX, y: r.minY },
  { x: r.maxX, y: r.maxY },
  { x: r.minX, y: r.maxY },
];

/** The outline of what an entity covers, as a closed polygon (a circle has 40 sides); empty for an entity with no shape. */
export function outlineOf(v: Visual): Pt[] {
  if (v.quad) return [...v.quad];
  if (v.tiles) return corners(v.tiles);
  const c = v.collider;
  if (!c) return [];
  if (c.kind === 'rect') return corners({ minX: c.cx - c.hw, minY: c.cy - c.hh, maxX: c.cx + c.hw, maxY: c.cy + c.hh });
  return Array.from({ length: 40 }, (_, i) => ({ x: c.cx + c.r * Math.cos((i / 40) * 2 * Math.PI), y: c.cy + c.r * Math.sin((i / 40) * 2 * Math.PI) }));
}

/** The middle of what an entity covers, or where it is when it has no shape. */
export function middleOf(v: Visual): Pt {
  const poly = outlineOf(v);
  if (poly.length === 0) return { x: v.world.x, y: v.world.y };
  const [xs, ys] = [poly.map((p) => p.x), poly.map((p) => p.y)];
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** The box that holds everything the scene shows, for "fit all"; undefined for an empty scene. */
export function contentBounds(visuals: readonly Visual[]): Rect | undefined {
  let r: Rect | undefined;
  const add = (x: number, y: number): void => {
    r = r
      ? { minX: Math.min(r.minX, x), minY: Math.min(r.minY, y), maxX: Math.max(r.maxX, x), maxY: Math.max(r.maxY, y) }
      : { minX: x, minY: y, maxX: x, maxY: y };
  };
  for (const v of visuals) {
    if (v.hud) continue;
    const poly = outlineOf(v);
    if (poly.length === 0) add(v.world.x, v.world.y);
    for (const p of poly) add(p.x, p.y);
  }
  return r;
}

// -- tools and handles -------------------------------------------------------------------------------

export type Tool = 'move' | 'rotate' | 'scale' | 'pan';
export type HandleId =
  | 'move'
  | 'moveX'
  | 'moveY'
  | 'rotate'
  | 'scale-nw'
  | 'scale-n'
  | 'scale-ne'
  | 'scale-e'
  | 'scale-se'
  | 'scale-s'
  | 'scale-sw'
  | 'scale-w';

/** A handle on the screen: a dot with a hit radius, or (the rotation handle) a ring around the entity. */
export interface Handle {
  id: HandleId;
  x: number;
  y: number;
  /** Hit radius in CSS pixels; at least 22 so that the target is 44 pixels wide. */
  r: number;
  /** A ring of radius `ring` around (x, y) instead of a dot. */
  ring?: number;
}

export const HANDLE_RADIUS = 22;
export const ARROW_LENGTH = 64;
export const RING_RADIUS = 72;
/** The least size (CSS pixels) of the box whose corners are the scale handles. */
export const MIN_BOX = 72;

/** The point of the entity that the tools work on, on the screen. */
export function originOnScreen(v: Visual, view: View, size: Size): Pt {
  const [x, y] = toScreen(view, size, v.world.x, v.world.y);
  return { x, y };
}

/** The scale handles sit on a box around the entity, turned with it; the box is at least `MIN_BOX` pixels so that it can be hit. */
export function scaleBox(v: Visual, view: View, size: Size): { corners: Quad; centre: Pt } {
  const o = originOnScreen(v, view, size);
  let half = { x: MIN_BOX / 2, y: MIN_BOX / 2 };
  if (v.quad) {
    // The sprite's extent in its own axes, on the screen.
    const inv = -v.world.rotation;
    const pts = v.quad.map((p) => {
      const [sx, sy] = toScreen(view, size, p.x, p.y);
      return rotate({ x: sx - o.x, y: sy - o.y }, inv);
    });
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    half = { x: Math.max(MIN_BOX / 2, (maxX - minX) / 2), y: Math.max(MIN_BOX / 2, (maxY - minY) / 2) };
    const at = (sx: number, sy: number): Pt => {
      const r = rotate({ x: cx + sx * half.x, y: cy + sy * half.y }, v.world.rotation);
      return { x: o.x + r.x, y: o.y + r.y };
    };
    return { corners: [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], centre: at(0, 0) };
  }
  const at = (sx: number, sy: number): Pt => {
    const r = rotate({ x: sx * half.x, y: sy * half.y }, v.world.rotation);
    return { x: o.x + r.x, y: o.y + r.y };
  };
  return { corners: [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], centre: at(0, 0) };
}

/** The handles of the active tool for the selected entity, in screen pixels. */
export function handlesFor(tool: Tool, v: Visual | undefined, view: View, size: Size): Handle[] {
  if (!v || tool === 'pan') return [];
  // The engine draws a tile map upright and at its own size, whatever its transform says.
  if (v.map && !v.sprite && tool !== 'move') return [];
  const o = originOnScreen(v, view, size);
  if (tool === 'move') {
    return [
      { id: 'moveX', x: o.x + ARROW_LENGTH, y: o.y, r: HANDLE_RADIUS },
      { id: 'moveY', x: o.x, y: o.y + ARROW_LENGTH, r: HANDLE_RADIUS },
      { id: 'move', x: o.x, y: o.y, r: HANDLE_RADIUS },
    ];
  }
  if (tool === 'rotate') return [{ id: 'rotate', x: o.x, y: o.y, r: HANDLE_RADIUS, ring: RING_RADIUS }];
  const [nw, ne, se, sw] = scaleBox(v, view, size).corners;
  const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const edge: [HandleId, Pt][] = [
    ['scale-n', mid(nw, ne)],
    ['scale-e', mid(ne, se)],
    ['scale-s', mid(se, sw)],
    ['scale-w', mid(sw, nw)],
  ];
  const corner: [HandleId, Pt][] = [
    ['scale-nw', nw],
    ['scale-ne', ne],
    ['scale-se', se],
    ['scale-sw', sw],
  ];
  return [...corner, ...edge].map(([id, p]) => ({ id, x: p.x, y: p.y, r: HANDLE_RADIUS }));
}

/** The handle under a screen point: the nearest dot or the ring the point is on. */
export function hitHandle(handles: readonly Handle[], sx: number, sy: number): Handle | undefined {
  let best: { h: Handle; d: number } | undefined;
  for (const h of handles) {
    const dist = Math.hypot(sx - h.x, sy - h.y);
    const d = h.ring === undefined ? dist : Math.abs(dist - h.ring);
    if (d <= h.r && (!best || d < best.d)) best = { h, d };
  }
  return best?.h;
}

// -- dragging ----------------------------------------------------------------------------------------

export interface DragStart {
  /** The entity's transform in the world and its parent's, when the drag began. */
  world: T2;
  parent: T2 | undefined;
  /** Where the pointer was, in the world. */
  pointer: Pt;
}

export interface Snapping {
  /** The grid step in world units; 0 for no snapping. */
  grid: number;
  /** Degrees; 0 for none. */
  degrees: number;
  /** The scale step; 0 for none. */
  scale: number;
}

export const NO_SNAP: Snapping = { grid: 0, degrees: 0, scale: 0 };
export const SNAP_DEGREES = 15;
export const SNAP_SCALE = 0.25;

const snapTo = (v: number, step: number): number => (step > 0 ? Math.round(v / step) * step : v);

/** Moving: the entity keeps the same offset from the pointer. `axis` locks the movement to one direction. */
export function dragMove(start: DragStart, pointer: Pt, snap: Snapping, axis?: 'x' | 'y'): T2 {
  let x = start.world.x + (pointer.x - start.pointer.x);
  let y = start.world.y + (pointer.y - start.pointer.y);
  if (axis === 'x') y = start.world.y;
  if (axis === 'y') x = start.world.x;
  if (axis !== 'y') x = snapTo(x, snap.grid);
  if (axis !== 'x') y = snapTo(y, snap.grid);
  return { ...start.world, x, y };
}

const wrap = (a: number): number => {
  let r = a;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r <= -Math.PI) r += 2 * Math.PI;
  return r;
};

/** Rotating about the entity's position: it turns by the angle the pointer has moved around it. */
export function dragRotate(start: DragStart, pointer: Pt, snap: Snapping): T2 {
  const a0 = Math.atan2(start.pointer.y - start.world.y, start.pointer.x - start.world.x);
  const a1 = Math.atan2(pointer.y - start.world.y, pointer.x - start.world.x);
  let rotation = start.world.rotation + wrap(a1 - a0);
  if (snap.degrees > 0) {
    const step = (snap.degrees * Math.PI) / 180;
    rotation = snapTo(rotation, step);
  }
  return { ...start.world, rotation: wrap(rotation) };
}

const MIN_FACTOR = 0.02;

/** Scaling about the entity's position, along its own axes: a corner scales both together, an edge one axis. */
export function dragScale(start: DragStart, pointer: Pt, handle: HandleId, snap: Snapping): T2 {
  const local = (p: Pt): Pt => rotate({ x: p.x - start.world.x, y: p.y - start.world.y }, -start.world.rotation);
  const u0 = local(start.pointer);
  const u = local(pointer);
  const ratio = (a: number, b: number): number => {
    if (Math.abs(b) < 1e-6) return 1;
    const f = a / b;
    return Math.abs(f) < MIN_FACTOR ? (f < 0 ? -MIN_FACTOR : MIN_FACTOR) : f;
  };
  let fx = 1;
  let fy = 1;
  if (handle === 'scale-e' || handle === 'scale-w') fx = ratio(u.x, u0.x);
  else if (handle === 'scale-n' || handle === 'scale-s') fy = ratio(u.y, u0.y);
  else {
    const d = u0.x * u0.x + u0.y * u0.y;
    const f = d < 1e-9 ? 1 : (u.x * u0.x + u.y * u0.y) / d;
    fx = fy = Math.abs(f) < MIN_FACTOR ? (f < 0 ? -MIN_FACTOR : MIN_FACTOR) : f;
  }
  let sx = start.world.sx * fx;
  let sy = start.world.sy * fy;
  if (snap.scale > 0) {
    const keep = (v: number, was: number): number => {
      const s = snapTo(v, snap.scale);
      return s === 0 ? (was < 0 ? -snap.scale : snap.scale) : s;
    };
    if (fx !== 1) sx = keep(sx, start.world.sx);
    if (fy !== 1) sy = keep(sy, start.world.sy);
  }
  return { ...start.world, sx, sy };
}

const round = (v: number, places: number): number => {
  const f = 10 ** places;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

/** Values of an entity's Transform2D (the names the project uses). */
export interface TransformPatch {
  position?: [number, number];
  rotation?: number;
  scale?: [number, number];
}

/** The change to the entity's Transform2D that a drag amounts to: only what the tool changed, in the entity's own (local) values. */
export function transformPatch(tool: 'move' | 'rotate' | 'scale', start: DragStart, end: T2): TransformPatch {
  const local = toLocal(start.parent, end);
  if (tool === 'move') return { position: [round(local.x, 3), round(local.y, 3)] };
  if (tool === 'rotate') return { rotation: round(local.rotation, 5) };
  return { scale: [round(local.sx, 4), round(local.sy, 4)] };
}

/** `local` with the values of a patch put in (the patch is what the project will hold, so the picture can show it before it is committed). */
export function withPatch(local: T2, patch: TransformPatch): T2 {
  return {
    x: patch.position?.[0] ?? local.x,
    y: patch.position?.[1] ?? local.y,
    rotation: patch.rotation ?? local.rotation,
    sx: patch.scale?.[0] ?? local.sx,
    sy: patch.scale?.[1] ?? local.sy,
  };
}
