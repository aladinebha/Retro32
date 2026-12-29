/**
 * The script host against the real core: callback order, spawning, destroying,
 * scene changes, API misuse, limits, error positions and hot reload. The
 * scripts are written inline and compiled by the real compiler.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readScene3DHeader, rgba, validatePacket } from '@retro32/protocol';
import { ScriptFailure } from '@retro32/scripting';
import type { ScriptedGame } from './script-runner.ts';
import { IDLE, idle, type MiniEntity, miniProject, scripted, startMini } from './script-test-kit.ts';

const games: ScriptedGame[] = [];
async function start(...args: Parameters<typeof startMini>): Promise<ScriptedGame> {
  const g = await startMini(...args);
  games.push(g);
  return g;
}
test.afterEach(() => {
  for (const g of games.splice(0)) g.cleanup();
});

/** Log lines of the frames run so far, in order. */
function runLogs(game: ScriptedGame, steps: number): string[] {
  const out: string[] = [];
  out.push(...game.sim.takeLogs().logs.map((l) => l.text));
  for (let i = 0; i < steps; i++) out.push(...game.sim.frame([IDLE], undefined).logs.map((l) => l.text));
  return out;
}

/** The failure a frame throws, or undefined. */
function failureOf(game: ScriptedGame, steps = 1): ScriptFailure | undefined {
  try {
    idle(game, steps);
  } catch (e) {
    if (e instanceof ScriptFailure) return e;
    throw e;
  }
  return undefined;
}

const RECORDER = `
import { Behavior, log, time } from 'retro32';
export default class Recorder extends Behavior<{ tag: string }> {
  onStart() { log.info('start:' + this.props.tag); }
  onUpdate() { log.info('update:' + this.props.tag + ':' + time.tick); }
  onDestroy() { log.info('destroy:' + this.props.tag); }
}
`;

test('behaviors start in entity order, then update in entity order every step', async () => {
  const game = await start(
    { rec: RECORDER },
    { entities: [scripted(5, 'B', 'rec', {}, { tag: 'B' }), scripted(2, 'A', 'rec', {}, { tag: 'A' }), scripted(9, 'C', 'rec', {}, { tag: 'C' })] },
  );
  assert.deepEqual(runLogs(game, 2), ['start:A', 'start:B', 'start:C', 'update:A:0', 'update:B:0', 'update:C:0', 'update:A:1', 'update:B:1', 'update:C:1']);
});

test('trigger events reach the lower entity id first, and an exit follows when the other leaves', async () => {
  const mover = `
    import { Behavior, type Entity, log, time } from 'retro32';
    export default class Mover extends Behavior<{ moves?: boolean }> {
      onUpdate() {
        if (!this.props.moves) return;
        if (time.tick === 2) this.entity.teleport(0, 0);
        if (time.tick === 5) this.entity.teleport(200, 0);
      }
      onTriggerEnter(other: Entity) { log.info('enter ' + this.entity.name + ' <- ' + other.name); }
      onTriggerExit(other: Entity) { log.info('exit ' + this.entity.name + ' <- ' + other.name); }
    }
  `;
  const zone = { Collider2D: { shape: 'circle', radius: 20, trigger: true, layer: 1, mask: 1 } };
  const body = { Collider2D: { shape: 'circle', radius: 4 } };
  const game = await start(
    { mover },
    {
      entities: [
        { id: 1, name: 'Camera', components: { Transform2D: {} } },
        { id: 4, name: 'Zone', components: { Transform2D: { position: [0, 0] }, Script: { script: 'mover' }, ...zone } },
        { id: 3, name: 'Body', components: { Transform2D: { position: [200, 0] }, Script: { script: 'mover', props: { moves: true } }, ...body } },
      ],
    },
  );
  const lines = runLogs(game, 8);
  assert.deepEqual(
    lines.filter((l) => l.startsWith('enter') || l.startsWith('exit')),
    ['enter Body <- Zone', 'enter Zone <- Body', 'exit Body <- Zone', 'exit Zone <- Body'],
    'the lower id (3, Body) is told first, both times',
  );
});

test('a spawned behavior starts after the spawning callback returns and updates from the next step', async () => {
  const spawner = `
    import { Behavior, log, time, world } from 'retro32';
    export default class Spawner extends Behavior {
      onUpdate() {
        if (time.tick !== 0) return;
        const child = world.spawn('child', { x: 10, y: 20 });
        log.info('spawned ' + (child ? child.name + ' at ' + child.transform2D!.x + ',' + child.transform2D!.y : 'nothing'));
      }
    }
  `;
  const childScript = `
    import { Behavior, log, time } from 'retro32';
    export default class Child extends Behavior {
      onStart() { log.info('child start'); }
      onUpdate() { log.info('child update ' + time.tick); }
    }
  `;
  const game = await start(
    { spawner, child: childScript },
    {
      entities: [scripted(1, 'Spawner', 'spawner')],
      prefabs: [{ id: 'child', name: 'Kid', components: { Transform2D: {}, Script: { script: 'child' } } }],
    },
  );
  assert.deepEqual(runLogs(game, 2), ['spawned Kid at 10,20', 'child start', 'child update 1']);
});

test('destroy runs onDestroy after the callback, and a destroyed entity refuses API use', async () => {
  const killer = `
    import { Behavior, log, time, world } from 'retro32';
    export default class Killer extends Behavior {
      onUpdate() {
        if (time.tick !== 1) return;
        const victim = world.find('Victim');
        if (!victim) return;
        victim.destroy();
        log.info('alive after destroy: ' + victim.alive + ', world.find: ' + world.find('Victim'));
      }
    }
  `;
  const game = await start({ killer, rec: RECORDER }, { entities: [scripted(1, 'Killer', 'killer'), scripted(2, 'Victim', 'rec', {}, { tag: 'V' })] });
  assert.deepEqual(runLogs(game, 3), ['start:V', 'update:V:0', 'alive after destroy: false, world.find: undefined', 'destroy:V']);
});

test('changing scene destroys the old behaviors and starts the new scene’s; variables persist', async () => {
  const changer = `
    import { Behavior, log, time, vars, world } from 'retro32';
    export default class Changer extends Behavior {
      onStart() { log.info('start ' + world.scene + ' vars.visits=' + vars.get('visits')); vars.set('visits', ((vars.get('visits') ?? 0) as number) + 1); }
      onUpdate() { if (time.tick === 1 && world.scene === 'one') world.loadScene('two'); }
      onDestroy() { log.info('destroy ' + world.scene); }
    }
  `;
  const entity = (id: number) => scripted(id, 'Changer', 'changer');
  const game = await start(
    { changer },
    {
      scenes: [
        { id: 'one', name: 'One', entities: [entity(1)] },
        { id: 'two', name: 'Two', entities: [entity(1)] },
      ],
    },
  );
  const lines = runLogs(game, 3);
  assert.deepEqual(lines, ['start one vars.visits=undefined', 'destroy two', 'start two vars.visits=1']);
  // onDestroy runs after the scene changed, which is why it sees the new scene id; scripts should not read the world there.
  assert.equal(JSON.parse(game.sim.status()).visits, 2);
});

