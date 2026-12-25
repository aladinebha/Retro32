import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { RObject } from '@retro32/commands';
import { PassFlags, PassKind, readScene3DHeader, Scene3DFlags, validatePacket } from '@retro32/protocol';
import { GameCore } from '@retro32/runtime';
import { lookAt, perspective } from './math3d.ts';
import { EDITOR_LIMITS, game3DOf, gameFrameOf, packetFor2D, packetFor3D, pictureSizeFor, type View3DParams } from './packet-view.ts';
import { projectForView } from './view-project.ts';

const root = new URL('../../', import.meta.url).pathname;
const wasm = readFileSync(`${root}dist/wasm/retro32_ffi.wasm`);

/** The engine's frame for an example project, as the editor asks for it. */
async function engineBase(id: string): Promise<Uint8Array> {
  const core = await GameCore.fromBytes(wasm);
  const project = projectForView(JSON.parse(readFileSync(`${root}examples/${id}/project.json`, 'utf8')) as RObject);
  core.load(JSON.stringify(project));
  return core.packet(1).slice();
}

function viewFor(width: number, height: number, pixel: number, look: boolean): View3DParams {
  const picture = pictureSizeFor(width, height, pixel);
  return {
    width,
    height,
    pixel,
    look,
    view: lookAt([4, 5, 9], [0, 1, 0], [0, 1, 0]),
    projection: perspective((60 * Math.PI) / 180, picture.width / picture.height, 0.1, 400),
  };
}

function sceneHeaderOf(packet: Uint8Array) {
  const checked = validatePacket(packet, { limits: EDITOR_LIMITS });
  assert.ok(checked.ok, checked.ok ? '' : checked.error);
  if (!checked.ok) throw new Error('unreachable');
  const passes = checked.packet.passes;
  const scene = passes.filter((p) => p.kind === PassKind.Scene3D);
  assert.equal(passes.length, 1, 'the 3D view is one pass');
  assert.equal(scene.length, 1, 'and that pass is the 3D one');
  const pass = scene[0];
  if (!pass) throw new Error('unreachable');
  return { pass, header: readScene3DHeader(checked.packet, pass) };
}

test('the picture size is the canvas over the pixel size, never below 1', () => {
  assert.deepEqual(pictureSizeFor(1280, 720, 1), { width: 1280, height: 720 });
  assert.deepEqual(pictureSizeFor(1280, 720, 4), { width: 320, height: 180 });
  assert.deepEqual(pictureSizeFor(1281, 721, 4), { width: 320, height: 180 });
  assert.deepEqual(pictureSizeFor(2, 2, 8), { width: 1, height: 1 });
  assert.deepEqual(pictureSizeFor(640, 360, 0), { width: 640, height: 360 }, 'a pixel size under one is one');
});

test("the 3D view of Gem Garden: one 3D pass, the engine's own draws, the editor's camera and size", async () => {
  const base = await engineBase('gem-garden');
  const game = game3DOf(base);
  assert.ok(game, 'the engine made a 3D pass');
  if (!game) return;
  const view = viewFor(1280, 720, 4, true);
  const made = packetFor3D(base, view);
  assert.equal(made.draws, game.draws, 'every mesh the game draws is drawn');
  assert.deepEqual(made.picture, { width: 320, height: 180 });

  const { pass, header } = sceneHeaderOf(made.packet);
  assert.ok(pass.flags & PassFlags.ClearColor, 'cleared (the 3D view is the whole picture)');
  assert.ok(pass.flags & PassFlags.ClearDepth, 'and its depth too');
  assert.equal(header.count, game.draws);
  assert.equal(header.internalWidth, 320);
  assert.equal(header.internalHeight, 180);
  assert.deepEqual(Array.from(header.displayAspect), [0, 0], 'square pixels: the picture has the shape of the canvas');
  assert.equal(header.flags & Scene3DFlags.Fog, 0, "no fog in the editor's view");
  for (let i = 0; i < 16; i++) {
    assert.equal(header.view[i], Math.fround(view.view[i] as number), `view[${i}]`);
    assert.equal(header.projection[i], Math.fround(view.projection[i] as number), `projection[${i}]`);
  }
  // The game's own look is kept when asked for.
  const engineHeader = sceneHeaderOf(packetFor3D(base, { ...view, look: true }).packet).header;
  assert.equal(engineHeader.colorBits, header.colorBits);
});

