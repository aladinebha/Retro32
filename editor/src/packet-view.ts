/**
 * The editor's picture of a scene is the engine's own frame packet for the project at its first tick, with the camera
 * replaced by the editor's: the world pass is given the size of the viewport and the editor's centre and zoom, and the
 * HUD pass (what the game draws in screen space) is moved to where the game's picture is in the world. A 3D pass is left
 * out (the 3D viewport draws that one, with the same treatment: `packetFor3D` gives the 3D pass the editor's camera and the size
 * of the viewport). What the look of the scene does to the finished picture (its dark, its glow, its palette) stays, unless the person
 * switches the game's look off. Nothing is re-drawn by the editor itself; the renderer draws what the engine made, so sprites and meshes look
 * as they do in the game.
 */
import {
  DRAW_3D_RECORD_SIZE,
  Draw3DFlags,
  FINISH_HEADER_SIZE,
  HEADER_SIZE,
  LIGHTS_2D_HEADER_SIZE,
  PASS_DESC_SIZE,
  PassFlags,
  PassKind,
  type PassView,
  SCENE_3D_HEADER_SIZE,
  Scene3DFlags,
  SPRITES_2D_HEADER_SIZE,
  SpritesFlags,
  validatePacket,
} from '@retro32/protocol';
import type { GameFrame } from './geometry2d.ts';

/**
 * What the renderer may be asked to draw in the editor. The packets are made here, from the engine's own, so the budgets
 * that protect a renderer from a hostile packet are raised to what a large screen needs: each of the two sprite passes, and
 * the dark between them, is as large as the canvas, at most 4096 x 4096 (the default allows a 4K picture, which a tall screen exceeds).
 */
export const EDITOR_LIMITS = { maxTargetPixelsPerPacket: 3 * 4096 * 4096, maxTargetPixels: 4096 * 4096, maxTargetDimension: 4096 } as const;

export interface View2DParams {
  /** The size of the canvas in device pixels. */
  width: number;
  height: number;
  /** The world point at the middle of the canvas, and device pixels for one world unit. */
  cx: number;
  cy: number;
  zoom: number;
  /** Keep the game's look: its dark, its effects and its palette. Off: the sprites as they are in their files. */
  look: boolean;
}

export interface Packet2D {
  packet: Uint8Array;
  /** The game's own view, as the engine worked it out: what the game camera shows at the start. */
  frame: GameFrame;
  /** The world pass had sprites to draw. */
  sprites: number;
}

/** The packet's world pass header: where the game camera is, and the size of the game's picture. */
export function gameFrameOf(bytes: Uint8Array): GameFrame | undefined {
  const checked = validatePacket(bytes);
  if (!checked.ok) return undefined;
  const world = checked.packet.passes.find((p) => p.kind === PassKind.Sprites2D);
  if (!world) return undefined;
  const v = checked.packet.view;
  const o = world.offset;
  return {
    vw: v.getUint16(o, true),
    vh: v.getUint16(o + 2, true),
    cx: v.getFloat32(o + 8, true),
    cy: v.getFloat32(o + 12, true),
    zoom: v.getFloat32(o + 16, true),
  };
}

/** Pixel snapping is used when the zoom is a whole number of device pixels per unit (the game's own look); between whole numbers it is off, so that zooming is smooth. */
export const snapsAt = (zoom: number): boolean => Number.isInteger(zoom) && zoom >= 1;

/**
 * A new packet that draws `base` (the engine's packet for the project) as the editor's 2D view shows it. Throws when
 * `base` is not a packet with a world pass.
 */
