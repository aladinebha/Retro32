/**
 * What the project's rules allow, the renderer draws: the largest picture of every kind of game goes through the real core and through the
 * check that the renderer makes of every frame. Before, a 1920 x 1080 game with 3D and 2D stopped at the moment its first text appeared.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_PICTURE_PIXELS, PASSES_OF_A_GAME, validatePacket } from '@retro32/protocol';
import { GameCore } from '@retro32/runtime';
import { validateProject } from './project-validate.ts';
import { readWasm, SHIPPED_WASM } from './script-runner.ts';

type Size = readonly [width: number, height: number];
const SIZES: readonly Size[] = [
  [320, 180],
  [1920, 1080],
  [2048, 1152],
  [2560, 1440],
  [3840, 2160],
  [4096, 2160],
  [2160, 4096],
];

/** A game with one thing in its world, a lamp in the dark, and one text on the screen, which is a pass of its own. */
function game(kind: '2d' | '3d' | 'hybrid', [width, height]: Size): Record<string, unknown> {
  const render2d = { virtualWidth: width, virtualHeight: height, displayAspect: 'square' };
  const render3d = { preset: 'clean-3d-retro', internalWidth: width, internalHeight: height };
  const entities = [
    { id: 1, name: 'Words', components: { Transform2D: { position: [10, 10] }, Text2D: { atlas: 'letters', text: 'ready', space: 'screen' } } },
    ...(kind === '3d'
      ? []
      : [
          { id: 2, name: 'Camera', components: { Transform2D: {}, Camera2D: {} } },
          { id: 3, name: 'Thing', components: { Transform2D: {}, SpriteRenderer: { atlas: 'letters' } } },
          { id: 5, name: 'Lamp', components: { Transform2D: {}, Light: { kind: 'lamp' } } },
        ]),
    ...(kind === '2d' ? [] : [{ id: 4, name: 'Eye', components: { Transform3D: {}, Camera3D: {} } }]),
  ];
  return {
    schemaVersion: 1,
    engineVersion: '0.1.0',
    id: 'picture-sizes',
    name: 'Picture sizes',
    kind,
    settings: { simulation: { fixedStepHz: 60, seed: 1 }, ...(kind === '3d' ? {} : { render2d }), ...(kind === '2d' ? {} : { render3d }) },
    assets: [
      {
        id: 'letters',
        kind: 'atlas',
        source: 'builtin:letters',
        grid: { cell: [8, 10], columns: 8, frames: 28 },
        font: { chars: 'abcdefghijklmnopqrstuvwxyz ?', spacing: 0, lineHeight: 12 },
      },
    ],
    scenes: [{ id: 'main', name: 'Main', environment: { light: '#203040' }, entities }],
    entryScene: 'main',
  };
}

test('every size of picture that a project may have can be drawn, with a text on the screen', async () => {
  const core = await GameCore.fromBytes(readWasm(SHIPPED_WASM));
  const passes = { '2d': 3, '3d': 2, hybrid: PASSES_OF_A_GAME };
  for (const kind of ['2d', '3d', 'hybrid'] as const) {
    for (const size of SIZES) {
      const project = game(kind, size);
      const what = `${kind} at ${size.join(' x ')}`;
      assert.deepEqual(validateProject(project), [], what);
      core.load(JSON.stringify(project));
      core.step({ buttons: 0, move: [0, 0], look: [0, 0] });
      const checked = validatePacket(core.packet(1));
      assert.ok(checked.ok, `${what}: ${checked.ok ? '' : checked.error}`);
      assert.equal(checked.packet.passes.length, passes[kind], `${what}: the text has a pass of its own`);
    }
  }
});

test('a picture that is larger is refused when the project is checked and when it is loaded, not when the game runs', async () => {
  const core = await GameCore.fromBytes(readWasm(SHIPPED_WASM));
  for (const kind of ['2d', '3d', 'hybrid'] as const) {
    const project = game(kind, [4096, 2161]);
    assert.match(validateProject(project).join('\n'), new RegExp(`a picture has at most ${MAX_PICTURE_PIXELS} pixels`), kind);
    assert.throws(() => core.load(JSON.stringify(project)), new RegExp(`a picture has at most ${MAX_PICTURE_PIXELS} pixels`), kind);
  }
});
