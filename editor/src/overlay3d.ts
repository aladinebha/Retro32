/**
 * What the 3D viewport draws over the picture, on a canvas of its own: the floor grid, the helpers of cameras and lights, collision
 * shapes, the outline of the selected entity, the handles of the tool and a small axes widget. The engine's picture is drawn
 * underneath by the engine's renderer; everything here is lines and handles, worked out in `geometry3d.ts` and `gizmo3d.ts` and
 * projected with the same camera, so they land where the picture's things are. Lines have no depth test (they are on top of the
 * picture): that is what lets a handle be reached when something is in front of it.
 *
 * Lengths are CSS pixels (the context is scaled by `ratio`, the canvas's device pixels per CSS pixel).
 */
import { type BoneLine, JOINT_PX } from './bones3d.ts';
import { arrowSegments, boxSegments, colliderSegments, crossSegments, frustumSegments, type OutlineOptions, type Seg3, type Visual3 } from './geometry3d.ts';
import type { Gizmo, GizmoHandle, HandleId3 } from './gizmo3d.ts';
import type { Vec3 } from './math.ts';
import { dot } from './math3d.ts';
import { drawReadout, OVERLAY_COLORS } from './overlay2d.ts';
import { canvasFont, INK, LETTERS, sheer } from './ui/ink.ts';
import type { Size } from './view2d.ts';
import { type Cam, clipSegment, projectPoint, segmentOnScreen } from './view3d.ts';

export const OVERLAY3_COLORS = {
  ...OVERLAY_COLORS,
  axisZ: INK.axisZ,
  light: INK.lamp,
  bone: INK.text,
  boneInk: sheer(INK.stage, 0.7),
  key: INK.look,
} as const;

const AXIS_COLOURS = [OVERLAY3_COLORS.moveX, OVERLAY3_COLORS.moveY, OVERLAY3_COLORS.axisZ] as const;

export interface Overlay3Model {
  size: Size;
  /** Device pixels per CSS pixel of the canvas. */
  ratio: number;
  cam: Cam;
  grid: { show: boolean; step: number };
  /** Draw the collision shapes of every entity (the selected entity's are always drawn). */
  colliders: boolean;
  visuals: readonly Visual3[];
  selected: Visual3 | undefined;
  /** The rest of the selection. */
  others: readonly Visual3[];
  /** How far the axes are below the top, where tools float over the picture. */
  axesBelow: number;
  /** The sizes the helpers are drawn at (see `OutlineOptions`; its `collider` is not used here). */
  outline: OutlineOptions;
  /** Draw the box of every mesh (there is no picture to show them). */
  boxes: boolean;
  gizmo: Gizmo | undefined;
  /** The handle being dragged, if any. */
  active: HandleId3 | undefined;
  /** The bones of a character: which are drawn, which have a key at the moment that is shown (by their names), and which is selected. */
  bones: { lines: readonly BoneLine[]; keyed: ReadonlySet<string | null>; selected: number | undefined };
  /** A line of text next to the pointer while something is dragged. */
  readout: { text: string; at: { x: number; y: number } } | undefined;
}

export function drawOverlay3(ctx: CanvasRenderingContext2D, m: Overlay3Model): void {
  ctx.setTransform(m.ratio, 0, 0, m.ratio, 0, 0);
  ctx.clearRect(0, 0, m.size.width, m.size.height);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.setLineDash([]);
  if (m.grid.show) drawGrid(ctx, m);
  for (const v of m.visuals) if (v.id !== m.selected?.id) drawShapes(ctx, m, v);
  for (const v of m.others) drawOther(ctx, m, v);
  if (m.selected) drawSelected(ctx, m, m.selected);
  drawBones(ctx, m);
  drawGizmo(ctx, m);
  drawAxes(ctx, m);
  if (m.readout) drawReadout(ctx, m.readout, m.size);
}

// -- lines ------------------------------------------------------------------------------------------------

