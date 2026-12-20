/**
 * The editor's picture of a scene is the engine's own frame packet for the project at its first tick, with the camera
 * replaced by the editor's: the world pass is given the size of the viewport and the editor's centre and zoom, and the
 * HUD pass (what the game draws in screen space) is moved to where the game's picture is in the world. A 3D pass is left
 * out (the 3D viewport draws that one). Nothing is re-drawn by the editor itself; the renderer draws what the engine
 * made, so sprites look as they do in the game.
 */
import { HEADER_SIZE, PASS_DESC_SIZE, PassFlags, PassKind, type PassView, SPRITES_2D_HEADER_SIZE, SpritesFlags, validatePacket } from '@retro32/protocol';
import type { GameFrame } from './geometry2d.ts';

/**
 * What the renderer may be asked to draw in the editor. The packets are made here, from the engine's own, so the budgets
 * that protect a renderer from a hostile packet are raised to what a large screen needs: each of the two sprite passes is
 * as large as the canvas, at most 4096 x 4096.
 */
export const EDITOR_LIMITS = { maxTargetPixelsPerPacket: 2 * 4096 * 4096 } as const;

export interface View2DParams {
  /** The size of the canvas in device pixels. */
  width: number;
  height: number;
  /** The world point at the middle of the canvas, and device pixels for one world unit. */
  cx: number;
  cy: number;
  zoom: number;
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

/**
 * A new packet that draws `base` (the engine's packet for the project) as the editor's 2D view shows it. Throws when
 * `base` is not a packet with a world pass. Pixel snapping is used when the zoom is a whole number of device pixels per
 * unit (the game's own look); between whole numbers it is off, so that zooming is smooth.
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
  const keep: PassView[] = hud ? [world, hud] : [world];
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

  // The world pass: always cleared (a hybrid project's clear belongs to its 3D pass), sized to the canvas, looking where the editor looks.
  const snap = Number.isInteger(view.zoom) && view.zoom >= 1 ? SpritesFlags.PixelSnap : 0;
  const worldAt = payload[0] as number;
  o.setUint16(HEADER_SIZE + 2, world.flags | PassFlags.ClearColor, true);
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
    setSpritesHeader(o, payload[1] as number, view.width, view.height, (view.width / 2 - screenLeft) / zoom, (view.height / 2 - screenTop) / zoom, zoom, snap);
  }
  return { packet: out, frame, sprites: v.getUint32(world.offset + 24, true) };
}

function setSpritesHeader(o: DataView, at: number, width: number, height: number, cx: number, cy: number, zoom: number, flags: number): void {
  if (SPRITES_2D_HEADER_SIZE !== 32) throw new Error('the sprite pass header changed');
  o.setUint16(at, width, true);
  o.setUint16(at + 2, height, true);
  // Square pixels: the picture is shown at the shape of the canvas.
  o.setUint16(at + 4, 0, true);
  o.setUint16(at + 6, 0, true);
  o.setFloat32(at + 8, cx, true);
  o.setFloat32(at + 12, cy, true);
  o.setFloat32(at + 16, zoom, true);
  o.setFloat32(at + 20, 0, true);
  o.setUint32(at + 28, flags, true);
}
