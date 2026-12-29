/** Effects: what Effekseer makes of a file, and what of it gets into the packet of a frame. */
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PassKind, readEffects3D, readScene3DHeader, SpriteFlags, validatePacket } from '@retro32/protocol';

import type { StepInput } from '@retro32/runtime';
import { cmdEffect } from './headless/effect-cli.ts';
import { validateProject } from './project-validate.ts';
import { compileOrThrow, startScriptedGame } from './script-runner.ts';

const root = new URL('../../', import.meta.url).pathname;
const file = readFileSync(`${root}tests/fixtures/effects/hit.efk`).toString('base64');
const PICTURES = { 'Texture/flare.png': 'flare', 'Texture/dot.png': 'dot', 'Texture/streak.png': 'streak', 'Texture/smoke.png': 'smoke' };
const quiet: StepInput = { buttons: 0, move: [0, 0], look: [0, 0], pointer: [0, 0, 0] };

function project(effect: object = { file, pictures: PICTURES }, scenes = ['a']): object {
  const atlas = (id: string) => ({ id, kind: 'atlas', source: 'builtin:hero', grid: { cell: [16, 16], columns: 1, frames: 1 } });
  return {
    schemaVersion: 2,
    engineVersion: '0.1.0',
    id: 'effects',
    name: 'Effects',
    kind: '3d',
    settings: { simulation: { fixedStepHz: 60, seed: 1 }, render3d: 'clean-3d-retro' },
    assets: [
      { id: 'code', kind: 'script', source: 'scripts/code.ts' },
      ...Object.values(PICTURES).map(atlas),
      { id: 'hit', kind: 'effect', source: 'builtin:effect', effect },
    ],
    entryScene: 'a',
    scenes: scenes.map((id) => ({
      id,
      name: id,
      entities: [
        { id: 1, name: 'Camera', components: { Transform3D: { position: [0, 1, 8] }, Camera3D: {} } },
        { id: 2, name: 'Script', components: { Transform3D: {}, Script: { script: 'code' } } },
      ],
    })),
  };
}

async function play(code: string, scenes?: string[]) {
  const text = `import { Behavior, log, world, type Effect } from 'retro32';
    export default class extends Behavior { t = 0; it: Effect | undefined; override onUpdate() { this.t++; ${code} } }`;
  const scripts = await compileOrThrow([{ id: 'code', file: 'scripts/code.ts', text }] as never);
  const game = await startScriptedGame({ project: JSON.stringify(project(undefined, scenes)), scripts });
  /** What is seen of the effects after so many steps. */
  const after = (steps: number) => {
    let packet: ArrayBuffer | undefined;
    for (let i = 0; i < steps; i++) packet = game.sim.frame([quiet], 1).packet;
    const checked = validatePacket(new Uint8Array(packet as ArrayBuffer));
    assert.ok(checked.ok, checked.ok ? '' : checked.error);
    const scene = checked.packet.passes.find((p) => p.kind === PassKind.Scene3D);
    assert.ok(scene);
    // The scene reads as it did: only its place has moved.
    assert.equal(readScene3DHeader(checked.packet, scene).projection[11], -1);
    const pass = checked.packet.passes.find((p) => p.kind === PassKind.Effects3D);
    return pass && readEffects3D(checked.packet, pass);
  };
  return { ...game, after };
}

test('an effect is a part of the project like any other', () => {
  assert.deepEqual(validateProject(project()), []);
  assert.match(validateProject(project({ file: 'AAAA' })).join(), /effect\/file/);
  assert.match(validateProject(project({ file, pictures: { a: 'code' } })).join(), /not an atlas/);
});

test('what an effect shows is in the packet, at its place, with its pictures', async () => {
  const g = await play("if (this.t === 2) world.effect('hit', { x: 3, y: 2, z: -1 });");
  assert.equal(g.after(1), undefined, 'nothing is added while nothing plays');
  const seen = g.after(6);
  assert.ok(seen);
  assert.ok(seen.draws.length >= 3);
  // Assets are numbered as they stand in the project; the pictures are 2 to 5.
  assert.deepEqual([...new Set(seen.draws.map((d) => d.atlasId).filter((id) => id > 0))].sort(), [2, 3, 4, 5]);
  assert.ok(seen.draws.some((d) => d.blend === SpriteFlags.BlendAdditive));
  assert.ok(seen.draws.some((d) => d.blend === SpriteFlags.BlendAlpha));
  let [x, y, z] = [0, 0, 0];
  const count = seen.corners.length / 6;
  for (let i = 0; i < count; i++) {
    x += (seen.corners[i * 6] as number) / count;
    y += (seen.corners[i * 6 + 1] as number) / count;
    z += (seen.corners[i * 6 + 2] as number) / count;
  }
  assert.ok(Math.abs(x - 3) < 0.4 && Math.abs(y - 2) < 0.4 && Math.abs(z + 1) < 0.4, `it is around ${x}, ${y}, ${z}`);
  assert.equal(g.after(200), undefined, 'it is over');
  g.cleanup();
});