/** Strokes world segments with the style that is set; the parts behind the camera are cut away. */
function strokeSegments(ctx: CanvasRenderingContext2D, cam: Cam, segs: readonly Seg3[]): void {
  ctx.beginPath();
  for (const [a, b] of segs) {
    const s = segmentOnScreen(cam, a, b);
    if (!s) continue;
    ctx.moveTo(s[0], s[1]);
    ctx.lineTo(s[2], s[3]);
  }
  ctx.stroke();
}

// -- the floor ------------------------------------------------------------------------------------------------

/** The floor grid: whole steps around the point looked at, fading away from it, with the world's x and z axes through the origin. */
function drawGrid(ctx: CanvasRenderingContext2D, m: Overlay3Model): void {
  const { cam, grid } = m;
  const step = grid.step;
  if (!(step > 0)) return;
  const N = 24;
  const t = cam.view.target;
  const cx = Math.round(t[0] / step);
  const cz = Math.round(t[2] / step);
  const reach = N * step;
  // Lines are drawn a step at a time, so that each piece can be as faint as its distance from the middle says: four levels of faintness, each one stroke.
  const LEVELS = 4;
  const ALPHA = { minor: [0.02, 0.045, 0.075, 0.1], major: [0.05, 0.1, 0.16, 0.22] } as const;
  const paths: { minor: [number, number, number, number][][]; major: [number, number, number, number][][] } = {
    minor: Array.from({ length: LEVELS }, () => []),
    major: Array.from({ length: LEVELS }, () => []),
  };
  const piece = (kind: 'minor' | 'major', a: Vec3, b: Vec3): void => {
    const mid = Math.hypot((a[0] + b[0]) / 2 - t[0], (a[2] + b[2]) / 2 - t[2]);
    const level = Math.min(LEVELS - 1, Math.max(0, Math.floor((1 - Math.min(1, mid / reach)) * LEVELS)));
    const s = segmentOnScreen(cam, a, b);
    if (s) (paths[kind][level] as [number, number, number, number][]).push(s);
  };
  for (let i = -N; i <= N; i++) {
    const gx = cx + i;
    const gz = cz + i;
    const kindX = gx % 4 === 0 ? 'major' : 'minor';
    const kindZ = gz % 4 === 0 ? 'major' : 'minor';
    for (let k = -N; k < N; k++) {
      // The line x = gx · step, along z; and the line z = gz · step, along x.
      piece(kindX, [gx * step, 0, (cz + k) * step], [gx * step, 0, (cz + k + 1) * step]);
      piece(kindZ, [(cx + k) * step, 0, gz * step], [(cx + k + 1) * step, 0, gz * step]);
    }
  }
  ctx.lineWidth = 1;
  for (const kind of ['minor', 'major'] as const) {
    for (let level = 0; level < LEVELS; level++) {
      const list = paths[kind][level] as [number, number, number, number][];
      if (list.length === 0) continue;
      ctx.strokeStyle = sheer(INK.text, ALPHA[kind][level] as number);
      ctx.beginPath();
      for (const s of list) {
        ctx.moveTo(s[0], s[1]);
        ctx.lineTo(s[2], s[3]);
      }
      ctx.stroke();
    }
  }
  // The world's axes through the origin, as far as the grid goes (or a little further when the origin is outside it).
  const far = Math.max(reach, Math.abs(cx * step) + reach, Math.abs(cz * step) + reach);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = OVERLAY3_COLORS.axisX;
  strokeSegments(ctx, cam, [
    [
      [-far, 0, 0],
      [far, 0, 0],
    ],
  ]);
  ctx.strokeStyle = OVERLAY3_COLORS.axisZ;
  strokeSegments(ctx, cam, [
    [
      [0, 0, -far],
      [0, 0, far],
    ],
  ]);
}

// -- entities ----------------------------------------------------------------------------------------------

function colliderStyle(ctx: CanvasRenderingContext2D, trigger: boolean): void {
  ctx.strokeStyle = trigger ? OVERLAY3_COLORS.trigger : OVERLAY3_COLORS.collider;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
}

