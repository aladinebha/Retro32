/** How large each part of a picture is drawn, and on what. What it then looks like is in `golden`. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  encodePacket,
  type Finish,
  MAX_TARGET_DIMENSION,
  newSprite2D,
  type PacketView,
  PassFlags,
  type PassInput,
  PassKind,
  type PassView,
  readScene3DHeader,
  validatePacket,
} from '@retro32/protocol';
import { planOf } from './shared/plan.ts';
import { QUALITY } from './shared/quality.ts';

const read = (bytes: Uint8Array): PacketView => {
  const checked = validatePacket(bytes);
  if (!checked.ok) throw new Error(checked.error);
  return checked.packet;
};
const packet = (...passes: PassInput[]): PacketView => read(encodePacket({ passes }));

const HEADER = (() => {
  const example = read(new Uint8Array(readFileSync(new URL('../../protocol/test-vectors/scene-3d.bin', import.meta.url))));
  const {
    count: _,
    lightCount: __,
    billboardCount: ___,
    boneCount: ____,
    trailCount: _____,
    ...header
  } = readScene3DHeader(example, example.passes[0] as PassView);
  return { ...header, internalWidth: 320, internalHeight: 180, displayAspect: [0, 0] as [number, number] };
})();
const NOTHING: Finish = {
  glow: 0,
  glowThreshold: 0.7,
  glowSize: 0.02,
  grain: 0,
  vignette: 0,
  fade: 0,
  fadeColor: 0xff000000,
  seed: 1,
  paletteDither: 0,
  paletteMode: 1,
  bars: 0,
  palette: [],
};
const scene = (flags: number = PassFlags.Window | PassFlags.Smooth): PassInput => ({
  desc: { kind: PassKind.Scene3D, flags },
  scene: { header: HEADER, draws: [] },
});
const letters = (flags: number = PassFlags.Window, records = [newSprite2D()]): PassInput => ({
  desc: { kind: PassKind.Sprites2D, flags },
  sprites: { header: { virtualWidth: 320, virtualHeight: 180, displayAspect: [0, 0], cameraX: 0, cameraY: 0, zoom: 1, rotation: 0, flags: 0 }, records },
});
const finish = (change: Partial<Finish>): PassInput => ({ desc: { kind: PassKind.Finish }, finish: { ...NOTHING, ...change } });

const HD = { width: 1920, height: 1080 };
/** A game in 3D with a line of text: glow on the scene, the text, and grain on both. */
const GAME = [scene(), finish({ glow: 0.5, vignette: 0.3 }), letters(), finish({ grain: 0.2 })];

test('a scene that is drawn as large as it is shown needs no other picture, and what lies over it none of its own', () => {
  const bare = planOf(packet(scene(), letters()), HD, QUALITY.full, false);
  assert.deepEqual(bare, {
    shown: { x: 0, y: 0, ...HD, scale: bare.shown?.scale, integer: false },
    rect: [-1, -1, 1, 1],
    window: HD,
    picture: undefined,
    over: undefined,
  });
  const finished = planOf(packet(...GAME), HD, QUALITY.full, false);
  assert.deepEqual(finished.picture, { ...HD, rect: [-1, -1, 1, 1], smooth: true, enlarged: false });
  assert.equal(finished.over, undefined);
});

test('one that is shown enlarged keeps few lines, and the letters over it are drawn right on the canvas; grain lies under them', () => {
  const p = planOf(packet(...GAME), HD, QUALITY.low, false);
  assert.deepEqual(p.window, { width: 1067, height: 600 });
  assert.deepEqual(p.picture, { width: 1067, height: 600, rect: [-1, -1, 1, 1], smooth: true, enlarged: true });
  assert.deepEqual(p.over, { from: 2, size: HD, picture: undefined, early: 3 });
  // The same without a finish of its own, and without any.
  assert.deepEqual(planOf(packet(scene(), letters(), finish({ grain: 0.2 })), HD, QUALITY.low, false).over, {
    from: 1,
    size: HD,
    picture: undefined,
    early: 2,
  });
  assert.deepEqual(planOf(packet(scene(), letters()), HD, QUALITY.low, false).over, { from: 1, size: HD, picture: undefined, early: undefined });
  // A game that is in 2D and in 3D has a layer for its world as well. When nothing is in it, the glow is still done with few lines.
  const both = planOf(packet(scene(), letters(PassFlags.Window, []), ...GAME.slice(1)), HD, QUALITY.low, false);
  assert.deepEqual(both.over, { from: 3, size: HD, picture: undefined, early: 4 });
  const world = planOf(packet(scene(), letters(), ...GAME.slice(1)), HD, QUALITY.low, false);
  assert.deepEqual([world.over?.from, world.over?.early, world.over?.picture?.height], [1, undefined, 1080]);
});