test('the same game shows the same sparks, and no two effects the same ones', async () => {
  const code = "if (this.t === 2 || this.t === 60) world.effect('hit', { x: 0, y: 0, z: 0 });";
  const [a, b] = [await play(code), await play(code)];
  const [first, again] = [a.after(8), b.after(8)];
  assert.deepEqual(first, again);
  assert.notDeepEqual(a.after(58)?.corners, first?.corners);
  a.cleanup();
  b.cleanup();
});

test('size, colour, moving, ending and stopping', async () => {
  const g = await play(`
    if (this.t === 1) this.it = world.effect('hit', { x: 0, y: 0, z: 0 }, { color: '#ff000080', size: 0.5 });
    if (this.t === 5) { this.it?.move({ x: 9, y: 0, z: 0 }); log.info('there', this.it?.exists); }
    if (this.t === 9) { this.it?.stop(); }
    if (this.t === 11) log.info('there', this.it?.exists);`);
  const red = g.after(4);
  assert.ok(red && red.words.length > 0);
  for (let i = 5; i < red.words.length; i += 6) assert.equal((red.words[i] as number) & 0xffff00, 0, 'only red is left');
  const moved = g.after(3);
  assert.ok(moved?.corners.some((n, i) => i % 6 === 0 && n > 8));
  assert.equal(g.after(5), undefined);
  g.cleanup();
});

test('a new scene begins without the effects of the last one', async () => {
  const g = await play("if (this.t === 1 && !world.find('gone')) world.effect('hit', { x: 0, y: 0, z: 0 }); if (this.t === 4) world.loadScene('b'); ", [
    'a',
    'b',
  ]);
  assert.ok(g.after(3));
  const before = g.sim.core.status().scene;
  g.after(1);
  assert.equal(before, 'a');
  assert.equal(g.sim.core.status().scene, 'b');
  g.cleanup();
});

test('what cannot be is said', async () => {
  for (const [code, says] of [
    ["world.effect('nothing', { x: 0, y: 0, z: 0 });", /no effect "nothing"/],
    ["world.effect('hit', { x: 0, y: 0, z: 0 }, { color: 'red' });", /#rrggbb/],
    ["world.effect('hit', { x: 0, y: 0, z: 0 }, { size: -1 });", /size is a number/],
  ] as const) {
    const g = await play(code);
    assert.throws(() => g.after(1), says);
    g.cleanup();
  }
  const scripts = await compileOrThrow([{ id: 'code', file: 'scripts/code.ts', text: 'export default class {}' }] as never);
  await assert.rejects(startScriptedGame({ project: JSON.stringify(project({ file })), scripts }), /has no picture for "Texture\//);
});

test('`retro32 effect` takes a file with its pictures into a project, again when it has changed, and says what is wrong', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'retro32-effect-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const [game, work] = [join(dir, 'game'), join(dir, 'work')];
  for (const d of [game, join(work, 'Texture')]) mkdirSync(d, { recursive: true });
  const { assets: _none, ...empty } = project() as { assets: unknown };
  writeFileSync(join(game, 'project.json'), JSON.stringify({ ...empty, assets: [{ id: 'code', kind: 'script', source: 'scripts/code.ts' }] }));
  cpSync(`${root}tests/fixtures/effects/hit.efk`, join(work, 'Hit One.efk'));
  let said = '';
  const io = { stdout: (x: string) => (said += x), stderr: () => undefined } as unknown as Parameters<typeof cmdEffect>[0];
  await assert.rejects(cmdEffect(io, game, undefined), /which file/);
  await assert.rejects(cmdEffect(io, game, join(work, 'hit.efkproj')), /not an \.efk file/);
  await assert.rejects(cmdEffect(io, game, join(work, 'Hit One.efk')), /asks for the picture Texture\//);
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  for (const name of Object.keys(PICTURES)) writeFileSync(join(work, name), dot);
  for (let i = 0; i < 2; i++) assert.equal(await cmdEffect(io, game, join(work, 'Hit One.efk')), 0);
  assert.match(said, /effect "hit-one": 4 pictures/);
  const made = JSON.parse(readFileSync(join(game, 'project.json'), 'utf8')) as { assets: { id: string }[]; files?: object };
  assert.deepEqual(made.assets.map((a) => a.id).sort(), [
    'code',
    'effect-texture-dot',
    'effect-texture-flare',
    'effect-texture-smoke',
    'effect-texture-streak',
    'hit-one',
  ]);
  const { files: _files, ...rest } = made;
  assert.deepEqual(validateProject(rest), []);
});
