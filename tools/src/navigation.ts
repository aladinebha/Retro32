/**
 * Works out where somebody can walk in a scene. Recast (https://github.com/recastnavigation/recastnavigation, through recast-navigation-js) does it: it
 * fills the colliders that stand still into small cells, takes away what is too low, too steep or too near to a wall, and makes flat pieces out of the rest.
 * The pieces become `navigation` of the scene. The engine finds the ways over them by itself (`core/crates/engine/src/nav.rs`); Recast is not in a game.
 */

import { createHash } from 'node:crypto';
import * as core from '@recast-navigation/core';
import * as generators from '@recast-navigation/generators';

/** What of the two packages is used here. Their own types name their files without an ending, which this project's compiler does not follow. */
interface PolyMesh {
  nverts(): number;
  npolys(): number;
  nvp(): number;
  verts(i: number): number;
  polys(i: number): number;
  bmin(): { x: number; y: number; z: number };
  cs(): number;
  ch(): number;
}
interface Made {
  success: boolean;
  error?: string;
  navMesh?: { destroy(): void };
  intermediates: { polyMesh?: PolyMesh };
}
const { init } = core as unknown as { init(): Promise<void> };
const { generateSoloNavMesh } = generators as unknown as {
  generateSoloNavMesh(positions: number[], indices: number[], config: Record<string, number>, keep: boolean): Made;
};

type V3 = readonly [number, number, number];
interface Thing {
  id: number;
  name?: string;
  parent?: number;
  components: Record<string, unknown>;
}
export interface NavScene {
  id: string;
  entities: Thing[];
  navigation?: Navigation;
}
export interface Navigation {
  radius?: number;
  height?: number;
  step?: number;
  area?: number[];
  from?: string;
  vertices: number[];
  polygons: number[][];
}
interface Transform {
  position?: V3;
  rotation?: readonly [number, number, number, number];
  scale?: V3;
}
interface Box {
  low: V3;
  high: V3;
}

/** What moves by itself or by a script has this tag, and is no wall for the ways. */
export const MOVES = 'moves';

const turned = (v: V3, [x, y, z, w]: readonly [number, number, number, number]): V3 => {
  const [a, b, c] = [y * v[2] - z * v[1] + w * v[0], z * v[0] - x * v[2] + w * v[1], x * v[1] - y * v[0] + w * v[2]];
  return [v[0] + 2 * (y * c - z * b), v[1] + 2 * (z * a - x * c), v[2] + 2 * (x * b - y * a)];
};

/** The solid boxes of a scene that stand still. A sphere counts as the box around it. */
export function solids(scene: NavScene): Box[] {
  const byId = new Map(scene.entities.map((e) => [e.id, e]));
  const middle = (e: Thing): V3 => {
    const t = (e.components.Transform3D ?? {}) as Transform;
    let p: V3 = t.position ?? [0, 0, 0];
    for (let up = byId.get(e.parent ?? 0), deep = 0; up && deep < 64; up = byId.get(up.parent ?? 0), deep += 1) {
      const u = (up.components.Transform3D ?? {}) as Transform;
      const [s, o] = [u.scale ?? [1, 1, 1], u.position ?? [0, 0, 0]];
      const q = turned([p[0] * s[0], p[1] * s[1], p[2] * s[2]], u.rotation ?? [0, 0, 0, 1]);
      p = [q[0] + o[0], q[1] + o[1], q[2] + o[2]];
    }
    return p;
  };
  const out: Box[] = [];
  for (const e of scene.entities) {
    const c = e.components.Collider3D as { size?: V3; radius?: number; offset?: V3; trigger?: boolean } | undefined;
    if (!c || c.trigger || e.components.CharacterController3D) continue;
    if ((e.components.Tags as string[] | undefined)?.includes(MOVES)) continue;
    const [p, o] = [middle(e), c.offset ?? [0, 0, 0]];
    const s = c.size ?? [(c.radius ?? 0) * 2, (c.radius ?? 0) * 2, (c.radius ?? 0) * 2];
    const at = (i: 0 | 1 | 2, d: number): number => Math.fround(p[i] + o[i] + (d * s[i]) / 2);
    out.push({ low: [at(0, -1), at(1, -1), at(2, -1)], high: [at(0, 1), at(1, 1), at(2, 1)] });
  }
  return out;
}