/** What is drawn for an entity that is not selected: only what the picture does not show (see `shapesOf3`), plus the box of a mesh when there is no picture. */
function drawShapes(ctx: CanvasRenderingContext2D, m: Overlay3Model, v: Visual3): void {
  const { cam, outline } = m;
  if (v.camera) {
    ctx.strokeStyle = OVERLAY3_COLORS.camera;
    ctx.lineWidth = v.camera.active ? 2 : 1.25;
    strokeSegments(ctx, cam, frustumSegments(v.camera, outline.aspect, outline.depth));
    return;
  }
  if (v.light) {
    ctx.strokeStyle = OVERLAY3_COLORS.light;
    ctx.lineWidth = 1.75;
    strokeSegments(ctx, cam, [...arrowSegments(v.light.at, v.light.direction, outline.locator * 4), ...crossSegments(v.light.at, outline.locator * 0.6)]);
    return;
  }
  if (v.mesh && (m.boxes || !v.mesh.visible)) {
    // Without a picture the box stands for the mesh; a mesh that is switched off is not in the picture, and its box shows where it is.
    ctx.strokeStyle = OVERLAY3_COLORS.marker;
    ctx.lineWidth = 1.25;
    ctx.setLineDash(v.mesh.visible ? [] : [3, 3]);
    strokeSegments(ctx, cam, boxSegments(v.world, v.mesh.shape.min, v.mesh.shape.max));
    ctx.setLineDash([]);
  }
  if (v.collider && m.colliders) {
    colliderStyle(ctx, v.collider.trigger);
    strokeSegments(ctx, cam, colliderSegments(v.collider));
    ctx.setLineDash([]);
  }
  if (!v.mesh && !v.bone && !(v.collider && m.colliders)) {
    ctx.strokeStyle = OVERLAY3_COLORS.marker;
    ctx.lineWidth = 1.5;
    strokeSegments(ctx, cam, crossSegments(v.world.position, outline.locator));
  }
}

function drawSelected(ctx: CanvasRenderingContext2D, m: Overlay3Model, v: Visual3): void {
  const { cam, outline } = m;
  if (v.collider) {
    colliderStyle(ctx, v.collider.trigger);
    strokeSegments(ctx, cam, colliderSegments(v.collider));
    ctx.setLineDash([]);
  }
  ctx.strokeStyle = OVERLAY3_COLORS.selected;
  ctx.lineWidth = 2;
  if (v.camera) {
    strokeSegments(ctx, cam, frustumSegments(v.camera, outline.aspect, outline.depth));
    return;
  }
  if (v.light) {
    strokeSegments(ctx, cam, [...arrowSegments(v.light.at, v.light.direction, outline.locator * 4), ...crossSegments(v.light.at, outline.locator * 0.6)]);
    return;
  }
  if (v.mesh) strokeSegments(ctx, cam, boxSegments(v.world, v.mesh.shape.min, v.mesh.shape.max));
  // Where it is. A bone shows that itself.
  if (v.bone) return;
  strokeSegments(ctx, cam, crossSegments(v.world.position, outline.locator * (v.mesh ? 0.6 : 1)));
}

/** One of several selected things: its box, or a cross where it is. */
function drawOther(ctx: CanvasRenderingContext2D, m: Overlay3Model, v: Visual3): void {
  ctx.strokeStyle = OVERLAY3_COLORS.selected;
  ctx.lineWidth = 1.5;
  strokeSegments(ctx, m.cam, v.mesh ? boxSegments(v.world, v.mesh.shape.min, v.mesh.shape.max) : crossSegments(v.world.position, m.outline.locator));
}

// -- bones ---------------------------------------------------------------------------------------------------

/**
 * The bones of a character, over its body: each a slim kite from where it turns to where it ends, dark at its edge so that it can be seen on light and on
 * dark shapes. A bone that has a key at the moment that is shown has an amber joint.
 */