test('the API can only be used while the engine calls the script', async () => {
  await assert.rejects(
    startMini(
      { early: `import { Behavior, world } from 'retro32'; world.find('x'); export default class E extends Behavior {}` },
      { entities: [scripted(1, 'E', 'early')] },
    ),
    /only be used while the engine runs your script/,
  );
});

test('mistakes in API use are reported with a message that says what to do', async () => {
  const cases: [string, RegExp, string][] = [
    [`input.down('nope')`, /unknown input action "nope"; this project has "jump", "confirm", "pause"/, 'api'],
    [`world.find(42 as unknown as string)`, /world\.find needs an entity name/, 'api'],
    [`this.entity.transform2D!.x = 'a' as unknown as number`, /transform2d\.position\.x must be set to a number/, 'api'],
    [`this.entity.transform2D!.x = NaN`, /cannot set transform2d\.position\.x: the value is out of range or not finite/, 'api'],
    [`this.entity.sprite!.frame = 1`, /Cannot set properties of undefined/, 'script'],
    [`(this.entity.transform2D as { worldX: number }).worldX = 1`, /Cannot set property worldX/, 'script'],
    [`vars.set('a', {} as unknown as number)`, /vars\.set\("a"\)/, 'api'],
    [`rng.int(0)`, /rng\.int needs a whole number from 1 to 4294967295/, 'api'],
    [`rng.stir(1 / 0)`, /rng\.stir needs a finite number/, 'api'],
    [`world.spawn('missing')`, /prefab|not found/, 'api'],
    [`world.loadScene('missing')`, /scene|not found/, 'api'],
  ];
  for (const [code, message, kind] of cases) {
    const text = `import { Behavior, input, rng, vars, world } from 'retro32';
      export default class T extends Behavior { onUpdate() { ${code}; } }`;
    const game = await start({ t: text }, { entities: [scripted(1, 'T', 't')] });
    const f = failureOf(game);
    assert.ok(f, `expected a failure for: ${code}`);
    assert.match(f.message, message, code);
    assert.equal(f.diagnostic.kind, kind, code);
    assert.equal(f.diagnostic.file, 'scripts/t.ts', code);
    assert.equal(f.diagnostic.callback, 'onUpdate', code);
    assert.equal(f.diagnostic.entity, 1, code);
  }
});

test('an error in a script is reported with the source file, line and column, and stops the game', async () => {
  const text = `import { Behavior, time } from 'retro32';
export default class Thrower extends Behavior {
  onUpdate() {
    if (time.tick === 2) {
      helper(time.tick);
    }
  }
}
function helper(n: number): never {
  throw new RangeError('boom ' + n);
}
`;
  const game = await start({ thrower: text }, { entities: [scripted(1, 'T', 'thrower')] });
  const f = failureOf(game, 5);
  assert.ok(f);
  assert.equal(f.diagnostic.kind, 'script');
  assert.match(f.message, /RangeError: boom 2/);
  assert.deepEqual([f.diagnostic.file, f.diagnostic.line, f.diagnostic.column], ['scripts/thrower.ts', 10, 9]);
  assert.match(f.diagnostic.stack ?? '', /at helper \(scripts\/thrower\.ts:10:9\)\nat Thrower\.onUpdate \(scripts\/thrower\.ts:5:7\)/);
  assert.equal(game.sim.core.tick, 3, 'the interrupted step was finished, so the world stays drawable');
  assert.throws(() => idle(game), ScriptFailure, 'a stopped game does not run again');
});

const COUNTER = `
import { vars } from 'retro32';
export const STEP = 2;
export const seen: string[] = [];
export function count(who: string): number {
  if (seen.length > 5) throw new RangeError('too many of ' + who);
  seen.push(who);
  const n = Number(vars.get('n') ?? 0) + STEP;
  vars.set('n', n);
  return n;
}
`;
const counting = (name: string): string => `
import { Behavior, log } from 'retro32';
import { count, seen } from './counter';
export default class C extends Behavior {
  onUpdate() { log.info('${name} ' + count('${name}') + ' ' + seen.length); }
}
`;

test('scripts that share code: each has its own copy, what they share is in the variables, and a script for others can be an asset', async () => {
  const game = await start({ a: counting('a'), b: counting('b'), counter: COUNTER }, { entities: [scripted(1, 'A', 'a'), scripted(2, 'B', 'b')] });
  assert.deepEqual(runLogs(game, 2), ['a 2 1', 'b 4 1', 'a 6 2', 'b 8 2']);
  // An error in the shared script names it, and the script that called it.
  const f = failureOf(game, 9);
  assert.match(f?.message ?? '', /RangeError: too many of a/);
  assert.deepEqual([f?.diagnostic.file, f?.diagnostic.line], ['scripts/counter.ts', 6]);
  assert.match(f?.diagnostic.stack ?? '', /at count \(scripts\/counter\.ts:6:\d+\)\nat C\.onUpdate \(scripts\/a\.ts:5:\d+\)/);
});

test('an entity whose script is only code for others is told so', async () => {
  await assert.rejects(
    start({ counter: COUNTER }, { entities: [scripted(1, 'A', 'counter')] }),
    /script "counter" has no class for entity 1: it was not loaded, or it is only code for other scripts/,
  );
});

test('a script gets a text of the game with its values, and is told when there is none of that name', async () => {
  const reader = `
import { Behavior, log, texts } from 'retro32';
export default class Reader extends Behavior<{ name: string }> {
  onStart() { log.info(texts.get(this.props.name, { n: 3 })); }
}
`;
  const texts = { found: 'You found {n} coins.' };
  const game = await start({ reader }, { texts, entities: [scripted(1, 'R', 'reader', {}, { name: 'found' })] });
  assert.deepEqual(runLogs(game, 0), ['You found 3 coins.']);
  await assert.rejects(start({ reader }, { texts, entities: [scripted(1, 'R', 'reader', {}, { name: 'fuond' })] }), /texts, "fuond"/);
});

test('callbacks must be plain functions', async () => {
  const text = `import { Behavior } from 'retro32';
    export default class A extends Behavior { onUpdate(): any { return Promise.resolve(); } }`;
  // The compiler refuses promises; the host still checks what a hand-compiled script returns.
  const game = await start({ a: text }, { entities: [scripted(1, 'A', 'a')] }, undefined, { unchecked: true });
  assert.match(failureOf(game)?.message ?? '', /onUpdate returned a promise/);
});

test('a script file must export a Behavior class, and a Behavior cannot be created by hand', async () => {
  await assert.rejects(
    startMini({ n: `export default 5 as unknown as new () => never;` }, { entities: [scripted(1, 'N', 'n')] }),
    /must export a class that extends Behavior/,
  );
  await assert.rejects(
    startMini({ c: `export default class C {}` }, { entities: [scripted(1, 'C', 'c')] }).then((g) => g.cleanup()),
    /extends Behavior/,
  );
  const hand = `import { Behavior } from 'retro32';
    export default class H extends Behavior { onUpdate() { new (this.constructor as new () => unknown)(); } }`;
  const game = await start({ h: hand }, { entities: [scripted(1, 'H', 'h')] });
  assert.match(failureOf(game)?.message ?? '', /created by the engine/);
});

