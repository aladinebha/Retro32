/** Saved games as scripts and hosts see them: saving at a named point, going on, beginning again, and what is kept beside that. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ScriptFailure } from '@retro32/scripting';
import type { ScriptedGame } from './script-runner.ts';
import { IDLE, idle, type MiniOptions, scripted, startMini } from './script-test-kit.ts';

const games: ScriptedGame[] = [];
async function start(...args: Parameters<typeof startMini>): Promise<ScriptedGame> {
  const g = await startMini(...args);
  games.push(g);
  return g;
}
test.afterEach(() => {
  for (const g of games.splice(0)) g.cleanup();
});

/** Runs steps and returns what the game wrote to its log and the last text that it wanted to be kept. */
function run(game: ScriptedGame, steps: number): { log: string[]; record: string | undefined } {
  const log = game.sim.takeLogs().logs.map((l) => l.text);
  let record: string | undefined;
  for (let i = 0; i < steps; i++) {
    const f = game.sim.frame([IDLE], undefined);
    log.push(...f.logs.map((l) => l.text));
    record = f.record ?? record;
  }
  return { log, record };
}

const at = (x: number, y: number) => ({ Transform2D: { position: [x, y] } });
/** A yard with a lantern and a door to a cave. The hero is where the scene has them, unless they come in somewhere else. */
const yardAndCave = (script: string): MiniOptions => ({
  variables: [
    { id: 'coins', type: 'int', start: 0 },
    { id: 'best', type: 'int', start: 0, keep: 'always' },
    { id: 'shake', type: 'number', keep: 'never' },
  ],
  scenes: [
    {
      id: 'yard',
      name: 'Yard',
      entities: [
        scripted(1, 'Hero', script, { ...at(10, 20), Tags: ['player'] }),
        { id: 2, name: 'Lantern', components: at(100, 40) },
        { id: 3, name: 'Door', components: at(200, 60) },
      ],
    },
    {
      id: 'cave',
      name: 'Cave',
      entities: [scripted(1, 'Hero', script, { ...at(5, 5), Tags: ['player'] }), { id: 2, name: 'Way out', components: at(300, 80) }],
    },
  ],
});

/** Says where it begins, and does in each step what the test tells it with a variable. */
const HERO = `
import { Behavior, log, saves, time, vars, world } from 'retro32';
export default class Hero extends Behavior {
  onStart() {
    const [x, y] = [this.entity.transform2D?.x, this.entity.transform2D?.y];
    log.info([world.scene, world.entered || '-', x, y, 'coins', vars.get('coins'), 'best', vars.get('best'), 'shake', vars.get('shake') ?? 'none', saves.exists].join(' '));
  }
  onUpdate() {
    if (time.tick === 2) { vars.set('coins', 5); vars.set('best', 9); vars.set('shake', 1.5); saves.save('Lantern'); log.info('saved ' + saves.exists); }
    if (time.tick === 4) log.info('then ' + saves.exists);
  }
}`;

test('a game saves at a named point, and the next game goes on there with its variables', async () => {
  const first = await start({ hero: HERO }, yardAndCave('hero'));
  const played = run(first, 6);
  assert.deepEqual(played.log, ['yard - 10 20 coins 0 best 0 shake none false', 'saved true', 'then true']);
  const kept = JSON.parse(played.record ?? '{}') as Record<string, unknown>;
  assert.equal(kept['game'], 'mini');
  assert.deepEqual(kept['kept'], { best: 9 });
  const { steps, ...saved } = kept['saved'] as Record<string, unknown>;
  assert.deepEqual(saved, { scene: 'yard', point: 'Lantern', variables: { coins: 5 } }, 'what is never kept is not in it');
  assert.equal(steps, 3);

  const second = await start({ hero: HERO }, yardAndCave('hero'), undefined, undefined, { record: played.record, begin: 'saved' });
  assert.deepEqual(second.sim.record, { saved: { scene: 'yard', point: 'Lantern', steps: 3 }, problem: null, notes: [] });
  assert.deepEqual(run(second, 1).log, ['yard Lantern 100 40 coins 5 best 9 shake none true']);
});

test('a new game keeps best scores, sees nothing of the older saved game, and does not lose it before it saves itself', async () => {
  const first = await start({ hero: HERO }, yardAndCave('hero'));
  const { record } = run(first, 6);
  const quiet = `
import { Behavior, log, saves, time, vars, world } from 'retro32';
export default class Hero extends Behavior {
  onStart() { log.info([world.scene, vars.get('coins'), vars.get('best'), saves.exists, saves.load()].join(' ')); }
  onUpdate() { if (time.tick === 1) vars.set('best', 12); }
}`;
  const second = await start({ hero: quiet }, yardAndCave('hero'), undefined, undefined, { record, begin: 'new' });
  const played = run(second, 4);
  assert.deepEqual(played.log, ['yard 0 9 false false']);
  const kept = JSON.parse(played.record ?? '{}') as { kept: unknown; saved: { point: string } };
  assert.deepEqual(kept.kept, { best: 12 });
  assert.equal(kept.saved.point, 'Lantern');
});

