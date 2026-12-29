/**
 * Uniform packing shared by both 3D backends. The layouts match the WGSL
 * structs and the std140 GLSL uniform blocks (all members are vec4/mat4).
 */
import {
  type Draw3D,
  Draw3DFlags,
  drawRepeat,
  type Light3D,
  MAX_LIGHTS_3D,
  Scene3DFlags,
  type Scene3DHeader,
  substanceOf,
  unpackRgba,
} from '@retro32/protocol';
import { normalMatrix } from '../shared/math.ts';
import type { DetailDesc } from '../shared/resources.ts';
import type { Ball } from './cull.ts';

/** Bytes per frame uniform block. */
export const FRAME_UNIFORM_SIZE = 1168;
/** Bytes reserved per draw in the draw uniform buffer (WebGPU dynamic-offset alignment). */
export const DRAW_UNIFORM_STRIDE = 256;
/** Bytes actually used by one draw block. */
export const DRAW_UNIFORM_SIZE = 192;

/**
 * Frame block:
 *   mat4 view; mat4 proj;
 *   vec4 fogColor   (rgb, enabled)
 *   vec4 fogParams  (near, far, metres to which the sun throws shadows, whether the air shows them)
 *   vec4 ambient    (rgb of the light in the shade from above, lighting enabled)
 *   vec4 lightDir   (xyz towards the light, 1 + steps of the rays to the lamps when there is a picture of how far away everything is, else 0)
 *   vec4 lightColor (rgb, how often it is looked for in the air)
 *   vec4 style      (snap, affine, colorBits, ditherMode)
 *   vec4 style2     (ditherStrength, targetW, targetH, light for each pixel)
 *   vec4 shadow     (on, strength, soft, metres that a side is moved towards where it looks)
 *   vec4 shadow2    (how much nearer it counts, a pixel of the shadow picture, lamps, how much the air shows)
 *   mat4 shadowMat  (world to the picture that the sun takes)
 *   vec4 lamps[24]  (three for each: place and range; direction and cone; colour)
 *   vec4 wet        (height, strength, puddles, streaks of the wet ground)
 *   vec4 wet2       (ripples, whether this is a mirrored picture, seconds, whether the other side has a picture)
 *   vec4 eye        (xyz)
 *   vec4 ground     (rgb of the light in the shade from below)
 */
export function packFrameUniforms(
  h: Scene3DHeader,
  out: Float32Array,
  width = h.internalWidth,
  height = h.internalHeight,
  lights: readonly Light3D[] = [],
  rays = 16,
): void {
  out.fill(0);
  out.set(h.view, 0);
  out.set(h.projection, 16);
  const fog = unpackRgba(h.fogColor);
  out.set([fog[0], fog[1], fog[2], h.flags & Scene3DFlags.Fog ? 1 : 0], 32);
  out.set([h.fogNear, Math.max(h.fogFar, h.fogNear + 1e-3), h.shadowDistance, rays > 0 && h.haze > 0 ? 1 : 0], 36);
  const amb = unpackRgba(h.ambient);
  out.set([amb[0], amb[1], amb[2], h.flags & Scene3DFlags.Lighting ? 1 : 0], 40);
  const [lx, ly, lz] = h.lightDir;
  const len = Math.hypot(lx, ly, lz) || 1;
  out.set([-lx / len, -ly / len, -lz / len, 0], 44);
  const lc = unpackRgba(h.lightColor);
  out.set([lc[0], lc[1], lc[2], Math.max(1, rays)], 48);
  // The grid of the corners is given in pixels of the picture's own size; drawn larger, it stays as coarse.
  out.set([(h.snapPrecision * height) / h.internalHeight, h.affine, h.colorBits, h.dither], 52);
  out.set([h.ditherStrength, width, height, h.flags & Scene3DFlags.PixelLight ? 1 : 0], 56);
  if (castsShadows(h)) {
    const soft = (h.flags & Scene3DFlags.SoftShadow) !== 0;
    const metres = shadowMatrix(h, out, SHADOW_MATRIX);
    out.set([1, h.shadowStrength, soft ? 1 : 0, metres * (soft ? 3 : 1.5)], 60);
    out.set([0.02 / (SUN_BACK + 2 * SUN_REACH * h.shadowDistance), 1 / h.shadowSize], 64);
  }
  lights.slice(0, MAX_LIGHTS_3D).forEach((l, i) => {
    const o = 84 + i * 12;
    const long = Math.hypot(...l.direction) || 1;
    const color = unpackRgba(l.color);
    out.set([...l.position, l.range, l.direction[0] / long, l.direction[1] / long, l.direction[2] / long, l.cone], o);
    out.set([color[0] * l.intensity, color[1] * l.intensity, color[2] * l.intensity, 0], o + 8);
  });
  out[66] = Math.min(lights.length, MAX_LIGHTS_3D);
  out[67] = h.haze;
  const { wet, view: m } = h;
  out.set([wet.height, wet.strength, wet.puddles, wet.streaks, wet.ripples], WET);
  out.set(
    [0, 1, 2].map((k) => -(m[k * 4]! * m[12]! + m[k * 4 + 1]! * m[13]! + m[k * 4 + 2]! * m[14]!)),
    WET + 8,
  );
  out.set(unpackRgba(h.ground).slice(0, 3), WET + 12);
}