test('limits: engine calls per step, and spawns per step', async () => {
  const chatty = `import { Behavior, world } from 'retro32';
    export default class Chatty extends Behavior { onUpdate() { for (let i = 0; i < 100; i++) world.find('nobody'); } }`;
  const g1 = await start({ chatty }, { entities: [scripted(1, 'C', 'chatty')] }, { callsPerStep: 50 });
  assert.match(failureOf(g1)?.message ?? '', /more than 50 engine calls in one step/);
  assert.equal(failureOf(g1)?.diagnostic.kind, 'limit');

  const spammer = `import { Behavior, world } from 'retro32';
    export default class Spammer extends Behavior { onUpdate() { for (let i = 0; i < 1500; i++) world.spawn('dot'); } }`;
  const g2 = await start(
    { spammer },
    { entities: [scripted(1, 'S', 'spammer')], prefabs: [{ id: 'dot', name: 'Dot', components: { Transform2D: {} } }] },
    { callsPerStep: 100_000 },
  );
  const logs = g2.sim.frame([IDLE], undefined).logs.map((l) => l.text);
  assert.ok(
    logs.some((l) => /world\.spawn\("dot"\) ignored/.test(l)),
    `spawn refusals are logged: ${logs.slice(0, 2).join(' | ')}`,
  );
  assert.equal(JSON.parse(g2.sim.status()).tick, 1, 'the game went on');
  // 1,000 spawns per step are allowed; the core refuses the rest without failing the game.
  assert.ok(g2.sim.core.scriptAlive(1001), 'the 1,000th spawn exists');
  assert.ok(!g2.sim.core.scriptAlive(1002), 'the 1,001st was refused');
});

test('the handles a script was given do not pile up for entities that are gone', async () => {
  const churn = `
    import { Behavior, world } from 'retro32';
    let held: { destroy(): void }[] = [];
    export default class Churn extends Behavior {
      onUpdate() {
        for (const e of held) e.destroy();
        held = [];
        for (let i = 0; i < 300; i++) {
          const e = world.spawn('dot');
          if (e) held.push(e);
        }
      }
    }`;
  const game = await start({ churn }, { entities: [scripted(1, 'C', 'churn')], prefabs: [{ id: 'dot', name: 'Dot', components: { Transform2D: {} } }] });
  idle(game, 60); // 18,000 handles were made
  const cached = game.sim.host.cachedEntities;
  assert.ok(cached > 0 && cached < 2048, `${cached} handles are cached after 18,000 spawns`);
  assert.equal(JSON.parse(game.sim.status()).tick, 60, 'and the game went on');
  assert.ok(game.sim.core.scriptAlive(18_001), 'the latest spawn is alive');
  assert.ok(!game.sim.core.scriptAlive(17_701), 'the one before the last step was destroyed');
});

test('limits: game variables are capped and checked', async () => {
  const hoarder = `import { Behavior, vars } from 'retro32';
    export default class Hoarder extends Behavior { onUpdate() { for (let i = 0; i < 100; i++) vars.set('k' + i, i); } }`;
  const game = await start({ hoarder }, { entities: [scripted(1, 'H', 'hoarder')] });
  const f = failureOf(game);
  assert.match(f?.message ?? '', /vars\.set\("k64"\)/);
  assert.equal(f?.diagnostic.kind, 'api');
});

test('limits: time between callbacks is checked, so many slow callbacks end the step', async () => {
  const slow = `import { Behavior } from 'retro32';
    export default class Slow extends Behavior {
      onUpdate() { const end = Date.now() + 8; while (Date.now() < end) {} }
    }`.replace('Date.now()', 'Date.now()');
  // Date is banned for scripts, so this one is compiled unchecked (hostile code reaches the runtime that way in the adversarial tests).
  const { compileOrThrow, startScriptedGame } = await import('./script-runner.ts');
  const compiled = await compileOrThrow([{ id: 'slow', file: 'scripts/slow.ts', text: slow }], { unchecked: true });
  const entities: MiniEntity[] = [1, 2, 3, 4, 5, 6].map((i) => scripted(i, `S${i}`, 'slow'));
  const game = await startScriptedGame({
    project: miniProject({ entities, scripts: ['slow'] }),
    scripts: compiled,
    limits: { stepBudgetMs: 20, slowCallbackMs: 5 },
  });
  games.push(game);
  const f = failureOf(game);
  assert.equal(f?.diagnostic.kind, 'limit');
  assert.match(f?.message ?? '', /more than 20 ms of script time/);
  assert.ok(
    game.sim.takeLogs().logs.some((l) => /slow\.onUpdate took/.test(l.text) || /took/.test(l.text)),
    'a slow callback is logged',
  );
});

test('hot reload replaces the scripts between steps and keeps the world and the variables', async () => {
  const v1 = `import { Behavior, vars } from 'retro32';
    export default class V extends Behavior {
      onStart() { vars.set('started', ((vars.get('started') ?? 0) as number) + 1); }
      onUpdate() { this.entity.transform2D!.x += 1; vars.set('version', 1); }
    }`;
  const v2 = v1.replace('x += 1', 'x += 10').replace("'version', 1", "'version', 2");
  const game = await start({ v: v1 }, { entities: [scripted(1, 'V', 'v')] });
  idle(game, 3);
  assert.equal(game.sim.core.scriptGet(1, 0), 3);
  const { compileOrThrow } = await import('./script-runner.ts');
  assert.equal(await game.reload(await compileOrThrow([{ id: 'v', file: 'scripts/v.ts', text: v2 }])), 1);
  idle(game, 2);
  const status = JSON.parse(game.sim.status());
  assert.equal(game.sim.core.scriptGet(1, 0), 3 + 20, 'the world kept its state and the new code runs');
  assert.equal(status.version, 2);
  assert.equal(status.started, 2, 'onStart runs again after a reload; variables persist');

  // A script that does not load changes nothing.
  const broken = await compileOrThrow([
    { id: 'v', file: 'scripts/v.ts', text: `import { Behavior } from 'retro32'; export default 5 as unknown as typeof Behavior;` },
  ]);
  await assert.rejects(game.reload(broken), /must export a class that extends Behavior/);
  idle(game, 1);
  assert.equal(game.sim.core.scriptGet(1, 0), 33, 'the previous scripts still run after a failed reload');
});