/** A sum of the boxes and of what was asked for: when it is another one, the surface is out of date. */
export function sumOf(boxes: readonly Box[], n: Pick<Navigation, 'radius' | 'height' | 'step' | 'area'>): string {
  const text = JSON.stringify([boxes.map((b) => [...b.low, ...b.high].map((v) => Math.round(v * 1000))), n.radius, n.height, n.step, n.area ?? null]);
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

export const outOfDate = (scene: NavScene): boolean => scene.navigation?.from !== undefined && scene.navigation.from !== sumOf(solids(scene), scene.navigation);

/** The tops of the boxes, and inside of each box so many floors that nobody would fit between them. */
function floors(boxes: readonly Box[], height: number, area: number[] | undefined): { positions: number[]; indices: number[] } {
  const [positions, indices]: [number[], number[]] = [[], []];
  const [x0, z0, x1, z1] = area ?? [-1e5, -1e5, 1e5, 1e5];
  for (const { low, high } of boxes) {
    const [ax, az, bx, bz] = [Math.max(low[0], x0 as number), Math.max(low[2], z0 as number), Math.min(high[0], x1 as number), Math.min(high[2], z1 as number)];
    if (ax >= bx || az >= bz) continue;
    const levels = [high[1]];
    for (let y = high[1] - height / 2; y > low[1]; y -= height / 2) levels.push(y);
    levels.push(low[1]);
    for (const y of levels) {
      const n = positions.length / 3;
      positions.push(ax, y, az, bx, y, az, bx, y, bz, ax, y, bz);
      indices.push(n, n + 2, n + 1, n, n + 3, n + 2);
    }
  }
  return { positions, indices };
}

let ready: Promise<void> | undefined;

/** Bakes the surface of a scene. What is left out of `want` is taken from the surface that the scene has. */
export async function bake(scene: NavScene, want: Pick<Navigation, 'radius' | 'height' | 'step' | 'area'> = {}): Promise<Navigation> {
  ready ??= init();
  await ready;
  const was = scene.navigation;
  const area = want.area ?? was?.area;
  const n = {
    radius: want.radius ?? was?.radius ?? 0.35,
    height: want.height ?? was?.height ?? 1.8,
    step: want.step ?? was?.step ?? 0.35,
    ...(area ? { area } : {}),
  };
  const boxes = solids(scene);
  const { positions, indices } = floors(boxes, n.height, area);
  if (indices.length === 0) throw new Error(`scene "${scene.id}" has no colliders that stand still, so there is nothing to walk on`);
  const span = (i: number): number => {
    let [lo, hi] = [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY];
    for (let k = i; k < positions.length; k += 3) [lo, hi] = [Math.min(lo, positions[k] as number), Math.max(hi, positions[k] as number)];
    return hi - lo;
  };
  // Half of the radius is fine enough for doors; a large place gets larger cells.
  const cs = Math.max(n.radius / 2, Math.sqrt((span(0) * span(2)) / 6e6));
  const ch = 0.05;
  const made = generateSoloNavMesh(
    positions,
    indices,
    {
      cs,
      ch,
      walkableSlopeAngle: 45,
      walkableHeight: Math.ceil(n.height / ch),
      walkableClimb: Math.floor(n.step / ch + 1e-6),
      walkableRadius: Math.ceil(n.radius / cs - 1e-6),
      maxEdgeLen: Math.round(24 / cs),
      maxSimplificationError: 1.1,
      minRegionArea: Math.ceil(1 / (cs * cs)),
      mergeRegionArea: Math.ceil(9 / (cs * cs)),
      maxVertsPerPoly: 6,
    },
    true,
  );
  const mesh = made.success ? made.intermediates.polyMesh : undefined;
  if (!mesh || mesh.npolys() === 0) throw new Error(`scene "${scene.id}": Recast found no place to walk on${made.success ? '' : ` (${made.error})`}`);
  const [low, wide, high, nvp] = [mesh.bmin(), mesh.cs(), mesh.ch(), mesh.nvp()];
  const round = (v: number): number => Math.round(v * 1000) / 1000;
  const vertices: number[] = [];
  for (let i = 0; i < mesh.nverts(); i += 1) {
    vertices.push(round(low.x + mesh.verts(i * 3) * wide), round(low.y + mesh.verts(i * 3 + 1) * high), round(low.z + mesh.verts(i * 3 + 2) * wide));
  }
  const polygons: number[][] = [];
  for (let i = 0; i < mesh.npolys(); i += 1) {
    const one: number[] = [];
    for (let k = 0; k < nvp; k += 1) {
      const v = mesh.polys(i * nvp * 2 + k);
      if (v === 0xffff) break;
      one.push(v);
    }
    polygons.push(one);
  }
  made.navMesh?.destroy();
  if (polygons.length > 8192 || vertices.length > 16384 * 3) {
    throw new Error(`scene "${scene.id}" would need ${polygons.length} pieces; a scene can have 8192. Give the part of it that matters with --area x,z,x,z`);
  }
  return { ...n, from: sumOf(boxes, n), vertices, polygons };
}
