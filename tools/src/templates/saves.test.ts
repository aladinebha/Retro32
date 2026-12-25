/**
 * The saved games of the templates: what a recorded game saved on its way is played on by the template's bot, or by somebody who only presses the button,
 * and it comes to its end. So nothing that a scene needs is missing in what was saved.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { ReplayFile } from '@retro32/runtime';
import { savedPlace } from '@retro32/runtime/saves';
import { root } from '../runtime-build.ts';
import { Player } from './player.ts';

interface Saved {
  text: string;
  scene: string;
  point: string;
  variables: Record<string, unknown>;
}

/** The saved games of a recorded one, in their order; at the end there is none, or the last one again. */
async function savesOf(id: string, replay: string): Promise<{ saves: Saved[]; last: string }> {
  const { inputs } = JSON.parse(readFileSync(`${root}examples/${id}/replays/${replay}.json`, 'utf8')) as ReplayFile;
  const player = await Player.open(id);
  for (const { steps, ...move } of inputs) player.play(move, steps);
  player.close();
  const saves = player.records.flatMap((text) => {
    const place = savedPlace(text);
    const { variables = {} } = (JSON.parse(text) as { saved?: { variables?: Record<string, unknown> } }).saved ?? {};
    return place ? [{ text, scene: place.scene, point: place.point, variables }] : [];
  });
  return { saves, last: player.records.at(-1) ?? '' };
}

/** Does what the bot says until something is so. */
function follow(player: Player, press: string, most: number, done: (vars: Record<string, unknown>) => boolean): void {
  const start = player.steps;
  for (let vars = player.vars(); !done(vars); vars = player.vars()) {
    if (player.steps - start > most) assert.fail(`after ${most} steps it is not so: ${JSON.stringify(vars)}`);
    const bot = (vars.bot ?? []) as number[];
    const [x = 0, y = 0] = bot.length > 2 ? bot : [bot[0]];
    const move: [number, number] = [Math.round(x * 127), Math.round(y * 127)];
    player.play({ ...(x === 0 && y === 0 ? {} : { move }), ...((bot.at(-1) ?? 0) === 0 ? {} : { buttons: [press] }) });
  }
}

test('Moon Under the Hill is saved with everything that the mouse finds and at every way, and can be won from the cave on', async () => {
  const { saves, last } = await savesOf('moon-under-the-hill', 'the-moon-is-back');
  const has = ({ variables: v }: Saved) => ['needle', 'chest_open', 'key', 'hill_open', 'stone_open'].filter((one) => v[one] === true);
  assert.deepEqual(
    saves.map((s) => [s.scene, s.point, has(s).at(-1)]),
    [
      ['main', '', 'needle'],
      ['main', '', 'chest_open'],
      ['main', '', 'key'],
      ['main', '', 'hill_open'],
      ['cave', 'At the steps', 'hill_open'],
      ['cave', 'At the steps', 'stone_open'],
    ],
  );
  assert.equal(saves[1]?.variables.most, 4, 'the heart from the chest is not lost');
  assert.equal(savedPlace(last), undefined, 'at the end there is nothing to go on with');

  const player = await Player.open('moon-under-the-hill', true, { record: saves[4]?.text });
  const [x, y] = player.look('Mouse')?.Transform2D?.position as [number, number];
  assert.deepEqual([x, y], player.look('At the steps')?.Transform2D?.position);
  const { scene, started, most } = player.vars();
  assert.deepEqual({ scene, started, most }, { scene: 'cave', started: true, most: 4 });
  follow(player, 'interact', 6000, (v) => v.scene === 'end');
  assert.equal(player.vars().free, true);
  // The button of the last page begins a new game: nothing is found, and nothing of the story is done.
  player.play({}, 300);
  assert.equal(player.vars()['progress:the-moon-is-back'], 'done');
  player.play({ buttons: ['interact'] }, 1);
  player.play({}, 2);
  const again = player.vars();
  assert.deepEqual(
    [again.scene, again.needle, again.slimes, again.most, again['progress:the-dark-island'], again['progress:under-the-hill']],
    ['main', false, 0, 3, 'open', 'locked'],
  );
  player.close();

  // On the island the needle does not lie there again, and the title does not come back.
  const island = await Player.open('moon-under-the-hill', false, { record: saves[0]?.text });
  island.play({}, 90);
  assert.equal(island.look('Needle'), undefined);
  assert.equal(island.look('Title')?.Text2D?.visible, false);
  assert.equal(island.records.length, 0, 'nothing is saved before something happens');
  island.close();
});