test('a game stopped by an error runs again after a reload that fixes it', async () => {
  const bad = `import { Behavior, time } from 'retro32';
    export default class B extends Behavior { onUpdate() { if (time.tick === 1) throw new Error('bad'); } }`;
  const good = bad.replace('time.tick === 1', 'time.tick >= 1').replace("throw new Error('bad')", 'this.entity.transform2D!.x = 5');
  const game = await start({ b: bad }, { entities: [scripted(1, 'B', 'b')] });
  assert.ok(failureOf(game, 3));
  const { compileOrThrow } = await import('./script-runner.ts');
  await game.reload(await compileOrThrow([{ id: 'b', file: 'scripts/b.ts', text: good }]));
  assert.equal(game.sim.failure, undefined);
  idle(game, 3);
  assert.equal(game.sim.core.scriptGet(1, 0), 5);
});

test('rng and math come from the core, so they repeat for the same seed', async () => {
  const dice = `import { Behavior, math, rng, vars } from 'retro32';
    export default class Dice extends Behavior {
      onUpdate() {
        vars.set('roll', rng.int(1000));
        vars.set('f', rng.float());
        vars.set('s', math.sin(1) + math.sqrt(2) + math.atan2(1, 2));
      }
    }`;
  const run = async (seed: number) => {
    const g = await start({ dice }, { entities: [scripted(1, 'D', 'dice')], seed });
    idle(g, 5);
    return JSON.parse(g.sim.status());
  };
  const a = await run(7);
  assert.deepEqual(await run(7), a);
  assert.notDeepEqual((await run(8)).roll, a.roll);
  assert.ok(Math.abs(a.s - (Math.sin(1) + Math.sqrt(2) + Math.atan2(1, 2))) < 1e-6);
});

test('rng.stir makes each game another one: the step in which something happens decides about the luck', async () => {
  const dice = `import { Behavior, input, rng, time, vars } from 'retro32';
    export default class Dice extends Behavior {
      onUpdate() {
        if (!input.pressed('confirm')) return;
        rng.stir(time.tick);
        vars.set('rolls', [1, 2, 3, 4, 5, 6, 7, 8].map(() => rng.int(6)));
      }
    }`;
  const run = async (wait: number) => {
    const g = await start({ dice }, { entities: [scripted(1, 'D', 'dice')] });
    idle(g, wait);
    // The second button is "confirm".
    g.sim.frame([{ ...IDLE, buttons: 1 << 1 }], undefined);
    return JSON.parse(g.sim.status()).rolls as number[];
  };
  const rolls = await Promise.all([10, 10, 11, 12, 13].map(run));
  assert.equal(rolls[0]?.length, 8);
  assert.deepEqual(rolls[1], rolls[0], 'the same step, the same dice');
  assert.equal(new Set(rolls.map(String)).size, 4, 'and a step later other ones');
});

/** Four tiles: 0 is solid, 1 is solid in its lower half, 2 and 3 are only pictures. */
const TILES = {
  id: 'tiles',
  kind: 'atlas',
  source: 'builtin:tiles',
  grid: { cell: [16, 16], columns: 4, frames: 4 },
  frameData: [
    { frame: 0, bounds: [0, 0, 16, 16] },
    { frame: 1, bounds: [0, 8, 16, 8] },
  ],
};
/** One chunk whose row 10 is a floor of tile 0, from column 0 to 15. */
const floor = (row: number): number[] => Array.from({ length: 256 }, (_, i) => (Math.floor(i / 16) === row ? 0 : -1));
const map = (id: number, name: string, at: [number, number], tilemap: Record<string, unknown> = {}): MiniEntity => ({
  id,
  name,
  components: { Transform2D: { position: at }, Tilemap2D: { atlas: 'tiles', chunks: [{ at: [0, 0], tiles: floor(10) }], ...tilemap } },
});

/** A puppet with one arm, whose clips move the arm; there are two of them, so there are two arms with the same name. */
const puppet = (id: number, name: string, at: [number, number, number], script?: { script: string }): MiniEntity[] => [
  {
    id,
    name,
    components: {
      Transform3D: { position: at },
      AnimationPlayer: {
        clip: 'rest',
        clips: {
          rest: { duration: 1, tracks: [{ target: 'Arm', property: 'rotation.x', keys: [[0, 0]] }] },
          wave: {
            duration: 2,
            tracks: [
              {
                target: 'Arm',
                property: 'rotation.x',
                keys: [
                  [0, 0],
                  [1, 1],
                  [2, 0],
                ],
              },
            ],
          },
          bow: { duration: 0.5, loop: false, tracks: [{ property: 'rotation.x', keys: [[0, -0.5]] }] },
        },
      },
      ...(script ? { Script: script } : {}),
    },
  },
  { id: id + 1, name: 'Arm', parent: id, components: { Transform3D: { position: [0.5, 1, 0] }, Bone: { tip: [0, -0.5, 0] } } },
];

test('a script plays the movements of a character: one that is on goes on, they flow into each other, and it finds the bones below', async () => {
  const p = `import { Behavior, log, time, world } from 'retro32';
    export default class T extends Behavior {
      onUpdate() {
        const body = this.entity.animation!;
        const say = () => log.info([time.tick, body.clip, body.playing, body.time.toFixed(3)].join(' '));
        if (time.tick === 0) {
          log.info([this.entity.find('Arm')!.id, world.find('Other')!.find('Arm')!.id, this.entity.find('Leg') === undefined, this.entity.find('Arm')!.find('Arm') === undefined].join(' '));
          log.info([this.entity.find('Arm')!.animation === undefined, body.speed, body.blend, body.play('dance')].join(' '));
          say();
        }
        if (time.tick >= 1 && time.tick <= 31) body.play('wave');
        if (time.tick === 31) { say(); body.speed = 2; }
        if (time.tick === 61) { say(); body.speed = 0; }
        if (time.tick === 71) { say(); body.speed = 1; body.time = 0.25; say(); body.blend = 0.5; body.play('bow'); }
        if (time.tick === 72 || time.tick === 102) say();
      }
    }`;
  const game = await start({ p }, { entities: [...puppet(1, 'Puppet', [0, 0, 0], { script: 'p' }), ...puppet(3, 'Other', [2, 0, 0])] });
  assert.deepEqual(runLogs(game, 103), [
    '2 4 true true',
    'true 1 0 false',
    '0 rest true 0.017',
    // Thirty steps after it began, and not sent back to its start by being asked for again.
    '31 wave true 0.500',
    // Thirty more at twice the speed.
    '61 wave true 1.500',
    '71 wave true 1.500',
    '71 wave true 0.250',
    '72 bow true 0.017',
    '102 bow false 0.500',
  ]);
  // The bow has flowed in over half a second: the body leans forward by half a radian, and the arm, back at rest, went along with its shoulder.
  const { entities } = JSON.parse(game.sim.inspect({ ids: [2] })) as {
    entities: { components: { Transform3D: { world: { position: number[]; rotation: number[] } } } }[];
  };
  const at = entities[0]?.components.Transform3D.world;
  const close = (got: number[] | undefined, want: number[]) => {
    for (const [k, w] of want.entries()) assert.ok(Math.abs((got?.[k] ?? 99) - w) < 1e-4, `${got} is not ${want}`);
  };
  close(at?.position, [0.5, Math.cos(0.5), -Math.sin(0.5)]);
  close(at?.rotation, [Math.sin(-0.25), 0, 0, Math.cos(0.25)]);
});

