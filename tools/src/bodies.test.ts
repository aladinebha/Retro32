/** Loose things (`Body3D`): what the core says of them, and what Jolt Physics makes of it. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StepInput } from '@retro32/runtime';
import { compileOrThrow, startScriptedGame } from './script-runner.ts';

const quiet: StepInput = { buttons: 0, move: [0, 0], look: [0, 0], pointer: [0, 0, 0] };

const box = (position: number[], more: object = {}) => ({ Transform3D: { position }, Body3D: { shape: 'box', size: [1, 1, 1], asleep: false, ...more } });

/** A floor whose top is at 0, and what else there is. `code` is the inside of a behavior on a thing of its own. */
async function play(things: object[], code = '', prefabs: object[] = []) {
  const all = [{ Transform3D: { position: [0, -0.5, 0] }, Collider3D: { shape: 'box', size: [40, 1, 40] } }, ...things];
  const project = JSON.stringify({
    schemaVersion: 2,
    engineVersion: '0.1.0',
    id: 'loose',
    name: 'Loose things',
    kind: '3d',
    settings: { simulation: { fixedStepHz: 60, seed: 1 }, render3d: 'clean-3d-retro' },
    assets: [{ id: 'code', kind: 'script', source: 'scripts/code.ts' }],
    entryScene: 'a',
    prefabs,
    scenes: [
      {
        id: 'a',
        name: 'A',
        entities: [
          ...all.map((components, i) => ({ id: i + 1, name: `Thing ${i}`, components })),
          { id: 90, name: 'Script', components: { Transform3D: {}, Script: { script: 'code' } } },
        ],
      },
    ],
  });
  const text = `import { Behavior, log, physics, world, type Entity } from 'retro32';
    export default class extends Behavior { t = 0; other: Entity | undefined; override onUpdate() { this.t++; ${code} } }`;
  const scripts = await compileOrThrow([{ id: 'code', file: 'scripts/code.ts', text }] as never);
  const game = await startScriptedGame({ project, scripts });
  const at = (id: number) => {
    const names = ['transform3d.position.x', 'transform3d.position.y', 'transform3d.position.z'];
    const { props } = JSON.parse(game.sim.core.scriptCall('{"op":"props"}')) as { props: [string][] };
    return names.map((n) =>
      game.sim.core.scriptGet(
        id,
        props.findIndex(([p]) => p === n),
      ),
    ) as [number, number, number];
  };
  const run = (steps: number, input = quiet) => {
    for (let i = 0; i < steps; i++) game.sim.frame([input], undefined);
  };
  return { ...game, at, run };
}

const near = (a: number, b: number, by = 0.03): void => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);

test('a loose box falls, comes to lie on what is solid, and falls asleep', async () => {
  const g = await play([box([0, 3, 0])]);
  g.run(20);
  const [, falling] = g.at(2);
  assert.ok(falling < 2.6 && falling > 1, `after a third of a second it is at ${falling}`);
  g.run(200);
  near(g.at(2)[1], 0.5);
  assert.equal(g.sim.host.loose?.awake(2), false);
  g.cleanup();
});

test('what is asleep stays where it was put, until it is touched', async () => {
  const g = await play([box([0, 3, 0], { asleep: true })], "if (this.t === 30) world.find('Thing 1')?.body3D?.push({ x: 0, y: 0, z: 0 });");
  g.run(25);
  assert.deepEqual(g.at(2), [0, 3, 0]);
  g.run(200);
  near(g.at(2)[1], 0.5);
  g.cleanup();
});

test('a thing that is kept for later is put somewhere and thrown', async () => {
  const g = await play(
    [box([0, -50, 0], { asleep: true })],
    `const e = world.find('Thing 1');
     if (this.t === 10 || this.t === 100) e?.teleport(3, 2, 0);
     if (this.t === 100) e?.body3D?.push({ x: 0, y: 3, z: 0 });
     if (this.t === 200) e?.teleport(0, -50, 0);`,
  );
  g.run(99);
  assert.deepEqual(g.at(2), [3, 2, 0]);
  g.run(15);
  assert.ok(g.at(2)[1] > 2.2, `it flies: ${g.at(2)}`);
  g.run(200);
  assert.deepEqual(g.at(2), [0, -50, 0]);
  g.cleanup();
});

test('the shapes lie as high as they are', async () => {
  const g = await play([
    { Transform3D: { position: [0, 1, 0] }, Body3D: { shape: 'sphere', radius: 0.3, asleep: false } },
    { Transform3D: { position: [3, 1, 0] }, Body3D: { shape: 'cylinder', radius: 0.4, height: 0.8, asleep: false } },
    { Transform3D: { position: [6, 1, 0] }, Body3D: { shape: 'box', size: [0.5, 0.9, 0.5], offset: [0, 0.45, 0], asleep: false } },
  ]);
  g.run(240);
  near(g.at(2)[1], 0.3);
  near(g.at(3)[1], 0.4);
  near(g.at(4)[1], 0);
  g.cleanup();
});