test('Tin Garden is saved at the second gate, and what was counted in the first garden is still there at the end', async () => {
  const { saves, last } = await savesOf('tin-garden', 'both-gardens');
  assert.deepEqual(
    saves.map((s) => [s.scene, s.variables.allFlowers]),
    [['glasshouse', 13]],
  );
  assert.equal(savedPlace(last), undefined);
  const player = await Player.open('tin-garden', true, { record: saves[0]?.text });
  follow(player, 'jump', 3000, (v) => v.scene === 'end');
  assert.deepEqual([player.vars().allFlowers, player.vars().allOf], [23, 23]);
  player.close();
});

test('Where the Wind Sleeps is saved with every breeze; those that were found fly with the hero again', async () => {
  const { saves, last } = await savesOf('where-the-wind-sleeps', 'five-are-enough');
  assert.deepEqual(
    saves.map((s) => (s.variables.row as number[]).length),
    [1, 2, 3, 4, 5],
  );
  assert.equal(savedPlace(last), undefined);
  const player = await Player.open('where-the-wind-sleeps', { finds: 0 }, { record: saves[4]?.text });
  player.play({}, 120);
  const { state, found, seconds } = player.vars();
  assert.deepEqual([state, found, Number(seconds) > 20], ['play', 5, true]);
  const [hero, first, other] = ['Hero', 'Breeze 1', 'Breeze 6'].map((name) => player.look(name)?.Transform3D?.position as [number, number, number]);
  const far = (a: number[] = [], b: number[] = []): number => Math.hypot(...a.map((v, i) => v - (b[i] ?? 0)));
  assert.ok(far(first, hero) < 2, `the first one is ${far(first, hero)} m away`);
  assert.ok(far(other, hero) > 20, 'one that was not found is still where it hides');
  follow(player, 'jump', 4000, (v) => v.state === 'home');
  player.close();
});

test('Lantern Night goes on with the passage where it was saved, and the lanterns of the endings stay lit in a new game', async () => {
  const { saves, last } = await savesOf('lantern-night', 'a-warm-coat');
  assert.deepEqual(
    saves.map((s) => s.scene),
    ['story', 'story', 'story', 'story'],
  );
  assert.equal(savedPlace(last), undefined);
  const player = await Player.open('lantern-night', false, { record: saves[2]?.text });
  assert.equal(player.look('Story')?.DialoguePlayer?.passage, 'secret');
  assert.equal(player.vars().trust, saves[2]?.variables.trust);
  // The first answer to every question, as fast as it goes.
  for (let i = 0; i < 400 && player.vars().scene !== 'ending'; i++) {
    player.play({ buttons: ['confirm'] }, 2);
    player.play({}, 10);
  }
  assert.deepEqual([player.vars().scene, player.vars().number], ['ending', 1]);
  player.close();

  // A new game knows of the ending that was found in the game before it, and of nothing else.
  const again = await Player.open('lantern-night', false, { record: last });
  again.play({}, 2);
  const { scene, found, found_3: warm, trust } = again.vars();
  assert.deepEqual({ scene, found, warm, trust }, { scene: 'main', found: 1, warm: true, trust: undefined });
  again.close();
});

test('the best score of Fox Dash stays when a new game begins', async () => {
  const player = await Player.open('fox-dash', false, { record: '{"format":1,"game":"fox-dash","kept":{"best":321}}' });
  player.play({}, 2);
  assert.deepEqual([player.vars().best, player.vars().state], [321, 'ready']);
  player.close();
});