function drawBones(ctx: CanvasRenderingContext2D, m: Overlay3Model): void {
  const { lines, keyed, selected } = m.bones;
  // On a small figure the joints are small, so that something is left to be seen of it.
  const longest = Math.max(0, ...lines.map((b) => (b.end ? pixelsBetween(m.cam, b.joint, b.end) : 0)));
  const dot = Math.max(1.5, Math.min(JOINT_PX - 1, longest * 0.09));
  // The selected one last, so that it lies on top of the others.
  for (const b of [...lines].sort((p, q) => Number(p.id === selected) - Number(q.id === selected))) {
    const on = b.id === selected;
    const colour = on ? OVERLAY3_COLORS.selected : OVERLAY3_COLORS.bone;
    const joint = projectPoint(m.cam, b.joint);
    if (!joint.front) continue;
    const cut = b.end && segmentOnScreen(m.cam, b.joint, b.end);
    if (cut) {
      const [ax, ay, bx, by] = cut;
      const len = Math.hypot(bx - ax, by - ay);
      if (len > 1) {
        const [dx, dy] = [(bx - ax) / len, (by - ay) / len];
        const wide = Math.min(on ? 7 : 5, len * 0.22);
        const neck = Math.min(16, len * 0.25);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax + dx * neck - dy * wide, ay + dy * neck + dx * wide);
        ctx.lineTo(bx, by);
        ctx.lineTo(ax + dx * neck + dy * wide, ay + dy * neck - dx * wide);
        ctx.closePath();
        ctx.fillStyle = on ? sheer(INK.ice, 0.4) : sheer(INK.text, 0.16);
        ctx.fill();
        outlined(ctx, colour, on ? 2 : Math.min(1.25, dot * 0.5));
      }
    }
    ctx.beginPath();
    ctx.arc(joint.x, joint.y, on ? dot + 2 : dot, 0, Math.PI * 2);
    ctx.fillStyle = keyed.has(b.name) ? OVERLAY3_COLORS.key : colour;
    ctx.fill();
    ctx.strokeStyle = OVERLAY3_COLORS.boneInk;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

const pixelsBetween = (cam: Cam, a: Vec3, b: Vec3): number => {
  const s = segmentOnScreen(cam, a, b);
  return s ? Math.hypot(s[2] - s[0], s[3] - s[1]) : 0;
};

/** Strokes the path that is set, with a dark edge. */
function outlined(ctx: CanvasRenderingContext2D, colour: string, width: number): void {
  ctx.strokeStyle = OVERLAY3_COLORS.boneInk;
  ctx.lineWidth = width + 2;
  ctx.stroke();
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
}

// -- handles ------------------------------------------------------------------------------------------------

const colourOf = (h: GizmoHandle): string => {
  if (h.id === 'aim') return OVERLAY3_COLORS.light;
  if (h.axis === undefined) return OVERLAY3_COLORS.handle;
  return AXIS_COLOURS[h.axis];
};

function drawGizmo(ctx: CanvasRenderingContext2D, m: Overlay3Model): void {
  const g = m.gizmo;
  if (!g) return;
  const { cam } = m;
  const origin = projectPoint(cam, g.origin);
  if (g.tool === 'rotate' || g.subject.kind === 'light') {
    // A faint disc shows what a ring or an aim handle turns around.
    if (origin.front) {
      ctx.fillStyle = sheer(INK.ice, 0.06);
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, 80, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  for (const h of g.handles) {
    const on = m.active === h.id;
    const colour = on ? OVERLAY3_COLORS.handleActive : colourOf(h);
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = on ? 4 : 2.5;
    if (h.id === 'scale-all') {
      if (origin.front) box(ctx, origin.x, origin.y, on ? 13 : 10);
      continue;
    }
    if (g.tool === 'rotate' && h.id !== 'aim') {
      ctx.lineWidth = on ? 3.5 : 2;
      strokeSegments(ctx, cam, h.segments);
      continue;
    }
    const seg = h.segments[0];
    if (!seg) continue;
    const cut = clipSegment(cam, seg[0], seg[1]);
    const tip = h.tip ? projectPoint(cam, h.tip) : undefined;
    const a = projectPoint(cam, seg[0]);
    if (!cut || !tip || !a.front) continue;
    // The shaft stops short of the head.
    const len = Math.hypot(tip.x - a.x, tip.y - a.y);
    const dx = len < 1e-6 ? 0 : (tip.x - a.x) / len;
    const dy = len < 1e-6 ? -1 : (tip.y - a.y) / len;
    const reach = tip.front ? Math.max(0, len - (g.tool === 'move' ? 11 : 4)) : len;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(a.x + dx * reach, a.y + dy * reach);
    ctx.stroke();
    if (!tip.front) continue;
    if (h.id === 'aim') {
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, on ? 8 : 6, 0, Math.PI * 2);
      ctx.fill();
    } else if (g.tool === 'move') {
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(tip.x - dx * 14 - dy * 6, tip.y - dy * 14 + dx * 6);
      ctx.lineTo(tip.x - dx * 14 + dy * 6, tip.y - dy * 14 - dx * 6);
      ctx.closePath();
      ctx.fill();
    } else {
      box(ctx, tip.x, tip.y, on ? 12 : 9);
    }
  }
  // The middle of a move handle is the entity itself: a see-through ring shows that a press there drags it over the ground.
  if (g.tool === 'move' && g.subject.kind === 'transform' && origin.front) {
    ctx.fillStyle = sheer(INK.ice, 0.18);
    ctx.strokeStyle = m.active === 'body' ? OVERLAY3_COLORS.handleActive : OVERLAY3_COLORS.handle;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(origin.x, origin.y, m.active === 'body' ? 11 : 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function box(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  ctx.beginPath();
  ctx.rect(x - size / 2, y - size / 2, size, size);
  ctx.fill();
  ctx.strokeStyle = OVERLAY3_COLORS.handleInk;
  ctx.lineWidth = 1.25;
  ctx.stroke();
}

// -- the axes widget -------------------------------------------------------------------------------------------

/** A small x, y and z in the corner that turn with the camera, so that "which way is up" is always on the screen. */
function drawAxes(ctx: CanvasRenderingContext2D, m: Overlay3Model): void {
  const { cam, size } = m;
  const cx = size.width - 40;
  const cy = 40 + m.axesBelow;
  if (cx < 40 || size.height < 90 + m.axesBelow) return;
  const L = 22;
  ctx.fillStyle = sheer(INK.stage, 0.4);
  ctx.beginPath();
  ctx.arc(cx, cy, 31, 0, Math.PI * 2);
  ctx.fill();
  const axes: { name: string; v: Vec3; colour: string }[] = [
    { name: 'X', v: [1, 0, 0], colour: OVERLAY3_COLORS.moveX },
    { name: 'Y', v: [0, 1, 0], colour: OVERLAY3_COLORS.moveY },
    { name: 'Z', v: [0, 0, 1], colour: OVERLAY3_COLORS.axisZ },
  ];
  // Farthest first, so that what points at the viewer is on top.
  const placed = axes
    .map((a) => ({ ...a, x: dot(a.v, cam.right) * L, y: -dot(a.v, cam.up) * L, depth: dot(a.v, cam.forward) }))
    .sort((p, q) => q.depth - p.depth);
  ctx.font = canvasFont(LETTERS.key, 600);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const a of placed) {
    ctx.strokeStyle = a.colour;
    ctx.fillStyle = a.colour;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + a.x, cy + a.y);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx + a.x * 1.22, cy + a.y * 1.22, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = OVERLAY3_COLORS.handleInk;
    ctx.fillText(a.name, cx + a.x * 1.22, cy + a.y * 1.22 + 0.5);
  }
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}