test('a script begins a new game: the first scene and the variables of the start, but the best score and the saved game stay', async () => {
  const hero = `
import { Behavior, log, saves, vars, world } from 'retro32';
export default class Hero extends Behavior {
  onStart() { log.info([world.scene, world.entered || '-', vars.get('coins'), vars.get('best'), vars.get('shake') ?? 'none', saves.exists].join(' ')); }
  onUpdate() {
    if (world.scene === 'cave') { vars.set('coins', 8); world.newGame(); return; }
    if (vars.get('best') !== 0) return;
    vars.set('coins', 5); vars.set('best', 9); vars.set('shake', 1.5); saves.save('Lantern');
    world.loadScene('cave', 'Way out');
  }
}`;
  const played = run(await start({ hero }, yardAndCave('hero')), 6);
  assert.deepEqual(played.log, ['yard - 0 0 none false', 'cave Way out 5 9 1.5 true', 'yard - 0 9 none true']);
  const kept = JSON.parse(played.record ?? '{}') as { kept: unknown; saved: { point: string; variables: unknown } };
  assert.deepEqual([kept.kept, kept.saved.point, kept.saved.variables], [{ best: 9 }, 'Lantern', { coins: 5 }]);
});

test('asking for the game that follows begins a new one, and the page hears of it; where one follows, nothing of the new one runs', async () => {
  const hero = `
import { Behavior, log, saves, time, vars, world } from 'retro32';
export default class Hero extends Behavior {
  onStart() { log.info(world.scene + ' ' + vars.get('coins')); }
  onUpdate() {
    if (vars.get('best') !== 0) { saves.save(); return; }
    vars.set('coins', 5);
    if (time.tick < 3) return;
    vars.set('best', 9); saves.forget(); world.nextGame();
  }
}`;
  const frames = async (goesOver: boolean) => {
    const { sim } = await start({ hero }, yardAndCave('hero'), undefined, undefined, { goesOver });
    return [sim.frame([IDLE, IDLE], undefined), sim.frame(Array(4).fill(IDLE), undefined), sim.frame([IDLE], undefined)] as const;
  };
  const [before, over, after] = await frames(false);
  assert.deepEqual([before.finished, over.finished, after.finished], [false, true, false]);
  assert.deepEqual(
    [before, over].flatMap((f) => f.logs.map((l) => l.text)),
    ['yard 0', 'yard 0'],
  );
  assert.ok((JSON.parse(over.record ?? '{}') as { saved?: unknown }).saved, 'the new game has saved');

  const [, last] = await frames(true);
  assert.equal(last.finished, true);
  assert.equal(last.tick, over.tick - 2, 'the two steps after it were not run');
  const kept = JSON.parse(last.record ?? '{}') as { kept: unknown; saved?: unknown };
  assert.deepEqual([kept.kept, kept.saved ?? null], [{ best: 9 }, null]);
});

test('a game can wait until it is told how to begin: its scripts are loaded, and nothing of it has run', async () => {
  const { record } = run(await start({ hero: HERO }, yardAndCave('hero')), 6);
  const game = await start({ hero: HERO }, yardAndCave('hero'), undefined, undefined, { record, begin: 'wait' });
  assert.equal(game.sim.scriptCount, 1);
  assert.equal(game.sim.record?.saved?.point, 'Lantern');
  assert.deepEqual(game.sim.takeLogs().logs, []);
  assert.throws(() => idle(game), /a frame was asked for before the game has begun/);
  assert.equal(game.sim.begin(true), true);
  assert.deepEqual(run(game, 1).log, ['yard Lantern 100 40 coins 5 best 9 shake none true']);
  assert.throws(() => game.sim.begin(false), /the game has begun already/);

  const fresh = await start({ hero: HERO }, yardAndCave('hero'), undefined, undefined, { begin: 'wait' });
  assert.equal(fresh.sim.record, undefined);
  assert.equal(fresh.sim.begin(true), false, 'without anything kept there is nothing to go on with');
  assert.equal(run(fresh, 1).log.length, 1);
});

