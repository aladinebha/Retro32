/**
 * Inspecting a running game: the entities of the world with their components,
 * the game variables and status, and the trigger events of recent steps. The
 * question goes to the real core through the real script host; reading never
 * changes the game, and a request that breaks a rule is refused without
 * touching the game.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buttonActions, expandInputs, parseProject, type ReplayFile } from '@retro32/runtime';
import { COMPONENT_NAMES, INSPECT_REPLY_CHARS, type InspectQuery, ScriptApiError } from '@retro32/scripting';
import { compileProject, type ScriptedGame, startScriptedGame } from './script-runner.ts';
import { IDLE, idle, scripted, startMini } from './script-test-kit.ts';

const root = new URL('../../', import.meta.url).pathname;

interface Entity {
  id: number;
  name: string;
  parent?: number;
  tags?: string[];
  components: Record<string, Record<string, unknown>>;
}

interface Reply {
  tick: number;
  scene: string;
  entities: Entity[];
  total: number;
  next?: number;
  hash: string;
  worldHash: string;
  memoryBytes: number;
  status?: Record<string, unknown>;
  vars?: Record<string, unknown>;
  events?: { tick: number; kind: string; a: number; b?: number | string }[];
  eventsMore?: boolean;
  eventsLost?: boolean;
  omitted?: string[];
}

const games: ScriptedGame[] = [];
test.afterEach(() => {
  for (const g of games.splice(0)) g.cleanup();
});

function inspect(game: ScriptedGame, q: InspectQuery = {}): Reply {
  const text = game.sim.inspect(q);
  assert.ok(text.length <= INSPECT_REPLY_CHARS, `reply has ${text.length} characters`);
  return JSON.parse(text) as Reply;
}

async function coinRun(): Promise<{ game: ScriptedGame; replay: ReplayFile }> {
  const text = readFileSync(`${root}examples/coin-run/project.json`, 'utf8');
  const game = await startScriptedGame({ project: text, scripts: await compileProject(`${root}examples/coin-run/project.json`) });
  games.push(game);
  return { game, replay: JSON.parse(readFileSync(`${root}tests/replays/coin-run-clear.json`, 'utf8')) as ReplayFile };
}

test('an inspection lists the entities of a game with the hashes and the memory in use', async () => {
  const { game } = await coinRun();
  idle(game, 30);
  const r = inspect(game);
  assert.equal(r.tick, 30);
  assert.equal(r.hash, game.sim.hash());
  assert.equal(r.worldHash, game.sim.worldHash());
  assert.ok(r.memoryBytes > 0 && r.memoryBytes % 65_536 === 0, `memory ${r.memoryBytes}`);
  assert.equal(r.scene, 'level-1');
  assert.ok(r.total > 20, `total ${r.total}`);
  assert.equal(r.entities.length, r.total, 'the whole world fits one default page');
  assert.equal(r.next, undefined);
  const player = r.entities.find((e) => e.name === 'Player');
  assert.ok(player, 'the player is listed');
  assert.deepEqual(Object.keys(player.components).sort(), ['CharacterController2D', 'Collider2D', 'Script', 'SpriteAnimator', 'SpriteRenderer', 'Transform2D']);
  assert.equal(player.components.Script?.script, 'player-script');
  assert.deepEqual(player.components.Transform2D?.position, [48, 192], 'the player stands at the start');
  for (const e of r.entities) for (const name of Object.keys(e.components)) assert.ok((COMPONENT_NAMES as readonly string[]).includes(name), name);
});

test('filters narrow the entities, and a page continues where the last one stopped', async () => {
  const { game } = await coinRun();
  idle(game, 5);
  const all = inspect(game, { limit: 500 });
  const coins = inspect(game, { tag: 'coin' });
  assert.ok(coins.total > 0 && coins.total < all.total);
  assert.ok(
    coins.entities.every((e) => e.tags?.includes('coin')),
    'only coins',
  );
  const named = inspect(game, { name: 'Player' });
  assert.deepEqual(
    named.entities.map((e) => e.name),
    ['Player'],
  );
  const colliders = inspect(game, { has: 'Collider2D', fields: ['Collider2D'] });
  assert.ok(colliders.entities.length > 0);
  for (const e of colliders.entities) assert.deepEqual(Object.keys(e.components), ['Collider2D']);
  const byId = inspect(game, { ids: [named.entities[0]?.id ?? 0, 999_999], fields: [] });
  assert.equal(byId.entities.length, 1);
  assert.deepEqual(byId.entities[0]?.components, {});
  // Pages of 7 add up to the whole world, once each, in id order.
  const seen: number[] = [];
  let after: number | undefined;
  for (let guard = 0; guard < 100; guard++) {
    const page = inspect(game, after === undefined ? { limit: 7 } : { limit: 7, after });
    assert.ok(page.entities.length <= 7);
    seen.push(...page.entities.map((e) => e.id));
    if (page.next === undefined) break;
    after = page.next;
  }
  assert.deepEqual(
    seen,
    all.entities.map((e) => e.id),
  );
  assert.equal(new Set(seen).size, seen.length);
});

test('an inspection can leave the entities out and carry the game variables and status instead', async () => {
  const { game } = await coinRun();
  idle(game, 10);
  const r = inspect(game, { entities: false, vars: true, status: true });
  assert.equal(r.entities, undefined);
  assert.equal(r.total, undefined);
  assert.equal(r.tick, 10);
  assert.deepEqual(r.status, JSON.parse(game.sim.status()));
  assert.equal(r.vars?.collected, 0);
  assert.equal(typeof r.vars?.total, 'number');
  assert.equal(r.vars?.won, false);
  assert.deepEqual(r.omitted, undefined);
});

test('inspecting changes nothing: the hashes, the memory and the next steps are the same with and without it', async () => {
  const replay = JSON.parse(readFileSync(`${root}tests/replays/coin-run-clear.json`, 'utf8')) as ReplayFile;
  const text = readFileSync(`${root}examples/coin-run/project.json`, 'utf8');
  const inputs = expandInputs(replay, buttonActions(parseProject(text).settings.input));
  const scripts = await compileProject(`${root}examples/coin-run/project.json`);
  const plain = await startScriptedGame({ project: text, scripts });
  const watched = await startScriptedGame({ project: text, scripts });
  games.push(plain, watched);
  const q: InspectQuery = { limit: 500, vars: true, status: true, events: { since: 0, limit: 200 } };
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i] as (typeof inputs)[number];
    plain.sim.frame([input], undefined);
    watched.sim.frame([input], undefined);
    if (i % 25 === 0) {
      const before = [watched.sim.hash(), watched.sim.worldHash()];
      const a = watched.sim.inspect(q);
      const b = watched.sim.inspect(q);
      assert.equal(a, b, `two inspections of step ${i} differ`);
      assert.deepEqual([watched.sim.hash(), watched.sim.worldHash()], before, `inspecting changed the hashes at step ${i}`);
    }
    assert.equal(watched.sim.hash(), plain.sim.hash(), `the games diverged at step ${i + 1}`);
  }
  assert.equal(watched.sim.status(), plain.sim.status());
  assert.equal(JSON.parse(plain.sim.status()).state, JSON.parse(watched.sim.status()).state);
});

test('the log lines of a step say which step wrote them', async () => {
  const game = await startMini(
    {
      talker: `
        import { Behavior, log, time } from 'retro32';
        export default class Talker extends Behavior {
          onUpdate() { if (time.tick % 2 === 0) log.info('even ' + time.tick); }
        }
      `,
    },
    { entities: [scripted(2, 'Talker', 'talker')] },
  );
  games.push(game);
  const lines = [0, 1, 2, 3].flatMap(() => game.sim.frame([IDLE], undefined).logs);
  assert.deepEqual(
    lines.map((l) => [l.text, l.tick]),
    [
      ['even 0', 0],
      ['even 2', 2],
    ],
  );
});

const ZONE_SCRIPT = `
  import { Behavior, type Entity, time } from 'retro32';
  export default class Zone extends Behavior<{ visitor?: boolean }> {
    onUpdate() {
      if (!this.props.visitor) return;
      // In the zone on ticks 2 to 4, out on tick 5, in again from tick 8.
      if (time.tick === 2 || time.tick === 8) this.entity.teleport(0, 0);
      if (time.tick === 5) this.entity.teleport(300, 0);
    }
    onTriggerEnter(_other: Entity) {}
    onTriggerExit(_other: Entity) {}
  }
`;

function zoneGame() {
  const zone = { Collider2D: { shape: 'circle', radius: 20, trigger: true, layer: 1, mask: 1 } };
  const body = { Collider2D: { shape: 'circle', radius: 4 } };
  return startMini(
    { zone: ZONE_SCRIPT },
    {
      entities: [
        { id: 1, name: 'Camera', components: { Transform2D: {} } },
        { id: 4, name: 'Zone', components: { Transform2D: { position: [0, 0] }, Script: { script: 'zone' }, ...zone } },
        { id: 3, name: 'Visitor', components: { Transform2D: { position: [300, 0] }, Script: { script: 'zone', props: { visitor: true } }, ...body } },
      ],
    },
  );
}

test('trigger events are listed with the step that produced them, and can be read again from a given step on', async () => {
  const game = await zoneGame();
  games.push(game);
  idle(game, 12);
  const all = inspect(game, { entities: false, events: { since: 0 } });
  assert.ok(all.events && all.events.length >= 3, JSON.stringify(all.events));
  const kinds = all.events.map((e) => e.kind);
  assert.deepEqual(kinds, ['enter', 'exit', 'enter']);
  for (const e of all.events) assert.deepEqual([e.a, e.b], [3, 4], 'the lower entity id comes first');
  const ticks = all.events.map((e) => e.tick);
  assert.deepEqual(
    ticks.map((t, i) => (i === 0 ? t > 2 : t > (ticks[i - 1] ?? 0))),
    [true, true, true],
    `ticks ${ticks}`,
  );
  const later = inspect(game, { entities: false, events: { since: ticks[1] ?? 0 } });
  assert.deepEqual(
    later.events?.map((e) => e.kind),
    ['exit', 'enter'],
  );
  const limited = inspect(game, { entities: false, events: { since: 0, limit: 2 } });
  assert.equal(limited.events?.length, 2);
  assert.equal(limited.eventsMore, true);
  assert.equal(all.eventsMore, undefined);
  assert.equal(all.eventsLost, undefined);
});

test('what does not fit in one reply is left out of it and named', async () => {
  const filler = `
    import { Behavior, vars } from 'retro32';
    export default class Filler extends Behavior {
      onStart() { for (let i = 0; i < 64; i++) vars.set('variable_number_' + String(i).padStart(2, '0'), 'v'.repeat(128)); }
    }
  `;
  const entities = [scripted(1, 'Filler', 'filler')];
  for (let i = 0; i < 700; i++) {
    entities.push({
      id: 100 + i,
      name: `crate ${i}`,
      components: { Transform2D: { position: [i, i] }, Collider2D: { shape: 'rect', size: [8, 8] }, Tags: ['crate', 'filler'] },
    });
  }
  const game = await startMini({ filler }, { entities });
  games.push(game);
  idle(game, 1);
  const r = inspect(game, { limit: 500, vars: true, status: true, events: { since: 0 } });
  assert.ok(r.entities.length > 100 && r.entities.length < 500, `${r.entities.length} entities fit`);
  assert.ok(r.next !== undefined, 'the entities went over to a second page');
  assert.ok(r.omitted?.includes('vars'), `omitted ${r.omitted}`);
  assert.equal(r.vars, undefined);
  // The same variables fit when the entities do not take the room.
  const alone = inspect(game, { entities: false, vars: true });
  assert.equal(Object.keys(alone.vars ?? {}).length, 64);
  assert.equal(alone.omitted, undefined);
});

test('a request the core refuses is an error of the script API and leaves the game as it was', async () => {
  const { game } = await coinRun();
  idle(game, 3);
  const before = [game.sim.hash(), game.sim.worldHash()];
  const bad: unknown[] = [
    { has: 'Teleporter' },
    { fields: ['Transform2D', 'Nope'] },
    { limit: 0 },
    { limit: 501 },
    { ids: new Array(65).fill(1) },
    { after: -1 },
  ];
  for (const q of bad) {
    assert.throws(
      () => game.sim.inspect(q as InspectQuery),
      (e) => e instanceof ScriptApiError && /^inspect: /.test(e.message),
      JSON.stringify(q),
    );
  }
  assert.deepEqual([game.sim.hash(), game.sim.worldHash()], before);
  idle(game, 1);
  assert.equal(inspect(game).tick, 4, 'the game still runs');
});