test('the game look is on: its snapping, colour depth and dither stay; off: a clean picture', async () => {
  const base = await engineBase('gem-garden');
  const checked = validatePacket(base);
  assert.ok(checked.ok);
  if (!checked.ok) return;
  const scenePass = checked.packet.passes.find((p) => p.kind === PassKind.Scene3D);
  assert.ok(scenePass);
  if (!scenePass) return;
  const game = readScene3DHeader(checked.packet, scenePass);

  const withLook = sceneHeaderOf(packetFor3D(base, viewFor(960, 540, 3, true)).packet).header;
  assert.equal(withLook.snapPrecision, game.snapPrecision);
  assert.equal(withLook.affine, game.affine);
  assert.equal(withLook.colorBits, game.colorBits);
  assert.equal(withLook.dither, game.dither);
  assert.equal(withLook.ditherStrength, game.ditherStrength);
  assert.equal(withLook.internalWidth, 320);
  assert.equal(withLook.internalHeight, 180);

  const clean = sceneHeaderOf(packetFor3D(base, viewFor(960, 540, 1, false)).packet).header;
  assert.equal(clean.snapPrecision, 0, 'vertices are not snapped');
  assert.equal(clean.affine, 0, 'textures are not warped');
  assert.equal(clean.colorBits, 0, 'the colour depth is not reduced');
  assert.equal(clean.dither, 0);
  assert.equal(clean.ditherStrength, 0);
  assert.equal(clean.internalWidth, 960);
  assert.equal(clean.internalHeight, 540);
  // The light and the draws are the engine's either way.
  assert.deepEqual(Array.from(clean.lightDir), Array.from(game.lightDir));
  assert.equal(clean.ambient, game.ambient);
  assert.equal(clean.count, game.count);
});

test("a large canvas is accepted with the editor's limits, in 2D and in 3D, and the limits are still there", async () => {
  const flat = await engineBase('coin-run');
  const solid = await engineBase('gem-garden');

  // A 3600 x 2600 canvas has more pixels than the picture of a game may have (4096 x 2160): the editor's limits take it.
  const wide2d = packetFor2D(flat, { width: 3600, height: 2600, cx: 160, cy: 112, zoom: 4, look: true });
  const checked2d = validatePacket(wide2d.packet, { limits: EDITOR_LIMITS });
  assert.ok(checked2d.ok, checked2d.ok ? '' : checked2d.error);
  assert.equal(validatePacket(wide2d.packet).ok, false, 'the default budget would have refused it (that is why the editor raises it)');

  const wide3d = packetFor3D(solid, viewFor(3600, 2600, 1, false));
  const checked3d = validatePacket(wide3d.packet, { limits: EDITOR_LIMITS });
  assert.ok(checked3d.ok, checked3d.ok ? '' : checked3d.error);
  assert.equal(validatePacket(wide3d.packet).ok, false);

  // Past the editor's own limit it is still refused.
  const tooWide = packetFor3D(solid, viewFor(4100, 1000, 1, false));
  const refused = validatePacket(tooWide.packet, { limits: EDITOR_LIMITS });
  assert.equal(refused.ok, false, 'a canvas wider than 4096 is not accepted');
});

test('what the engine made decides which view can be drawn', async () => {
  const flat = await engineBase('coin-run');
  const solid = await engineBase('gem-garden');
  const hybrid = await engineBase('empty-hybrid');
  const bare2d = await engineBase('empty-2d');
  const bare3d = await engineBase('empty-3d');

  assert.equal(game3DOf(flat), undefined, 'a 2D game has no 3D pass');
  assert.ok(gameFrameOf(flat), 'and it has its 2D frame');
  assert.ok(game3DOf(solid));
  assert.ok(gameFrameOf(solid), 'its screen-space HUD is a 2D pass it has, and that has a frame');
  const solidPasses = validatePacket(solid);
  assert.ok(solidPasses.ok);
  if (solidPasses.ok) {
    assert.deepEqual(
      solidPasses.packet.passes.map((p) => p.kind),
      [PassKind.Scene3D, PassKind.Sprites2D],
      'the 3D pass and then the HUD',
    );
  }
  assert.ok(game3DOf(hybrid), 'a hybrid project has a 3D pass');

  assert.equal(gameFrameOf(bare3d), undefined, 'an empty 3D scene has no 2D pass');
  assert.equal(game3DOf(bare2d), undefined, 'an empty 2D scene has no 3D pass');
  assert.throws(() => packetFor3D(bare2d, viewFor(640, 360, 1, false)), /no 3D pass/);
  assert.throws(() => packetFor2D(bare3d, { width: 640, height: 360, cx: 0, cy: 0, zoom: 1, look: true }), /no 2D pass/);
  assert.throws(() => packetFor3D(new Uint8Array(12), viewFor(640, 360, 1, false)), /not valid/);
});