test('a game goes back to its last saved point, and can forget it', async () => {
  const script = `
import { Behavior, log, saves, time, vars, world } from 'retro32';
export default class Hero extends Behavior {
  onStart() {
    log.info([time.tick, world.scene, world.entered || '-', this.entity.transform2D?.x, vars.get('coins'), saves.exists].join(' '));
    if (vars.get('coins') === 1) saves.save('Way out');
  }
  onUpdate() {
    if (time.tick === 1) { vars.set('coins', 1); world.loadScene('cave', 'Way out'); }
    if (time.tick === 5) { vars.set('coins', 7); if (this.entity.transform2D) this.entity.transform2D.x = 0; log.info('back ' + saves.load()); }
    if (time.tick === 8) { saves.forget(); log.info('gone ' + saves.exists + ' ' + saves.load()); }
    if (time.tick === 9) log.info('later ' + saves.exists);
  }
}`;
  const game = await start({ hero: script }, yardAndCave('hero'));
  const played = run(game, 12);
  assert.deepEqual(played.log, [
    '0 yard - 10 0 false',
    '2 cave Way out 300 1 false',
    'back true',
    '6 cave Way out 300 1 true',
    'gone false false',
    'later false',
  ]);
  assert.equal((JSON.parse(played.record ?? '{}') as { saved?: unknown }).saved, undefined);
});

test('mistakes with saved games are told with what was asked for', async () => {
  const mistake = async (code: string): Promise<string> => {
    const script = `
import { Behavior, saves, world } from 'retro32';
export default class Hero extends Behavior { onUpdate() { ${code} } }`;
    const game = await start({ hero: script }, yardAndCave('hero'), undefined, { unchecked: true });
    try {
      idle(game);
    } catch (e) {
      if (e instanceof ScriptFailure) return e.diagnostic.message;
      throw e;
    }
    return 'no error';
  };
  assert.match(await mistake(`saves.save('Lanter');`), /saves\.save, "Lanter": the scene itself has nothing of this name/);
  assert.match(await mistake(`saves.save(7);`), /saves\.save takes the name of a thing in the scene, such as a door/);
  assert.match(await mistake(`world.loadScene('cave', 'Lantern');`), /world\.loadScene\("cave"\), "Lantern": the scene itself has nothing of this name/);
  assert.match(await mistake(`world.loadScene('attic', 'Door');`), /world\.loadScene\("attic"\), "Door": no such scene/);
  assert.match(await mistake(`world.loadScene('cave', null);`), /world\.loadScene\("cave"\) takes the name of a thing in the scene/);
  assert.equal(await mistake(`saves.save(); world.loadScene('cave', 'Way out');`), 'no error');
});

test('a save that is damaged, or belongs to another game, is told and does no harm', async () => {
  const { record } = run(await start({ hero: HERO }, yardAndCave('hero')), 6);
  const begin = (text: string) => start({ hero: HERO }, yardAndCave('hero'), undefined, undefined, { record: text, begin: 'saved' });
  const damaged = await begin((record ?? '').replace('"coins":5', '"coins":6'));
  assert.equal(damaged.sim.record?.problem?.id, 'damaged');
  assert.equal(damaged.sim.record?.saved, null);
  assert.deepEqual(run(damaged, 1).log, ['yard - 10 20 coins 0 best 0 shake none false']);
  for (const text of ['', '{', 'null', '[]', '\u0000', 'x'.repeat(300_000)]) {
    const g = await begin(text);
    assert.equal(g.sim.record?.problem?.id, 'damaged', JSON.stringify(text.slice(0, 10)));
    idle(g);
  }
  // Written by hand it needs no checksum. Names of any length and number come back short.
  const foreign = await begin(JSON.stringify({ format: 1, game: 'g'.repeat(5000) }));
  assert.equal(foreign.sim.record?.problem?.id, 'foreign');
  assert.ok((foreign.sim.record?.problem?.message.length ?? 0) <= 500);
  const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`old_${i}_${'n'.repeat(40)}`, 1]));
  const old = await begin(JSON.stringify({ format: 1, game: 'mini', saved: { scene: 'yard', variables: many, steps: 1 } }));
  assert.equal(old.sim.record?.saved?.scene, 'yard');
  assert.ok((old.sim.record?.notes.length ?? 99) <= 20);
});

test('a game that wants to keep too much is told so and goes on, and a step that fails saves nothing', async () => {
  const big = `
import { Behavior, saves, time, vars } from 'retro32';
export default class Hero extends Behavior {
  onStart() { for (let i = 0; i < 400; i++) vars.set('text' + i, String.fromCharCode(1).repeat(128)); }
  onUpdate() { if (time.tick === 1) saves.save(); }
}`;
  const game = await start({ hero: big }, { variables: [{ begins: 'text', type: 'text' }], entities: [scripted(1, 'Hero', 'hero')] });
  const played = run(game, 5);
  assert.equal(played.record, undefined);
  assert.equal(played.log.length, 1);
  assert.match(played.log[0] ?? '', /^the game was not saved: the saved game would have \d+ bytes, and at most 262144 are kept$/);

  const broken = `
import { Behavior, saves } from 'retro32';
export default class Hero extends Behavior { onUpdate() { saves.save(); throw new Error('oh'); } }`;
  const second = await start({ hero: broken }, yardAndCave('hero'));
  assert.throws(() => idle(second), /oh/);
  assert.throws(() => idle(second), /oh/);
});