export function packetFor2D(base: Uint8Array, view: View2DParams): Packet2D {
  const checked = validatePacket(base);
  if (!checked.ok) throw new Error(`the engine's frame is not valid: ${checked.error}`);
  const pkt = checked.packet;
  const sprites = pkt.passes.filter((p) => p.kind === PassKind.Sprites2D);
  const world = sprites[0];
  const hud = sprites[1];
  if (!world) throw new Error('the engine made no 2D pass for this project');
  const scene3d = pkt.passes.find((p) => p.kind === PassKind.Scene3D);
  const v = pkt.view;
  const frame: GameFrame = {
    vw: v.getUint16(world.offset, true),
    vh: v.getUint16(world.offset + 2, true),
    cx: v.getFloat32(world.offset + 8, true),
    cy: v.getFloat32(world.offset + 12, true),
    zoom: v.getFloat32(world.offset + 16, true),
  };
  const keep = pkt.passes.filter((p) => p === world || p === hud || (view.look && (p.kind === PassKind.Lights2D || p.kind === PassKind.Finish)));
  const { out, payload } = assemble(base, keep);
  const o = new DataView(out.buffer);

  // The world pass: always cleared (a hybrid project's clear belongs to its 3D pass), sized to the canvas, looking where the editor looks.
  const snap = snapsAt(view.zoom) ? SpritesFlags.PixelSnap : 0;
  const worldAt = payload[0] as number;
  o.setUint16(HEADER_SIZE + 2, passFlags(world, view.look) | PassFlags.ClearColor, true);
  o.setUint32(HEADER_SIZE + 16, world.flags & PassFlags.ClearColor ? world.clearRgba : (scene3d?.clearRgba ?? world.clearRgba), true);
  setSpritesHeader(o, worldAt, view.width, view.height, view.cx, view.cy, view.zoom, snap);

  if (hud) {
    // One picture pixel of the game is 1 / frame.zoom world units; the HUD's top-left corner is the top-left corner of the game's picture.
    const hudWidth = v.getUint16(hud.offset, true);
    const perPixel = frame.vw / frame.zoom / Math.max(1, hudWidth);
    const zoom = view.zoom * perPixel;
    const left = frame.cx - frame.vw / frame.zoom / 2;
    const top = frame.cy - frame.vh / frame.zoom / 2;
    const screenLeft = (left - view.cx) * view.zoom + view.width / 2;
    const screenTop = (top - view.cy) * view.zoom + view.height / 2;
    const at = keep.indexOf(hud);
    o.setUint16(HEADER_SIZE + at * PASS_DESC_SIZE + 2, passFlags(hud, view.look), true);
    setSpritesHeader(o, payload[at] as number, view.width, view.height, (view.width / 2 - screenLeft) / zoom, (view.height / 2 - screenTop) / zoom, zoom, snap);
  }
  keep.forEach((p, i) => {
    const at = payload[i] as number;
    if (p.kind === PassKind.Lights2D) setCamera(o, at, view.width, view.height, view.cx, view.cy, view.zoom);
    // The glow is as large as it is in the game's picture, however large that is shown.
    if (p.kind === PassKind.Finish) setFinish(o, at, ((frame.vh / frame.zoom) * view.zoom) / view.height);
  });
  return { packet: out, frame, sprites: v.getUint32(world.offset + 24, true) };
}

/** The picture is as fine as the canvas already. */
const passFlags = (p: PassView, look: boolean): number => p.flags & ~(look ? PassFlags.Window : PassFlags.Window | PassFlags.Smooth);

/** What is done to the finished picture, without the fade with which the scene begins: that would hide all of it. `height` is that of the game's picture, for 1 that is as high as the canvas. */
function setFinish(o: DataView, at: number, height: number): void {
  if (FINISH_HEADER_SIZE !== 48) throw new Error('the header of the finish changed');
  o.setFloat32(at + 8, Math.min(0.25, o.getFloat32(at + 8, true) * height), true);
  o.setFloat32(at + 20, 0, true);
}

function setSpritesHeader(o: DataView, at: number, width: number, height: number, cx: number, cy: number, zoom: number, flags: number): void {
  setCamera(o, at, width, height, cx, cy, zoom);
  o.setUint32(at + 28, flags, true);
}

/** The first part of the header is the same for sprites and for the lights on them. */
function setCamera(o: DataView, at: number, width: number, height: number, cx: number, cy: number, zoom: number): void {
  if (SPRITES_2D_HEADER_SIZE !== 32 || LIGHTS_2D_HEADER_SIZE !== 32) throw new Error('the header of a 2D pass changed');
  o.setUint16(at, width, true);
  o.setUint16(at + 2, height, true);
  // Square pixels: the picture is shown at the shape of the canvas.
  o.setUint16(at + 4, 0, true);
  o.setUint16(at + 6, 0, true);
  o.setFloat32(at + 8, cx, true);
  o.setFloat32(at + 12, cy, true);
  o.setFloat32(at + 16, zoom, true);
  o.setFloat32(at + 20, 0, true);
}

