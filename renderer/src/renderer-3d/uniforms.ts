/**
 * Uniform packing shared by both 3D backends. The layouts match the WGSL
 * structs and the std140 GLSL uniform blocks (all members are vec4/mat4).
 */
import { type Draw3D, Draw3DFlags, drawRepeat, Scene3DFlags, type Scene3DHeader, unpackRgba } from '@retro32/protocol';
import { normalMatrix } from '../shared/math.ts';

/** Bytes per frame uniform block (padded to 256 for WebGPU offsets). */
export const FRAME_UNIFORM_SIZE = 256;
/** Bytes reserved per draw in the draw uniform buffer (WebGPU dynamic-offset alignment). */
export const DRAW_UNIFORM_STRIDE = 256;
/** Bytes actually used by one draw block. */
export const DRAW_UNIFORM_SIZE = 160;

/**
 * Frame block:
 *   mat4 view; mat4 proj;
 *   vec4 fogColor   (rgb, enabled)
 *   vec4 fogParams  (near, far, 0, 0)
 *   vec4 ambient    (rgb, lighting enabled)
 *   vec4 lightDir   (xyz towards the light, 0)
 *   vec4 lightColor (rgb, 0)
 *   vec4 style      (snap, affine, colorBits, ditherMode)
 *   vec4 style2     (ditherStrength, targetW, targetH, 0)
 */
export function packFrameUniforms(h: Scene3DHeader, out: Float32Array): void {
  out.fill(0);
  out.set(h.view, 0);
  out.set(h.projection, 16);
  const fog = unpackRgba(h.fogColor);
  out.set([fog[0], fog[1], fog[2], h.flags & Scene3DFlags.Fog ? 1 : 0], 32);
  out.set([h.fogNear, Math.max(h.fogFar, h.fogNear + 1e-3), 0, 0], 36);
  const amb = unpackRgba(h.ambient);
  out.set([amb[0], amb[1], amb[2], h.flags & Scene3DFlags.Lighting ? 1 : 0], 40);
  const [lx, ly, lz] = h.lightDir;
  const len = Math.hypot(lx, ly, lz) || 1;
  out.set([-lx / len, -ly / len, -lz / len, 0], 44);
  const lc = unpackRgba(h.lightColor);
  out.set([lc[0], lc[1], lc[2], 0], 48);
  out.set([h.snapPrecision, h.affine, h.colorBits, h.dither], 52);
  out.set([h.ditherStrength, h.internalWidth, h.internalHeight, 0], 56);
}

/**
 * Draw block:
 *   mat4 model; mat4 normalMatrix;
 *   vec4 tint;
 *   vec4 flags (unlit, repeats of the texture in a metre, 0, 0)
 */
export function packDrawUniforms(d: Draw3D, out: Float32Array, offsetFloats = 0): void {
  out.set(d.model, offsetFloats);
  normalMatrix(d.model, out, offsetFloats + 16);
  const t = unpackRgba(d.tint);
  out.set(t, offsetFloats + 32);
  out.set([d.flags & Draw3DFlags.Unlit ? 1 : 0, drawRepeat(d.flags), 0, 0], offsetFloats + 36);
}
