/** The game's look in the editor's own pictures: its dark, its effects and its palette through the editor's camera, or none of it. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { JsonObject, RObject } from '@retro32/commands';
import {
  Draw3DFlags,
  newDraw3D,
  PassFlags,
  PassKind,
  type PassView,
  readDraw3D,
  readFinish,
  readLights2DHeader,
  readScene3DHeader,
  validatePacket,
} from '@retro32/protocol';
import { GameCore } from '@retro32/runtime';
import { Edits } from './edit.ts';
import { visualsOf3, worldTransforms3 } from './geometry3d.ts';
import { EDITOR_LIMITS, game3DOf, packetFor2D, packetFor3D } from './packet-view.ts';
import { ENTITY_PRESETS, unusedFields } from './presets.ts';
import { type SceneView, sceneOf } from './project-view.ts';
import { memoryLibrary, newHost } from './test-kit.ts';
import { EditorUi } from './ui-state.ts';
import { projectForView } from './view-project.ts';

const wasm = readFileSync(new URL('../../dist/wasm/retro32_ffi.wasm', import.meta.url));
const LOOK = { preset: 'game-boy', glow: 0.5, glowSize: 0.1, grain: 0.2, textures: 'smooth', output: 'window' };

/** A night with a lamp near and one far outside of what the game shows, and a word on the screen. */
const game = (look: object): RObject => {
  const sprite = (space: string) => ({ Transform2D: { position: [20, 20] }, SpriteRenderer: { atlas: 'hero', space } });
  const lamp = (x: number) => ({ Transform2D: { position: [x, 100] }, Light: { kind: 'lamp', range: 40 } });
  const parts = [sprite('world'), sprite('screen'), lamp(100), lamp(5000), { Transform3D: { position: [0, 0, 0] }, MeshRenderer: { mesh: 'box' } }];
  return {
    schemaVersion: 2,
    id: 'night',
    name: 'Night',
    kind: 'hybrid',
    engineVersion: '0.1.0',
    settings: { simulation: { fixedStepHz: 60, seed: 1 }, look, render2d: { virtualWidth: 320, virtualHeight: 200 }, render3d: 'authentic-3d-retro' },
    entryScene: 'main',
    assets: [
      { id: 'hero', kind: 'atlas', source: 'builtin:hero', grid: { cell: [32, 32], columns: 4, frames: 4 } },
      { id: 'box', kind: 'mesh', source: 'builtin:cube' },
    ],
    scenes: [
      {
        id: 'main',
        name: 'Main',
        fade: { seconds: 1 },
        environment: { light: '#202840' },
        entities: parts.map((components, i) => ({ id: i + 1, name: `Thing ${i + 1}`, components })),
      },
    ],
  } as unknown as RObject;
};

const read = (packet: Uint8Array) => {
  const checked = validatePacket(packet, { limits: EDITOR_LIMITS });
  if (!checked.ok) assert.fail(checked.error);
  const of = (kind: number): PassView[] => checked.packet.passes.filter((p) => p.kind === kind);
  return { pkt: checked.packet, passes: checked.packet.passes, of };
};

test('the 2D view shows the dark, the lamps and the effects of the game through its own camera, or the sprites alone', async () => {
  const core = await GameCore.fromBytes(wasm);
  core.load(JSON.stringify(projectForView(game(LOOK))));
  const view = { width: 4000, height: 4000, cx: 5000, cy: 100, zoom: 10 };
  const base = core.packetFor({ x: view.cx, y: view.cy, zoom: view.zoom, width: view.width, height: view.height, snap: true }).slice();

  const { pkt, passes, of } = read(packetFor2D(base, { ...view, look: true }).packet);
  assert.deepEqual(
    passes.map((p) => p.kind),
    [PassKind.Sprites2D, PassKind.Lights2D, PassKind.Finish, PassKind.Sprites2D, PassKind.Finish],
    'in the order in which the game draws them',
  );
  const lights = readLights2DHeader(pkt, of(PassKind.Lights2D)[0] as PassView);
  assert.deepEqual([lights.virtualWidth, lights.virtualHeight, lights.cameraX, lights.cameraY, lights.zoom, lights.count], [4000, 4000, 5000, 100, 10, 2]);
  const [light, end] = of(PassKind.Finish).map((p) => readFinish(pkt, p));
  // The game's picture is 200 high, 2000 on this canvas, which is half of it.
  assert.ok(Math.abs((light?.glowSize ?? 0) - 0.05) < 1e-6);
  assert.equal(end?.palette.length, 4);
  assert.ok(passes.every((p) => (p.flags & PassFlags.Window) === 0));
  assert.ok(((passes[0]?.flags ?? 0) & PassFlags.Smooth) !== 0);

  const bare = read(packetFor2D(base, { ...view, look: false }).packet);
  assert.deepEqual(
    bare.passes.map((p) => [p.kind, p.flags & PassFlags.Smooth]),
    [
      [PassKind.Sprites2D, 0],
      [PassKind.Sprites2D, 0],
    ],
  );
});

test('a scene that fades in is seen at once in the editor', async () => {
  const core = await GameCore.fromBytes(wasm);
  core.load(JSON.stringify(projectForView(game({ preset: 'ps1', grain: 0.1 }))));
  const { pkt, of } = read(packetFor2D(core.packet(1).slice(), { width: 320, height: 200, cx: 160, cy: 100, zoom: 1, look: true }).packet);
  for (const p of of(PassKind.Finish)) assert.equal(readFinish(pkt, p).fade, 0);
});