test('a clip for one bone plays over the others until it is over or a script stops it, and its events are heard', async () => {
  const p = `import { Behavior, log, time } from 'retro32';
    export default class T extends Behavior {
      onAnimationEvent(name: string) { log.info(time.tick + ' ' + name); }
      onUpdate() {
        const body = this.entity.animation!;
        if (time.tick === 0) log.info([body.stop('aim'), body.play('aim'), body.play('aim'), body.clip, body.playing].join(' '));
        if (time.tick === 30) log.info([body.stop('aim'), body.stop('aim'), body.stop('rest'), body.clip].join(' '));
      }
    }`;
  const [body, arm] = puppet(1, 'Puppet', [0, 0, 0], { script: 'p' });
  const player = (body as unknown as { components: { AnimationPlayer: { clips: Record<string, unknown> } } }).components.AnimationPlayer;
  player.clips.aim = {
    duration: 0.25,
    over: 'Arm',
    tracks: [
      { target: 'Arm', property: 'rotation.x', keys: [[0, 1]] },
      { property: 'position.y', keys: [[0, 5]] },
    ],
    events: [{ time: 0.1, name: 'aimed' }],
  };
  const game = await start({ p }, { entities: [body, arm] as never });
  assert.deepEqual(runLogs(game, 60), ['0 false true true rest true'.slice(2), '6 aimed', '21 aimed', '30 true false false rest'.slice(3)]);
});

test('mistakes with the movements of a character are reported with a message that says what to do', async () => {
  const cases: [string, RegExp][] = [
    [`body.speed = 17`, /animation\.speed/],
    [`body.speed = -1`, /animation\.speed/],
    [`body.blend = Number.NaN`, /animation\.blend/],
    [`body.time = -1`, /animation\.time/],
    [`body.play(3 as unknown as string)`, /play needs a clip name/],
    [`body.stop(3 as unknown as string)`, /stop needs a clip name/],
    [`this.entity.find(3 as unknown as string)`, /find needs a name/],
    [`(body as { playing: boolean }).playing = false`, /Cannot set property playing/],
  ];
  for (const [code, message] of cases) {
    const p = `import { Behavior } from 'retro32';
      export default class T extends Behavior { onUpdate() { const body = this.entity.animation!; ${code}; void body; } }`;
    const f = failureOf(await start({ p }, { entities: puppet(1, 'Puppet', [0, 0, 0], { script: 'p' }) }));
    assert.ok(f, `expected a failure for: ${code}`);
    assert.match(f.message, message, code);
  }
});

test('a script reads and changes the tiles of a map, and finds the cell at a point', async () => {
  const board = `
    import { Behavior, log, world } from 'retro32';
    export default class Board extends Behavior {
      onStart() {
        const tiles = world.find('Board')!.tilemap2D!;
        const say = (label: string, value: unknown) => log.info(label + ' ' + JSON.stringify(value));
        say('cell size', [tiles.cellWidth, tiles.cellHeight]);
        say('floor, air, far away', [tiles.get(3, 10), tiles.get(3, 9), tiles.get(-500, 900)]);
        say('cell at', [tiles.cellAt(100, 50), tiles.cellAt(115.9, 65.9), tiles.cellAt(116, 66), tiles.cellAt(99, 49)]);
        say('middle', tiles.centerOf(2, 1));
        tiles.set(2, 1, 3);
        tiles.set(-1, -1, 2);
        tiles.set(3, 10, -1);
        say('after', [tiles.get(2, 1), tiles.get(-1, -1), tiles.get(3, 10)]);
        tiles.tint = 0x8090c0ff;
        tiles.visible = false;
        tiles.solid = false;
        say('fields', [tiles.tint.toString(16), tiles.visible, tiles.solid]);
        say('no map here', this.entity.tilemap2D === undefined);
      }
    }
  `;
  const game = await start({ board }, { assets: [TILES], entities: [scripted(1, 'Script', 'board'), map(2, 'Board', [100, 50])] });
  assert.deepEqual(runLogs(game, 1), [
    'cell size [16,16]',
    'floor, air, far away [0,-1,-1]',
    'cell at [{"column":0,"row":0},{"column":0,"row":0},{"column":1,"row":1},{"column":-1,"row":-1}]',
    'middle {"x":140,"y":74}',
    'after [3,2,-1]',
    'fields ["8090c0ff",false,false]',
    'no map here true',
  ]);
});

test('a hole that a script digs lets a character fall, and a tile that it puts there holds the next one', async () => {
  const digger = `
    import { Behavior, log, time, world } from 'retro32';
    export default class Digger extends Behavior {
      onUpdate() {
        const tiles = world.find('Ground')!.tilemap2D!;
        const { worldX, worldY } = this.entity.transform2D!;
        const { column } = tiles.cellAt(worldX, worldY);
        const y = () => Math.round(worldY);
        if (time.tick === 40) { log.info('stands at ' + y() + ' on ' + tiles.get(column, 10)); tiles.set(column, 10, -1); }
        if (time.tick === 41) tiles.set(column, 14, 1);
        if (time.tick === 120) log.info('stands at ' + y() + ', on the ground: ' + this.entity.controller2D!.grounded);
      }
    }
  `;
  const player = scripted(1, 'Player', 'digger', {
    Transform2D: { position: [56, 100] },
    Collider2D: { shape: 'rect', size: [10, 16], offset: [0, -8] },
    CharacterController2D: {},
  });
  const game = await start({ digger }, { assets: [TILES], entities: [player, map(2, 'Ground', [0, 0])] });
  // Tile 1 is solid from the middle of its cell down: row 14 starts at 224, so the character stands at 232.
  assert.deepEqual(runLogs(game, 122), ['stands at 160 on 0', 'stands at 232, on the ground: true']);
});

test('a ray and a trigger name the map when they meet a solid tile', async () => {
  const probe = `
    import { Behavior, type Entity, log, physics } from 'retro32';
    export default class Probe extends Behavior {
      onStart() {
        const hit = physics.raycast2D({ x: 40, y: 20 }, { x: 0, y: 1 }, { maxDistance: 400 });
        log.info('ray: ' + (hit ? hit.entity.name + ' at ' + hit.point.y : 'nothing'));
      }
      onTriggerEnter(other: Entity) { log.info('touches ' + other.name); }
    }
  `;
  const ball = scripted(1, 'Ball', 'probe', { Transform2D: { position: [40, 156] }, Collider2D: { shape: 'circle', radius: 6, trigger: true } });
  const game = await start({ probe }, { assets: [TILES], entities: [ball, map(2, 'Ground', [0, 0])] });
  assert.deepEqual(runLogs(game, 2), ['ray: Ground at 160', 'touches Ground']);
});