const WET = 84 + MAX_LIGHTS_3D * 12;
/** Where the matrix from the world to the picture of the sun is in the frame block. */
export const SHADOW_MATRIX = 68;

/** What moves in the wet ground, and whether there is a picture of the other side. */
export function packWet(out: Float32Array, seconds: number, beyond: boolean): void {
  out[WET + 6] = seconds;
  out[WET + 7] = beyond ? 1 : 0;
}

/**
 * The same for a picture of the scene upside down below the ground at `height`, which the wet ground shows. Only where things
 * land in the picture changes; light and shadows stay as they are. Its size is its own, and it has no hard corners or colours.
 */
export function packMirrored(from: Float32Array, out: Float32Array, height: number, size: { width: number; height: number }, beyond: boolean): void {
  out.set(from);
  mirroredView(from, height, out);
  out[52] = 0;
  out[54] = 0;
  out.set([size.width, size.height], 57);
  // What stands on the other side is not in the shadow of what stands here.
  if (beyond) out[60] = 0;
  out[WET + 5] = 1;
}

/** What a camera sees of a scene that is upside down below the ground at `height`. */
export function mirroredView(view: ArrayLike<number>, height: number, out: Float32Array = new Float32Array(16)): Float32Array {
  if (out !== view) for (let i = 0; i < 16; i++) out[i] = view[i]!;
  for (let row = 0; row < 4; row++) {
    const up = view[4 + row]!;
    out[12 + row] = view[12 + row]! + 2 * height * up;
    out[4 + row] = -up;
  }
  return out;
}

/** Whether the sun takes a picture for shadows: only when somebody sees them. */
export const castsShadows = (h: Scene3DHeader): boolean => h.shadowSize > 0 && h.shadowStrength > 0 && (h.flags & Scene3DFlags.Lighting) !== 0;

/** The sun looks at a ball in front of the camera: this part of the distance to which shadows reach is its radius. */
const SUN_REACH = 0.6;
/** How far behind that ball, in metres, things still throw a shadow into it. */
const SUN_BACK = 100;

/** Writes world to (x, y in -1..1, z in 0..1) of the picture that the sun takes; returns the metres that one of its pixels covers. */
function shadowMatrix(h: Scene3DHeader, out: Float32Array, o: number): number {
  const m = h.view;
  const r = SUN_REACH * h.shadowDistance;
  // The eye, and half the distance along where the camera looks.
  const c = [0, 1, 2].map((k) => {
    const row = k * 4;
    const eye = -(m[row]! * m[12]! + m[row + 1]! * m[13]! + m[row + 2]! * m[14]!);
    return eye - m[row + 2]! * h.shadowDistance * 0.5;
  });
  const long = Math.hypot(...h.lightDir) || 1;
  const [lx, ly, lz] = h.lightDir.map((x) => x / long) as [number, number, number];
  // Right and up for the sun, whichever way it shines.
  const [hx, hy, hz] = Math.abs(ly) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  let rx = ly * hz! - lz * hy!;
  let ry = lz * hx! - lx * hz!;
  let rz = lx * hy! - ly * hx!;
  const across = Math.hypot(rx, ry, rz);
  rx /= across;
  ry /= across;
  rz /= across;
  const ux = ry * lz - rz * ly;
  const uy = rz * lx - rx * lz;
  const uz = rx * ly - ry * lx;
  const pixel = (2 * r) / h.shadowSize;
  // In whole pixels, so that shadows do not flicker while the camera moves.
  const whole = (x: number): number => Math.round(x / pixel) * pixel;
  const cx = whole(rx * c[0]! + ry * c[1]! + rz * c[2]!);
  const cy = whole(ux * c[0]! + uy * c[1]! + uz * c[2]!);
  const cz = lx * c[0]! + ly * c[1]! + lz * c[2]!;
  const deep = SUN_BACK + 2 * r;
  out.set([rx / r, ux / r, lx / deep, 0, ry / r, uy / r, ly / deep, 0, rz / r, uz / r, lz / deep, 0, -cx / r, -cy / r, (SUN_BACK + r - cz) / deep, 1], o);
  return pixel;
}