test('the 3D view has the effects and the palette too, and knows whether the picture has large pixels', async () => {
  const core = await GameCore.fromBytes(wasm);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const view = { width: 640, height: 400, pixel: 1, view: identity, projection: identity };
  for (const [look, fine] of [
    [LOOK, true],
    [{ preset: 'ps1' }, false],
    [{ preset: 'modern' }, true],
  ] as const) {
    core.load(JSON.stringify(projectForView(game(look))));
    const base = core.packet(1).slice();
    assert.equal(game3DOf(base)?.fine, fine);
    const on = read(packetFor3D(base, { ...view, look: true }).packet);
    assert.equal(on.passes[0]?.kind, PassKind.Scene3D);
    assert.equal(on.of(PassKind.Sprites2D).length, 0);
    assert.equal(
      on.of(PassKind.Finish).some((p) => readFinish(on.pkt, p).palette.length === 4),
      look === LOOK,
    );
    assert.deepEqual(
      read(packetFor3D(base, { ...view, look: false }).packet).passes.map((p) => p.kind),
      [PassKind.Scene3D],
    );
  }
});

test('the plain 3D view is dry and shows what is on the other side; the game look has it in the mirror', async () => {
  const core = await GameCore.fromBytes(wasm);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  core.load(readFileSync(new URL('../../tests/games/after-the-rain/project.json', import.meta.url), 'utf8'));
  const base = core.packet(1).slice();
  const seen = (look: boolean): [number, number[]] => {
    const { pkt } = read(packetFor3D(base, { width: 640, height: 400, pixel: 1, view: identity, projection: identity, look }).packet);
    const pass = pkt.passes[0] as PassView;
    const { count, wet } = readScene3DHeader(pkt, pass);
    const sides = Array.from({ length: count }, (_, i) => readDraw3D(pkt, pass, i, newDraw3D()).flags & (Draw3DFlags.OtherSide | Draw3DFlags.Window));
    return [Math.round(wet.strength * 10), sides.filter((f) => f !== 0).sort()];
  };
  assert.deepEqual(seen(true), [8, [Draw3DFlags.Window, Draw3DFlags.OtherSide].sort()]);
  assert.deepEqual(seen(false), [0, []]);
});

test('the look is changed for the game and for a scene as one change each; a lamp in a bright 2D scene makes it a night, once', async () => {
  const { host } = await newHost(memoryLibrary(), { kind: '2d' });
  await host.call('project.create', { id: 'look-test', name: 'Look test', kind: '2d' });
  const ui = new EditorUi(host);
  const edits = new Edits(host, ui);
  const scene = () => sceneOf(host.project, ui.scene);
  const preset = (id: string) => ENTITY_PRESETS.find((p) => p.id === id) as (typeof ENTITY_PRESETS)[number];
  const settings = () => host.project.settings as unknown as JsonObject;
  await edits.setLook(undefined, { look: { preset: 'ps1' } });
  await edits.setLook(ui.scene, { look: { preset: 'game-boy' }, fade: { seconds: 1 } });
  assert.deepEqual([settings().look, scene()?.look, scene()?.fade], [{ preset: 'ps1' }, { preset: 'game-boy' }, { seconds: 1 }]);
  await edits.setLook(ui.scene, { look: null });
  assert.equal(scene()?.look, undefined);

  const revision = host.doc.revision;
  const lamp = (await edits.addPreset(preset('lamp2d'))) as number;
  assert.equal(host.doc.revision, revision + 1, 'one change');
  assert.equal(scene()?.environment?.light, '#404870');
  await edits.updateScene(ui.scene, { environment: { light: '#101010' } });
  await edits.addPreset(preset('lamp2d'));
  assert.equal(scene()?.environment?.light, '#101010', 'a dark that somebody has chosen stays');
  const parts = scene()?.entities.find((e) => e.id === lamp)?.components ?? {};
  assert.deepEqual(unusedFields('Light', parts, '2d'), ['ambient', 'ground', 'direction', 'cone']);
  assert.deepEqual(unusedFields('Light', { Light: {} }, '3d'), ['range', 'intensity', 'cone']);

  await edits.addPreset(preset('snow2d'));
  await edits.addPreset(preset('fire2d'));
  const sheets = (host.project.assets as unknown as { source: string }[]).filter((a) => a.source === 'builtin:particles');
  assert.equal(sheets.length, 1, 'the pictures of particles come once');
  const viewed = projectForView(host.project, undefined, ui.scene).scenes as unknown as SceneView[];
  const emitters = viewed[0]?.entities.flatMap((e) => (e.components.ParticleEmitter ? [e.components.ParticleEmitter as { warm?: boolean }] : [])) ?? [];
  assert.deepEqual([emitters.length, emitters.every((e) => e.warm === true)], [2, true], 'they fly already in the picture of the editor');
});

test('a lamp turns with its entity and is shown as far as it shines; the sun is an arrow as before', () => {
  const turned = [0, 0, Math.SQRT1_2, Math.SQRT1_2]; // a quarter around z: down becomes +x
  const entities = [
    { id: 1, name: 'Sun', components: { Transform3D: { rotation: turned }, Light: { direction: [0, -1, 0] } } },
    { id: 2, name: 'Torch', components: { Transform3D: { position: [0, 2, 0], rotation: turned }, Light: { kind: 'lamp', range: 5, cone: 40 } } },
  ];
  const s = { id: 'main', name: 'Main', entities } as unknown as SceneView;
  const [sun, torch] = visualsOf3(s, worldTransforms3(s), () => undefined);
  assert.deepEqual([sun?.light?.direction, sun?.light?.lamp], [[0, -1, 0], undefined]);
  const [x, y] = torch?.light?.direction ?? [];
  assert.ok(Math.abs((x ?? 0) - 1) < 1e-6 && Math.abs(y ?? 1) < 1e-6);
  assert.equal(torch?.light?.lamp?.range, 5);
});