test('what changes the letters too is done with a fine picture of all of it', () => {
  const fine = { ...HD, rect: [-1, -1, 1, 1], smooth: true, enlarged: false };
  for (const change of [{ fade: 0.5 }, { palette: [0xff000000, 0xffffffff] }, { vignette: 0.5 }, { bars: 0.2 }, { glow: 1 }]) {
    const p = planOf(packet(scene(), letters(), finish({ grain: 0.2, ...change })), HD, QUALITY.low, false);
    assert.deepEqual(p.over, { from: 1, size: HD, picture: fine, early: undefined }, JSON.stringify(change));
  }
  // Two of them after the letters, though each is only grain: nobody has to think about which comes first.
  const twice = planOf(packet(scene(), letters(), finish({ grain: 0.1 }), finish({ grain: 0.1 })), HD, QUALITY.low, false);
  assert.deepEqual([twice.over?.picture, twice.over?.early], [fine, undefined]);
});

test('letters have an end too: on a very large window they are drawn with as many lines as they may have, and enlarged with care', () => {
  const p = planOf(packet(...GAME), { width: 3840, height: 2160 }, QUALITY.low, false);
  assert.deepEqual(p.over?.size, HD);
  assert.deepEqual(p.over?.picture, { ...HD, rect: [-1, -1, 1, 1], smooth: true, enlarged: true });
  const wide = planOf(packet(...GAME), { width: 8000, height: 4500 }, QUALITY.top, false);
  assert.ok((wide.over?.size.width ?? 0) <= MAX_TARGET_DIMENSION && wide.window.width <= MAX_TARGET_DIMENSION);
});

test('when they may not have more lines than the scene, or none lie over it, the whole picture is one', () => {
  assert.equal(planOf(packet(...GAME), HD, { maxLines: 600, letterLines: 600 }, false).over, undefined);
  assert.equal(planOf(packet(scene(), finish({ glow: 1 })), HD, QUALITY.low, false).over, undefined);
  assert.equal(planOf(packet(letters(), scene(), finish({ glow: 1 })), HD, QUALITY.low, false).over, undefined, 'letters behind the scene');
  assert.equal(planOf(packet(letters(), finish({ glow: 1 })), HD, QUALITY.low, false).over, undefined, 'a game in 2D');
  // Letters of hard pixels are no larger than their own picture, and only a scene is drawn as large as the window.
  assert.equal(planOf(packet(scene(), letters(0)), HD, QUALITY.low, false).over, undefined);
});

test('a picture of hard pixels is never drawn at the size of the window, and never smoothed', () => {
  const p = planOf(packet(scene(0), letters(0), finish({ grain: 0.2 })), HD, QUALITY.low, false);
  assert.deepEqual([p.shown?.width, p.shown?.height, p.shown?.scale, p.shown?.integer], [1920, 1080, 6, true]);
  assert.deepEqual(p.picture, { width: 320, height: 180, rect: [-1, -1, 1, 1], smooth: false, enlarged: false });
  assert.equal(p.over, undefined);
  // Whoever shows it may ask for all the room there is; then its pixels are not all of one size.
  const phone = packet(scene(0));
  assert.deepEqual(
    [planOf(phone, { width: 844, height: 390 }, QUALITY.low, false).shown?.height, planOf(phone, { width: 844, height: 390 }, QUALITY.low, true).shown?.height],
    [360, 390],
  );
});

test('a window of another shape keeps black beside the picture, and a packet without a size has the whole canvas', () => {
  const p = planOf(packet(...GAME), { width: 1200, height: 1200 }, QUALITY.low, false);
  assert.deepEqual([p.shown?.x, p.shown?.y, p.shown?.width, p.shown?.height], [0, 262, 1200, 675]);
  assert.deepEqual(p.over?.size, { width: 1200, height: 675 });
  const none = planOf(packet(finish({ grain: 1 })), HD, QUALITY.low, false);
  assert.deepEqual(none, { shown: undefined, rect: [-1, -1, 1, 1], window: HD, picture: undefined, over: undefined });
});