test('a script changes how a parallax layer follows the camera and how fast it moves by itself', async () => {
  const sky = `
    import { Behavior, log } from 'retro32';
    export default class Sky extends Behavior {
      onStart() {
        const layer = this.entity.parallax2D!;
        log.info([layer.factorX, layer.factorY, layer.scrollX, layer.scrollY].join(' '));
        layer.factorX = 0.25;
        layer.scrollX = -40;
        log.info([layer.factorX, layer.factorY, layer.scrollX, layer.scrollY].join(' '));
        log.info('no layer: ' + (this.entity.sprite === undefined));
      }
    }
  `;
  const game = await start({ sky }, { entities: [scripted(1, 'Sky', 'sky', { Parallax2D: { factor: [0.5, 1], scroll: [-8, 0] } })] });
  assert.deepEqual(runLogs(game, 1), ['0.5 1 -8 0', '0.25 1 -40 0', 'no layer: true']);
});

test('mistakes with tiles and layers are reported with a message that says what to do', async () => {
  const cases: [string, RegExp][] = [
    [`map.get(1.5, 2)`, /a column and a row are whole numbers \(got 1\.5, 2\); cellAt gives the cell at a point/],
    [`map.set(1, 2, 4)`, /cannot set the tile in column 1, row 2: the sheet has no frame 4 \(-1 takes a tile out\)/],
    [`map.set(1, 2, 0.5)`, /the sheet has no frame 0\.5/],
    [`map.set(1, 2, undefined as unknown as number)`, /the sheet has no frame undefined/],
    [`map.set(16384, 0, 1)`, /cannot set the tile in column 16384, row 0: /],
    [`map.cellAt('a' as unknown as number, 1)`, /cellAt needs the x and y of a point/],
    [`world.find('Ground')!.destroy(); map.get(0, 0)`, /alive/],
    [`(map as { cellWidth: number }).cellWidth = 8`, /Cannot set property cellWidth/],
    [`this.entity.parallax2D!.factorX = 9`, /cannot set parallax2d\.factor\.x: /],
  ];
  for (const [code, message] of cases) {
    const text = `import { Behavior, world } from 'retro32';
      export default class T extends Behavior { onUpdate() { const map = world.find('Ground')!.tilemap2D!; ${code}; void map; } }`;
    const game = await start({ t: text }, { assets: [TILES], entities: [scripted(1, 'T', 't', { Parallax2D: {} }), map(2, 'Ground', [0, 0])] });
    const f = failureOf(game);
    assert.ok(f, `expected a failure for: ${code}`);
    assert.match(f.message, message, code);
  }
});

test('a script puts another palette on a sprite and on a map, and is told when there is none of that name', async () => {
  const tiles = { ...TILES, palettes: { night: { '#000000': '#000033' }, red: { '#000000': '#330000' } } };
  const painter = `
    import { Behavior, log, world } from 'retro32';
    export default class Painter extends Behavior {
      onStart() {
        const map = world.find('Ground')!.tilemap2D!;
        const sprite = this.entity.sprite!;
        log.info(JSON.stringify([map.palette, sprite.palette]));
        map.palette = 'night';
        sprite.palette = '';
        log.info(JSON.stringify([map.palette, sprite.palette]));
      }
    }`;
  const sprite = { SpriteRenderer: { atlas: TILES.id, palette: 'red' } };
  const entities = [scripted(1, 'P', 'painter', sprite), map(2, 'Ground', [0, 0])];
  const game = await start({ painter }, { assets: [tiles], entities });
  assert.deepEqual(runLogs(game, 1), ['["","red"]', '["night",""]']);
  const wrong = painter.replace("'night'", "'green'");
  await assert.rejects(start({ painter: wrong }, { assets: [tiles], entities }), /cannot put on the palette "green": the sheet has no palette of that name/);
});

/** A font of ten digits, twelve letters and a space from the built-in sheet, each 8 pixels wide. */
const DIGITS = {
  id: 'digits',
  kind: 'atlas',
  source: 'builtin:font',
  grid: { cell: [8, 8], columns: 16, frames: 41 },
  font: { chars: '0123456789/!-: ABCDEFGHIJKLMNOPQRSTUVWXYZ' },
};
const label = (id: number, name: string, text2D: Record<string, unknown>, at: [number, number] = [0, 0]): MiniEntity => ({
  id,
  name,
  components: { Transform2D: { position: at }, Text2D: { atlas: 'digits', ...text2D } },
});

test('a script writes a text, follows its letters and shows the rest of them at once', async () => {
  const teller = `
    import { Behavior, log, vars, world } from 'retro32';
    export default class Teller extends Behavior {
      onStart() {
        vars.set('coins', 7);
        const score = world.find('Score')!.text2D!;
        log.info(JSON.stringify([score.text, score.length, score.shown, score.done]));
        score.text = 'ALL {coins:3}';
        log.info(JSON.stringify([score.text, score.length, score.done]));
        score.tint = 0xffcc00ff;
        score.shadow = 0x000000ff;
        score.width = 80;
        score.layer = -3;
        log.info(JSON.stringify([score.tint.toString(16), score.shadow, score.width, score.layer, score.order, score.visible]));
        log.info('no text here: ' + (this.entity.text2D === undefined));
      }
      onUpdate() {
        const line = world.find('Line')!.text2D!;
        log.info(line.shown + ' of ' + line.length + (line.done ? ', done' : ''));
        if (line.shown === 2) line.finish();
      }
    }
  `;
  const entities = [scripted(1, 'Teller', 'teller'), label(2, 'Score', { text: 'COINS {coins}' }), label(3, 'Line', { text: 'HELLO YOU', speed: 60 })];
  const game = await start({ teller }, { assets: [DIGITS], entities });
  assert.deepEqual(runLogs(game, 4), [
    '["COINS {coins}",7,7,true]',
    '["ALL {coins:3}",7,true]',
    '["ffcc00ff",255,80,-3,0,true]',
    'no text here: true',
    '1 of 9',
    '2 of 9',
    '9 of 9, done',
    '9 of 9, done',
  ]);
});

test('a script reads the mouse or a finger, and what it is on', async () => {
  const button = `
    import { Behavior, input, log } from 'retro32';
    export default class Button extends Behavior {
      onUpdate() {
        const p = input.pointer;
        const on = p.over(this.entity);
        const words = [p.here && 'here', p.down && 'down', p.pressed && 'pressed', p.released && 'released', on && 'on the button', input.pressed('go') && 'go'];
        log.info([p.x, p.y, p.worldX, p.worldY].join(' ') + ': ' + words.filter(Boolean).join(', '));
      }
    }
  `;
  const camera: MiniEntity = { id: 1, name: 'Camera', components: { Transform2D: { position: [1000, 500] }, Camera2D: {} } };
  const text = scripted(2, 'Button', 'button', { Text2D: { atlas: 'digits', text: 'GO', space: 'screen' }, Transform2D: { position: [100, 40] } });
  const input = { pointer: true, actions: { move: {}, go: { pointer: true } } };
  const game = await start({ button }, { assets: [DIGITS], entities: [camera, text], input });
  const lines: string[] = [];
  const step = (pointer?: [number, number, number]) => {
    lines.push(...game.sim.frame([{ ...IDLE, ...(pointer ? { pointer } : {}) }], undefined).logs.map((l) => l.text));
  };
  step();
  step([99, 40, 1]);
  step([100, 40, 1]);
  step([115, 47, 2]);
  step([116, 47, 2]);
  step([115, 47, 0]);
  step();
  // The middle of the picture, (160, 112), shows the point (1000, 500); a pixel is counted at its middle.
  assert.deepEqual(lines, [
    '0 0 840.5 388.5: ',
    '99 40 939.5 428.5: here',
    '100 40 940.5 428.5: here, on the button',
    '115 47 955.5 435.5: here, down, pressed, on the button, go',
    '116 47 956.5 435.5: here, down',
    '116 47 956.5 435.5: released',
    '116 47 956.5 435.5: ',
  ]);
});