/** A packet with the header of `base` and only the passes `keep` (which are passes of `base`), their payloads copied; and where each payload starts. */
function assemble(base: Uint8Array, keep: readonly PassView[]): { out: Uint8Array; payload: number[] } {
  const total = HEADER_SIZE + keep.length * PASS_DESC_SIZE + keep.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  const o = new DataView(out.buffer);
  out.set(base.subarray(0, HEADER_SIZE), 0);
  o.setUint32(16, keep.length, true);
  o.setUint32(24, total, true);
  // Where each kept pass goes, and what its descriptor says.
  let cursor = HEADER_SIZE + keep.length * PASS_DESC_SIZE;
  const payload: number[] = [];
  keep.forEach((p, i) => {
    const d = HEADER_SIZE + i * PASS_DESC_SIZE;
    o.setUint16(d, p.kind, true);
    o.setUint16(d + 2, p.flags, true);
    o.setUint32(d + 4, 0, true);
    o.setUint32(d + 16, p.clearRgba, true);
    o.setUint32(d + 24, cursor, true);
    o.setUint32(d + 28, p.length, true);
    out.set(base.subarray(p.offset, p.offset + p.length), cursor);
    payload.push(cursor);
    cursor += p.length;
  });
  return { out, payload };
}

// -- the 3D pass ---------------------------------------------------------------------------------------------

export interface View3DParams {
  /** The size of the canvas in device pixels. It is a whole number of `pixel`s on both sides, so that the picture fills it. */
  width: number;
  height: number;
  /** Device pixels for one pixel of the 3D picture: 1 for a clear picture, more for the game's own low resolution. */
  pixel: number;
  /** The editor's camera: 16 numbers each, as the packet holds them. */
  view: ArrayLike<number>;
  projection: ArrayLike<number>;
  /** Keep the game's look (vertex snapping, affine textures, colour depth, dither, effects, palette). Off: a clean picture at the size of the canvas. */
  look: boolean;
}

/** The size of the 3D picture, in its own pixels, for a canvas of this size and this many canvas pixels to a picture pixel. */
export function pictureSizeFor(width: number, height: number, pixel: number): { width: number; height: number } {
  const k = Math.max(1, Math.round(pixel));
  return { width: Math.max(1, Math.round(width / k)), height: Math.max(1, Math.round(height / k)) };
}

export interface Packet3D {
  packet: Uint8Array;
  /** How many meshes the game draws. */
  draws: number;
  /** The size of the 3D picture in its own pixels: what the projection must be made for. */
  picture: { width: number; height: number };
}

/** What the game's 3D pass is made of when the project starts: its size, its look, and where its camera is. */
export interface Game3D {
  internalWidth: number;
  internalHeight: number;
  /** Width over height of the game's picture, as the engine's projection has it. */
  aspect: number;
  /** The engine's own camera (from its view and projection matrices). */
  eye: [number, number, number];
  /** Which way it looks. */
  forward: [number, number, number];
  fovY: number;
  near: number;
  far: number;
  draws: number;
  /** The game's picture is as fine as its window, and has no large pixels of its own. */
  fine: boolean;
}