test('a script throws a loose thing, and hears it land', async () => {
  const g = await play(
    [box([0, 0.5, 0])],
    `if (this.t === 10) this.other = world.find('Thing 1');
     if (this.t === 10) this.other?.body3D?.push({ x: 4, y: 5, z: 0 }, { x: 0, y: 0, z: -3 });
     for (const k of physics.knocks()) if (this.t > 15 && k.entity.name === 'Thing 1') log.info(\`knock \${k.speed > 2}\`);
     if (this.t === 12) log.info(\`\${this.other?.body3D?.mass} \${this.other?.body3D?.awake} \${(this.other?.body3D?.velocity.x ?? 0) > 3.5}\`);`,
  );
  const lines: string[] = [];
  for (let i = 0; i < 200; i++) lines.push(...g.sim.frame([quiet], undefined).logs.map((l) => l.text));
  assert.equal(lines[0], '5 true true');
  assert.ok(lines.includes('knock true'), 'nobody heard it');
  assert.ok(g.at(2)[0] > 1.5, `it flew to ${g.at(2)[0]}`);
  g.cleanup();
});

test('a blast throws what is near and light the furthest', async () => {
  const g = await play([box([1, 0.5, 0]), box([-1, 0.5, 0], { mass: 90 }), box([0, 0.5, 9])], 'if (this.t === 5) physics.blast({ x: 0, y: 0.5, z: 0 }, 4, 8);');
  g.run(200);
  const [light, heavy, far] = [g.at(2)[0], g.at(3)[0], g.at(4)];
  assert.ok(light > 2 && -heavy > 1.05 && light > -heavy, `${light} and ${heavy}`);
  near(far[2], 9);
  g.cleanup();
});

test('whoever walks pushes it and is not stopped', async () => {
  const walker = {
    Transform3D: { position: [0, 0.8, 4] },
    Collider3D: { shape: 'box', size: [0.8, 1.6, 0.8] },
    CharacterController3D: { speed: 4 },
  };
  const both = await play([walker, box([0, 0.5, 1], { asleep: true })]);
  const alone = await play([walker]);
  const forward: StepInput = { ...quiet, move: [0, 127] };
  both.run(90, forward);
  alone.run(90, forward);
  assert.deepEqual(both.at(2), alone.at(2));
  const before = alone.at(2)[2];
  assert.ok(Math.abs(before - 4) > 2, `the character walks (${before})`);
  assert.ok(both.at(3)[2] < 0.7 || both.at(3)[0] !== 0, `the box was pushed: ${both.at(3)}`);
  both.cleanup();
  alone.cleanup();
});

test('it can be put somewhere, spawned and taken away, and what it lay on can vanish', async () => {
  const g = await play(
    [box([0, 0.5, 0]), { Transform3D: { position: [8, 2, 0] }, Collider3D: { shape: 'box', size: [2, 1, 2] } }, box([8, 3, 0])],
    `if (this.t === 60) world.find('Thing 1')?.teleport(5, 4, 0);
     if (this.t === 60) world.spawn('shard', { x: -5, y: 1, z: 0 })?.body3D?.push({ x: 0, y: 6, z: 0 });
     if (this.t === 100) world.find('Thing 2')?.destroy();
     if (this.t === 100) { const e = world.find('Thing 3'); e?.body3D?.push({ x: 0, y: 0.2, z: 0 }); }
     if (this.t === 200) world.find('shard')?.destroy();`,
    [{ id: 'shard', name: 'shard', components: { Transform3D: {}, Body3D: { shape: 'box', size: [0.3, 0.05, 0.2], asleep: false } } }],
  );
  g.run(61);
  assert.ok(g.at(2)[1] > 3.9 && g.at(2)[0] === 5);
  near(g.at(4)[1], 3);
  const shard = Number((JSON.parse(g.sim.core.scriptCall('{"op":"find","name":"shard"}')) as { id: number }).id);
  g.run(20);
  assert.ok(g.at(shard)[1] > 2, `it was thrown up: ${g.at(shard)}`);
  g.run(180);
  near(g.at(2)[0], 5);
  near(g.at(2)[1], 0.5);
  near(g.at(4)[1], 0.5);
  assert.equal(g.sim.host.loose?.has(shard), false);
  assert.equal(g.sim.host.loose?.has(2), true);
  g.cleanup();
});

test('the same game comes out the same', async () => {
  const hashes = [];
  for (let i = 0; i < 2; i++) {
    const things = Array.from({ length: 24 }, (_, n) => box([(n % 4) * 0.7, 1 + n * 0.8, (n % 3) * 0.6], { size: [0.8, 0.5, 0.6] }));
    const g = await play(things, 'if (this.t === 80) physics.blast({ x: 1, y: 0, z: 0.5 }, 5, 12);');
    g.run(260);
    hashes.push(g.sim.hash());
    g.cleanup();
  }
  assert.equal(hashes[0], hashes[1]);
});

test('a loose thing is not solid, and has no parent', async () => {
  await assert.rejects(play([{ ...box([0, 1, 0]), Collider3D: { shape: 'box', size: [1, 1, 1] } }]), /Body3D/);
});