test('mistakes with texts and the pointer are reported with a message that says what to do', async () => {
  const cases: [string, RegExp][] = [
    [`text.text = null as unknown as string`, /text must be set to a string/],
    [`text.text = 'x'.repeat(2001)`, /a text has at most 2000 characters/],
    [`text.speed = -1`, /cannot set text2d\.speed: /],
    [`world.find('Line')!.destroy(); void text.text`, /alive/],
    [`world.find('Line')!.destroy(); text.finish()`, /alive/],
    [`input.pointer.over(undefined as never)`, /input\.pointer\.over needs an entity, for example this\.entity/],
    [`(input.pointer as { x: number }).x = 4`, /Cannot set property x/],
    [`(input as { pointer: unknown }).pointer = 4`, /Cannot assign to read only property 'pointer'/],
    [`(input as { device: string }).device = 'gamepad'`, /Cannot set property device/],
  ];
  const game = (code: string, input?: Record<string, unknown>) => {
    const text = `import { Behavior, input, world } from 'retro32';
      export default class T extends Behavior { onUpdate() { const text = world.find('Line')!.text2D!; ${code}; void text; void input; } }`;
    return start({ t: text }, { assets: [DIGITS], entities: [scripted(1, 'T', 't'), label(2, 'Line', { text: 'HI' })], ...(input ? { input } : {}) });
  };
  for (const [code, message] of cases) {
    const f = failureOf(await game(code, { pointer: true }));
    assert.ok(f, `expected a failure for: ${code}`);
    assert.match(f.message, message, code);
  }
  const f = failureOf(await game('if (input.pointer.pressed) void 0'));
  assert.match(f?.message ?? '', /this project does not use the mouse and fingers: set "pointer": true in settings\.input, or bind an action to the pointer/);
});

/** Two dialogues: one that asks for the way, and one with an event in it. */
const STORY = {
  characters: [{ id: 'mia', name: 'Mia' }],
  dialogues: [
    {
      id: 'way',
      passages: [
        {
          id: 'start',
          steps: [
            { type: 'say', who: 'mia', text: 'Hello, {name}!' },
            { type: 'choose', choices: [{ text: 'Left' }, { text: 'Fly', when: { var: 'wings', equals: true } }, { text: 'Right', go: 'right' }] },
            { type: 'end' },
          ],
        },
        { id: 'right', steps: [{ type: 'say', text: 'A bridge.' }] },
      ],
    },
    { id: 'gate', passages: [{ id: 'start', steps: [{ type: 'event', name: 'open' }] }] },
  ],
};
const talker = (id: number, player: Record<string, unknown> = {}): MiniEntity => ({
  id,
  name: 'Talk',
  components: { Transform2D: {}, DialoguePlayer: { dialogue: 'way', autoplay: false, ...player } },
});

test('a script starts a talk, reads it, answers for the player and hears where it ends', async () => {
  const guide = `
    import { Behavior, type Entity, log, time, vars, world } from 'retro32';
    export default class Guide extends Behavior {
      onStart() {
        vars.set('name', 'Zoe');
        const talk = world.find('Talk')!.dialogue!;
        log.info(JSON.stringify([talk.playing, talk.moment, talk.freeze, this.entity.dialogue === undefined]));
        talk.play();
        talk.freeze = false;
        log.info(JSON.stringify([talk.playing, talk.moment, talk.freeze]));
      }
      onUpdate() {
        const talk = world.find('Talk')!.dialogue!;
        log.info(JSON.stringify([talk.moment, talk.dialogue, talk.passage, talk.who, talk.line, talk.choices, talk.selected]));
        if (time.tick === 0) talk.next();
        if (talk.choices.length > 0) talk.choose(talk.choices.indexOf('Right'));
        if (time.tick === 3) talk.stop();
        if (time.tick === 4) talk.play('gate');
      }
      onDialogueEvent(name: string, player: Entity) { log.info('event ' + name + ' of ' + player.name); }
      onDialogueEnd(dialogue: string, player: Entity) { log.info('end of ' + dialogue + ' of ' + player.name); }
    }
  `;
  // Every script hears the events of a story, not only those of the entity that plays it.
  const door = `
    import { Behavior, log } from 'retro32';
    export default class Door extends Behavior { onDialogueEvent(name: string) { log.info('the door hears ' + name); } }
  `;
  const game = await start({ guide, door }, { story: STORY, entities: [scripted(1, 'Guide', 'guide'), scripted(2, 'Door', 'door'), talker(3)] });
  assert.deepEqual(runLogs(game, 7), [
    '[false,"idle",true,true]',
    '[true,"starting",false]',
    '["line","way","start","mia","Hello, Zoe!",[],-1]',
    '["choice","way","start","mia","Hello, Zoe!",["Left","Right"],0]',
    '["line","way","right","","A bridge.",[],-1]',
    '["line","way","right","","A bridge.",[],-1]',
    '["idle","","","","",[],-1]',
    'event open of Talk',
    'the door hears open',
    'end of gate of Talk',
    '["idle","","","","",[],-1]',
    '["idle","","","","",[],-1]',
  ]);
});

test('mistakes with dialogues are reported with a message that says what to do', async () => {
  const cases: [string, RegExp][] = [
    [`talk.play('nowhere')`, /there is no dialogue "nowhere"/],
    [`talk.play('way', 'left')`, /there is no passage "left" in a dialogue "way"/],
    [`talk.play(4 as unknown as string)`, /play needs the id of a dialogue/],
    [`talk.choose(-1)`, /choose needs the number of a choice, from 0/],
    [`talk.choose('Left' as unknown as number)`, /choose needs the number of a choice, from 0/],
    [`world.find('Talk')!.destroy(); talk.next()`, /alive/],
    [`(talk as { playing: boolean }).playing = true`, /Cannot set property playing/],
    [`(talk.choices as string[]).push('x')`, /not extensible/],
  ];
  const run = async (code: string, player: Record<string, unknown> = {}) => {
    const text = `import { Behavior, world } from 'retro32';
      export default class T extends Behavior { onUpdate() { const talk = world.find('Talk')!.dialogue!; ${code}; void talk; } }`;
    return failureOf(await start({ t: text }, { story: STORY, entities: [scripted(1, 'T', 't'), talker(2, player)] }));
  };
  for (const [code, message] of cases) {
    const f = await run(code);
    assert.ok(f, `expected a failure for: ${code}`);
    assert.match(f.message, message, code);
  }
  const f = await run('talk.play()', { dialogue: undefined });
  assert.match(f?.message ?? '', /the player has no dialogue of its own: name one/);
});