/** The game's own 3D camera and picture, read from the engine's packet; undefined when it has no 3D pass. */
export function game3DOf(bytes: Uint8Array): Game3D | undefined {
  const checked = validatePacket(bytes);
  if (!checked.ok) return undefined;
  const pass = checked.packet.passes.find((p) => p.kind === PassKind.Scene3D);
  if (!pass) return undefined;
  const v = checked.packet.view;
  const o = pass.offset;
  const m = (i: number): number => v.getFloat32(o + i * 4, true);
  const p = (i: number): number => v.getFloat32(o + 64 + i * 4, true);
  // The view matrix is [s u -f] by rows, with the eye's offsets in the last column: the eye is -s·m12 - u·m13 + f·m14.
  const s: [number, number, number] = [m(0), m(4), m(8)];
  const u: [number, number, number] = [m(1), m(5), m(9)];
  const f: [number, number, number] = [-m(2), -m(6), -m(10)];
  const eye: [number, number, number] = [0, 1, 2].map((k) => -m(12) * (s[k] as number) - m(13) * (u[k] as number) + m(14) * (f[k] as number)) as [
    number,
    number,
    number,
  ];
  return {
    internalWidth: v.getUint16(o + 128, true),
    internalHeight: v.getUint16(o + 130, true),
    aspect: p(5) / p(0),
    eye,
    forward: f,
    fovY: 2 * Math.atan(1 / p(5)),
    near: p(14) / p(10),
    far: p(14) / (p(10) + 1),
    draws: v.getUint32(o + 184, true),
    fine: (pass.flags & PassFlags.Window) !== 0,
  };
}

/** The colour behind the 3D picture when the game does not say. */
const EDITOR_BACKDROP = 0xff2b1d1a;

/**
 * A new packet that draws the 3D pass of `base` (the engine's packet for the project) as the editor's 3D view shows it: from the
 * editor's camera, at the size of the canvas (or the game's coarse size when `look` is on), without fog (the editor's camera is
 * not where the game's is, so the game's fog distances would swallow the scene). The draws, the light and the game's clear colour
 * are the engine's. The 2D passes are left out. Throws when `base` is not a packet with a 3D pass.
 */
export function packetFor3D(base: Uint8Array, view: View3DParams): Packet3D {
  const checked = validatePacket(base);
  if (!checked.ok) throw new Error(`the engine's frame is not valid: ${checked.error}`);
  const scene = checked.packet.passes.find((p) => p.kind === PassKind.Scene3D);
  if (!scene) throw new Error('the engine made no 3D pass for this project');
  if (SCENE_3D_HEADER_SIZE !== 232) throw new Error('the 3D pass header changed');
  const { out, payload } = assemble(base, view.look ? checked.packet.passes.filter((p) => p === scene || p.kind === PassKind.Finish) : [scene]);
  const o = new DataView(out.buffer);
  const pass = HEADER_SIZE;
  o.setUint16(pass + 2, passFlags(scene, view.look) | PassFlags.ClearColor | PassFlags.ClearDepth, true);
  o.setUint32(pass + 16, scene.flags & PassFlags.ClearColor ? scene.clearRgba : EDITOR_BACKDROP, true);
  const at = payload[0] as number;
  const { width, height } = pictureSizeFor(view.width, view.height, view.pixel);
  for (let i = 0; i < 16; i++) {
    o.setFloat32(at + i * 4, view.view[i] as number, true);
    o.setFloat32(at + 64 + i * 4, view.projection[i] as number, true);
  }
  o.setUint16(at + 128, width, true);
  o.setUint16(at + 130, height, true);
  // Square pixels: the picture has the shape of the canvas.
  o.setUint16(at + 132, 0, true);
  o.setUint16(at + 134, 0, true);
  o.setUint32(at + 188, o.getUint32(at + 188, true) & ~Scene3DFlags.Fog, true);
  for (const finish of payload.slice(1)) setFinish(o, finish, 1);
  if (!view.look) {
    o.setFloat32(at + 168, 0, true);
    o.setFloat32(at + 172, 0, true);
    o.setUint8(at + 176, 0);
    o.setUint8(at + 177, 0);
    o.setFloat32(at + 180, 0, true);
    // Nothing mirrors, and what is on the other side stands there to be worked on.
    o.setUint8(at + 220, 0);
    for (let i = 0; i < o.getUint32(at + 184, true); i++) {
      const flags = at + SCENE_3D_HEADER_SIZE + i * DRAW_3D_RECORD_SIZE + 76;
      o.setUint32(flags, o.getUint32(flags, true) & ~(Draw3DFlags.OtherSide | Draw3DFlags.Window), true);
    }
  }
  return { packet: out, draws: o.getUint32(at + 184, true), picture: { width, height } };
}