/** Lamps of which one thing gets light, by their numbers: how many, and four bits for each in the two that follow. */
export type LampList = [count: number, first: number, second: number];

/** The lamps that reach into the ball. The others have nothing to say about it, and are not asked for each of its pixels. */
export function lampsAt(ball: Ball | undefined, lights: readonly Light3D[]): LampList {
  const list: LampList = [0, 0, 0];
  const most = Math.min(lights.length, MAX_LIGHTS_3D);
  for (let i = 0; i < most; i++) {
    const { position, range } = lights[i]!;
    if (ball && (position[0] - ball[0]) ** 2 + (position[1] - ball[1]) ** 2 + (position[2] - ball[2]) ** 2 >= (range + ball[3]) ** 2) continue;
    const word = list[0] < 8 ? 1 : 2;
    list[word] = (list[word] | (i << ((list[0] % 8) * 4))) >>> 0;
    list[0]++;
  }
  return list;
}

/**
 * Draw block:
 *   mat4 model; mat4 normalMatrix;
 *   vec4 tint;
 *   vec4 flags  (1 unlit + 2 a window + 4 without fog + 8 it has an edge + 16 it is added, repeats of the texture in a metre, first bone, how strongly it shines by itself)
 *   vec4 skin   (relief, gloss, metal, sway or edge)
 *   uvec4 lamps (the list of its lamps, the fine picture that is laid over its texture)
 */
export function packDrawUniforms(d: Draw3D, out: Float32Array, offsetFloats = 0, bone = 0, lamps: LampList = [0, 0, 0], detail?: DetailDesc): void {
  out.set(d.model, offsetFloats);
  normalMatrix(d.model, out, offsetFloats + 16);
  const t = unpackRgba(d.tint);
  out.set(t, offsetFloats + 32);
  const made = substanceOf(d.flags);
  const kind =
    (d.flags & Draw3DFlags.Unlit ? 1 : 0) +
    (d.flags & Draw3DFlags.Window ? 2 : 0) +
    (d.flags & Draw3DFlags.Clear ? 4 : 0) +
    (made === 'solid' ? 0 : 8) +
    (made === 'light' ? 16 : 0);
  out.set([kind, drawRepeat(d.flags), bone, d.glowId ? d.glow : 0], offsetFloats + 36);
  out.set(unpackRgba(d.skin), offsetFloats + 40);
  const words = new Uint32Array(out.buffer, out.byteOffset + (offsetFloats + 44) * 4, 4);
  words.set(lamps);
  words[3] = packDetail(detail);
}

/** How a fine picture is laid on, in one number: how often in 4096 metres, and in the lowest eight bits how much of it is seen. 0: there is none. */
export function packDetail(detail: DetailDesc | undefined): number {
  if (!detail) return 0;
  const often = Math.min(0xffffff, Math.max(1, Math.round(4096 / detail.size)));
  return often * 256 + Math.round(Math.min(1, Math.max(0, detail.strength)) * 255);
}

/** Numbers of one bone as the shaders take it: three rows of four. */
export const BONE_FLOATS = 12;

/**
 * What every corner of a mesh that bends is multiplied with: where a bone is now, after what takes a corner from where it was made to that bone. `bones`
 * are those of the pass and `rest` those of the mesh; the result goes to `out` as rows.
 */
export function packBones(bones: Float32Array, first: number, rest: Float32Array, out: Float32Array, at: number): void {
  for (let b = 0; b < rest.length / 16; b++)
    for (let row = 0; row < 3; row++) {
      const from = (first + b) * BONE_FLOATS + row * 4;
      const [x, y, z, w] = [bones[from]!, bones[from + 1]!, bones[from + 2]!, bones[from + 3]!];
      for (let c = 0; c < 4; c++) {
        const m = b * 16 + c * 4;
        out[at + b * BONE_FLOATS + row * 4 + c] = x * rest[m]! + y * rest[m + 1]! + z * rest[m + 2]! + (c === 3 ? w : 0);
      }
    }
}