test('an entity has everything that the description of the API promises', async () => {
  const described = readFileSync(new URL('../../protocol/scripting/retro32.d.ts', import.meta.url), 'utf8');
  const entity = /export interface Entity \{([\s\S]*?)\n {2}\}/.exec(described)?.[1] ?? '';
  const names = [...entity.matchAll(/^ {4}(?:readonly )?(\w+)[(:]/gm)].map((m) => m[1]);
  assert.ok(names.includes('trail') && names.includes('equals'), `read ${names.length} names`);
  const asks = `
    import { Behavior, log } from 'retro32';
    export default class Asks extends Behavior {
      onStart() { log.info('missing: ' + ${JSON.stringify(names)}.filter((n) => !(n in this.entity)).join(' ')); }
    }
  `;
  assert.deepEqual(runLogs(await start({ asks }, { entities: [scripted(1, 'A', 'asks')] }), 1), ['missing: ']);
});

test('a script switches the trail of a blade on and off, and what shines by itself up and down', async () => {
  const swing = `
    import { Behavior, log } from 'retro32';
    export default class Swing extends Behavior {
      onUpdate() {
        const [trail, mesh] = [this.entity.trail, this.entity.mesh];
        if (!trail || !mesh) throw new Error('nothing there');
        log.info(trail.playing + ' ' + mesh.glowStrength);
        trail.playing = !trail.playing;
        mesh.glowStrength += 0.5;
      }
    }
  `;
  const blade = { Transform3D: {}, MeshRenderer: { mesh: 'cube', glowStrength: 1 }, Trail: { playing: false } };
  const game = await start(
    { swing },
    {
      in3d: {},
      assets: [{ id: 'cube', kind: 'mesh', source: 'builtin:cube' }],
      entities: [{ id: 1, name: 'Blade', components: { ...blade, Script: { script: 'swing' } } }],
    },
  );
  assert.deepEqual(runLogs(game, 3), ['false 1', 'true 1.5', 'false 2']);
});

test('a script changes the sky, the fog and the light, and what it sets is what is drawn', async () => {
  const weather = `
    import { Behavior, log, time, world } from 'retro32';
    export default class Weather extends Behavior {
      onUpdate() {
        const sky = world.environment;
        const sun = this.entity.light!;
        if (time.tick === 0) log.info(JSON.stringify([sky.clearColor.toString(16), sky.fogNear, sky.fogFar, sun.color.toString(16), sun.directionY]));
        sky.clearColor = 0x102030ff;
        sky.fogColor = 0x405060ff;
        // For a moment the fog ends before it begins. Nothing breaks, and the next line puts it right.
        sky.fogNear = 60;
        if (time.tick > 0) sky.fogFar = 80.5;
        sun.color = 0xff8000ff;
        sun.ambient = 0x201000ff;
        sun.directionX = 1;
      }
    }
  `;
  const light = { Light: { direction: [0, -1, 0], color: '#ffffff', ambient: '#808080' } };
  const game = await start({ weather }, { in3d: { clearColor: '#336699', fogNear: 5, fogFar: 9 }, entities: [scripted(1, 'Sun', 'weather', light)] });
  const drawn = () => {
    const seen = validatePacket(new Uint8Array(game.sim.frame([IDLE], 1).packet ?? new ArrayBuffer(0)));
    assert.ok(seen.ok);
    const pass = seen.packet.passes[0];
    assert.ok(pass);
    return { ...readScene3DHeader(seen.packet, pass), clear: pass.clearRgba };
  };
  const colour = (...rgb: [number, number, number]): number => rgba(...rgb, 255);
  const first = drawn();
  assert.deepEqual([first.fogNear, first.fogFar], [60, 60]);
  const then = drawn();
  assert.deepEqual([then.fogNear, then.fogFar], [60, 80.5]);
  assert.deepEqual(
    [then.clear, then.fogColor, then.lightColor, then.ambient],
    [colour(16, 32, 48), colour(64, 80, 96), colour(255, 128, 0), colour(32, 16, 0)],
  );
  assert.deepEqual(Array.from(then.lightDir), [1, -1, 0]);

  const mistakes: [string, RegExp][] = [
    ['world.environment.fogFar = -1', /cannot set environment.fogFar: .*\(got -1\)/],
    ["world.environment.fogColor = '#fff' as unknown as number", /environment.fogColor must be set to a number/],
    ['(world.environment as { fog?: number }).fog = 1', /not extensible/],
  ];
  for (const [code, message] of mistakes) {
    const text = `import { Behavior, world } from 'retro32'; export default class T extends Behavior { onUpdate() { ${code}; } }`;
    assert.match(failureOf(await start({ t: text }, { in3d: {}, entities: [scripted(1, 'T', 't')] }))?.message ?? 'no failure', message);
  }
});

test('slow motion lasts as long as it was asked for on the clock of the player, ends with the scene, and is no part of the state', async () => {
  const slow = (step: string) => `
    import { Behavior, time, world } from 'retro32';
    export default class Slow extends Behavior { onUpdate() { if (time.tick === 2) { ${step} } } }
  `;
  const paces = async (step: string, frames = 12): Promise<{ paces: number[]; hash: unknown }> => {
    const game = await start({ slow: slow(step) }, { entities: [scripted(1, 'A', 'slow')] });
    const paces = Array.from({ length: frames }, () => game.sim.frame([IDLE], undefined).pace);
    return { paces, hash: game.sim.hash() };
  };
  // Half a second at a tenth of the speed is 3 of 60 steps.
  const asked = await paces('world.pace(0.1, 0.5);');
  assert.deepEqual(asked.paces, [1, 1, 0.1, 0.1, 0.1, 1, 1, 1, 1, 1, 1, 1]);
  assert.equal(asked.hash, (await paces('')).hash);
  assert.deepEqual((await paces('world.pace(0.02, 0.01);', 5)).paces, [1, 1, 0.02, 1, 1], 'one step at least');
  assert.deepEqual((await paces('world.pace(0.1, 9); world.pace(1);', 5)).paces, [1, 1, 1, 1, 1]);
  assert.deepEqual((await paces('world.pace(0.1, 9); world.reloadScene();', 5)).paces, [1, 1, 1, 1, 1]);
  const game = await start({ slow: slow('world.pace(0);') }, { entities: [scripted(1, 'A', 'slow')] });
  assert.match(failureOf(game, 4)?.message ?? '', /world\.pace needs a rate from 0\.02 to 4, not 0/);
});
