/** How scenes look: set for the project and for a scene, begun anew with a preset, taken away again, and particles that can be seen at once. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOOKS, PARTICLE_PRESETS, partsOf } from '@retro32/commands/looks';
import { GameCore } from '@retro32/runtime';
import { reader, rig } from './command-rig.ts';
import { validateProject } from './project-validate.ts';
import { readWasm, SHIPPED_WASM } from './script-runner.ts';

interface Shown {
  settings: { look?: unknown; fade?: unknown };
  scenes: { look?: unknown; fade?: unknown; environment?: unknown; entities: { name: string; components: Record<string, Record<string, unknown>> }[] }[];
  assets?: { id: string; source: string }[];
}

test('an empty project begins with a neutral look, and an old one has none', async (t) => {
  for (const [kind, look] of [
    ['2d', { preset: 'modern', textures: 'sharp' }],
    ['3d', { preset: 'modern' }],
    ['hybrid', { preset: 'modern' }],
  ] as const) {
    const r = rig(t);
    await r.call('project.create', { id: 'new-one', name: 'New', kind });
    const project = r.doc.project as unknown as Shown;
    assert.deepEqual(project.settings.look, look);
    assert.deepEqual(validateProject(project), []);
  }
});

test('a look is changed part by part, a preset begins anew, and null takes it away', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'looks', name: 'Looks', kind: 'hybrid' });
  const now = () => r.doc.project as unknown as Shown;
  assert.deepEqual((await r.call('look.set', { look: { grain: 0.2 } })).look, { preset: 'modern', grain: 0.2 });
  await r.call('look.set', { scene: 'main', look: { affine: 1, glow: 0.5 } });
  await r.call('look.set', { scene: 'main', look: { glow: null } });
  assert.deepEqual(now().scenes[0]?.look, { affine: 1 });
  await r.call('look.set', { scene: 'main', look: { preset: 'game-boy', vignette: 0.3 } });
  assert.deepEqual(now().scenes[0]?.look, { preset: 'game-boy', vignette: 0.3 });
  await r.call('look.set', { scene: 'main', look: null, fade: { seconds: 1 }, light: '#202840' });
  assert.equal(now().scenes[0]?.look, undefined);
  assert.deepEqual(now().scenes[0]?.fade, { seconds: 1 });
  assert.deepEqual(now().scenes[0]?.environment, { clearColor: '#7f9fc0', light: '#202840' });
  await r.call('look.set', { scene: 'main', light: null, fade: null });
  assert.deepEqual(now().scenes[0]?.environment, { clearColor: '#7f9fc0' });
  assert.equal(now().scenes[0]?.fade, undefined);
  await r.call('history.undo');
  assert.deepEqual(now().scenes[0]?.fade, { seconds: 1 });
  await r.call('look.set', { scene: 'main', wet: { puddles: 0.7 } });
  await r.call('look.set', { scene: 'main', wet: { ripples: 0 } });
  assert.deepEqual((now().scenes[0]?.environment as { wet?: unknown }).wet, { puddles: 0.7, ripples: 0 });
  await r.call('look.set', { scene: 'main', wet: null });
  assert.equal((now().scenes[0]?.environment as { wet?: unknown }).wet, undefined);
  for (const wrong of [
    {},
    { wet: {} },
    { scene: 'main', wet: { puddles: 2 } },
    { light: '#000000' },
    { look: { preset: 'gba' } },
    { look: { blur: 1 } },
    { scene: 'main', light: 'dark' },
  ]) {
    const before = JSON.stringify(now());
    const e = await r.fail('look.set', wrong);
    assert.ok(['INVALID_PARAMS', 'VALIDATION_FAILED'].includes(e.code), `${JSON.stringify(wrong)}: ${e.code}`);
    assert.equal(JSON.stringify(now()), before);
  }
  assert.equal(((await r.call('look.list', {}, reader)).looks as unknown[]).length, 3);
});

test('every kind of particles can be put into a 2D and a 3D scene, is valid, and is there when the game begins or soon after', async (t) => {
  const core = await GameCore.fromBytes(readWasm(SHIPPED_WASM));
  for (const kind of ['2d', '3d'] as const) {
    const r = rig(t);
    await r.call('project.create', { id: 'parts', name: 'Parts', kind });
    for (const p of PARTICLE_PRESETS) await r.call('particles.add', { scene: 'main', kind: p.id });
    const project = r.doc.project as unknown as Shown;
    assert.equal(project.assets?.length, 1, 'they share one sheet');
    core.load(JSON.stringify(project));
    for (let i = 0; i < 60; i++) core.step({ buttons: 0, move: [0, 0], look: [0, 0] });
    const { entities } = JSON.parse(core.scriptCall('{"op":"inspect","has":"ParticleEmitter"}')) as {
      entities: { name: string; components: { ParticleEmitter: { alive: number } } }[];
    };
    assert.equal(entities.length, PARTICLE_PRESETS.length);
    for (const e of entities) assert.ok(e.components.ParticleEmitter.alive > 2, `${kind} ${e.name}: ${e.components.ParticleEmitter.alive}`);
  }
});

test('particles go with a parent, can be changed as they are added, and are refused where there is no place for them', async (t) => {
  const r = rig(t);
  await r.call('project.create', { id: 'parts', name: 'Parts', kind: '2d' });
  const { id } = await r.call('entity.create', { scene: 'main', name: 'Torch', components: { Transform2D: { position: [50, 60] } } });
  await r.call('particles.add', { scene: 'main', kind: 'fire', parent: id as number, change: { rate: 60, colorEnd: null } });
  const fire = (r.doc.project as unknown as Shown).scenes[0]?.entities.at(-1);
  assert.deepEqual(fire?.components.Transform2D, { position: [0, 0] });
  assert.equal(fire?.components.ParticleEmitter?.rate, 60);
  assert.equal(fire?.components.ParticleEmitter?.colorEnd, undefined);
  assert.equal((await r.fail('particles.add', { scene: 'main', kind: 'fire', in: '3d' })).code, 'INVALID_PARAMS');
  assert.equal((await r.fail('particles.add', { scene: 'main', kind: 'fire', position: [1, 2, 3] })).code, 'INVALID_PARAMS');
  const nowhere = await r.call('entity.create', { scene: 'main', name: 'Idea' });
  assert.equal((await r.fail('particles.add', { scene: 'main', kind: 'fire', parent: nowhere.id as number })).code, 'INVALID_STATE');
});

test('what is said about the looks here is what the core does: a look, and all of its parts one by one, make the same picture', async () => {
  const core = await GameCore.fromBytes(readWasm(SHIPPED_WASM));
  const entities = [
    { id: 1, name: 'Sun', components: { Light: {} } },
    { id: 2, name: 'Box', components: { Transform3D: {}, MeshRenderer: { mesh: 'box' } } },
  ];
  const picture = (settings: object, look?: object): string => {
    const project = {
      schemaVersion: 2,
      id: 'looks',
      name: 'Looks',
      kind: '3d',
      engineVersion: '0.1.0',
      settings: { simulation: { fixedStepHz: 60, seed: 1 }, render3d: 'authentic-3d-retro', ...settings },
      entryScene: 'main',
      assets: [{ id: 'box', kind: 'mesh', source: 'builtin:cube' }],
      scenes: [{ id: 'main', name: 'Main', ...(look ? { look } : {}), entities }],
    };
    assert.deepEqual(validateProject(project), []);
    core.load(JSON.stringify(project));
    return Buffer.from(core.packet(1)).toString('base64');
  };
  const seen = new Set<string>();
  for (const { id } of LOOKS) {
    const whole = picture({ look: { preset: id } });
    seen.add(whole);
    assert.equal(picture({ look: partsOf({ preset: id }) }), whole, id);
    // A scene says what is different there, over what the project says.
    const game = { preset: 'ps1', grain: 0.2 };
    assert.equal(picture({ look: game }, { preset: id, glow: 0.4 }), picture({}, partsOf({ preset: id, glow: 0.4 }, partsOf(game))), id);
    assert.equal(picture({ look: { preset: id } }, { vignette: 0.4 }), picture({}, partsOf({ vignette: 0.4 }, partsOf({ preset: id }))), id);
  }
  assert.equal(seen.size, LOOKS.length);
});
