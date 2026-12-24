/** Treasure Trail: a board game. Two to four animals race over an island to a treasure; the computer plays for those who are not there. */
import { chance } from './art.ts';
import type { Kit, Template } from './kit.ts';
import * as art from './treasure-trail-art.ts';

const [WIDTH, HEIGHT] = [256, 224];
/** The island in tiles of 16 pixels, and the board on it in squares of 32. */
const [COLUMNS, ROWS] = [44, 26];

/** The way from the flag (S) to the cross (T): plain squares, on (>), back (<), again (A), a rest (Z) and cards (?). */
const BOARD = [
  '......................',
  '......................',
  '...>oo?o...ooo?<o.....',
  '...o...<...Z....A.....',
  '...?...?...A....o.....',
  '...A...oo<oo....?.....',
  '...o.........?Zo<.....',
  '...oZo>......o........',
  '......o......<........',
  '...Soo?......ooT......',
  '......................',
  '......................',
  '......................',
];

/** What the cards say. They are ordinary passages of the Story tab; the script draws one, and does what the variables say. */
const CARDS = `# Each passage is a card. The script "game" draws one and then does what the words have set:
#   steps   so many squares on, or back when it is less than nothing
#   rest    true: the next turn is missed
#   again   true: roll once more
# It sets \`who\` to the one who drew the card, and \`lucky\` to true or false, for cards that can go either way.
# A new card: write a passage here, and add its name to the cards of the entity "Game".
You should not be here.

== parrot
A parrot lands on {who}'s head. "Short cut, short cut!"
[set steps 4]

== crab
Ouch! A crab does not like to be stepped on.
{who} jumps back.
[set steps -2]

== coconut
A coconut falls down. Shake the tree for another one?
- Yes, I am hungry -> shake
- No, that was close -> leave

== shake
[if lucky]
  Coconut milk! {who} feels strong.
  [set again true]
[else]
  Bonk.
  [set rest true]

== leave
{who} walks on quietly.
[set steps 1]

== bottle
There is a bottle in the sand, with a map in it. Follow the map?
- Follow it -> map
- It is surely a trick -> leave

== map
[if lucky]
  It is a real one! {who} finds a path through the bushes.
  [set steps 6]
[else]
  It leads in a circle.
  [set steps -3]

== hammock
A hammock between two palms. Just for a moment...
[set rest true]

== wind
A warm wind blows {who} along the beach.
[set steps 2]
[set again true]
`;

/** The squares of the board, in tiles, as the island is made around them. */
const squares = BOARD.flatMap((line, row) => [...line].flatMap((c, column) => (c === '.' ? [] : [{ x: column * 2 + 1, y: row * 2 + 1 }])));

/** The island: beach around every square, and grass where there is room. Each tile looks at its four corners. */
function island(): { ground: number[][]; land(x: number, y: number): number } {
  const dice = chance('island');
  const wobble = Array.from({ length: (COLUMNS + 1) * (ROWS + 1) }, () => dice());
  // How far a corner is from the next square, in tiles, with some chance in it.
  const land = (x: number, y: number): number =>
    Math.min(...squares.map((s) => Math.hypot(s.x - x, (s.y - y) * 1.1))) - (wobble[y * (COLUMNS + 1) + x] ?? 0) * 1.1;
  const inside = (x: number, y: number): boolean => x > 0 && y > 0 && x < COLUMNS && y < ROWS;
  const sand = (x: number, y: number): boolean => inside(x, y) && land(x, y) < 2.6;
  const grass = (x: number, y: number): boolean => inside(x, y) && land(x, y) < 1.3 && [-1, 0, 1].every((i) => [-1, 0, 1].every((j) => sand(x + i, y + j)));
  const corners = (is: (x: number, y: number) => boolean, x: number, y: number): number =>
    (is(x, y) ? 1 : 0) + (is(x + 1, y) ? 2 : 0) + (is(x, y + 1) ? 4 : 0) + (is(x + 1, y + 1) ? 8 : 0);
  const { EXTRA } = art;
  const ground = Array.from({ length: ROWS }, (_, y) =>
    Array.from({ length: COLUMNS }, (_, x) => {
      const [g, s, r] = [corners(grass, x, y), corners(sand, x, y), dice()];
      if (g === 15) return r < 0.12 ? EXTRA.tufts : r < 0.18 ? EXTRA.flowers : 31;
      if (g > 0) return 16 + g;
      if (s === 15) return r < 0.05 ? EXTRA.shell : r < 0.09 ? EXTRA.star : r < 0.12 ? EXTRA.stone : 15;
      if (s === 0) return r < 0.09 ? EXTRA.waves : r < 0.13 ? EXTRA.sparkle : 0;
      return s;
    }),
  );
  return { ground, land };
}

export const treasureTrail: Template = {
  id: 'treasure-trail',
  name: 'Treasure Trail',
  kind: '2d',
  runs: [
    {
      name: 'to-the-treasure',
      says: 'Two people and the computer play until somebody finds the treasure. Cards are read and answered with taps and with the keyboard.',
      play(p) {
        p.play({}, 150);
        p.play({ press: [182, 156] }, 4);
        for (let i = 0; i < 20_000 && p.vars().state !== 'won'; i++) {
          const talk = p.look('Cards')?.DialoguePlayer;
          const message = String(p.look('Message')?.Text2D?.text);
          p.play({}, 15);
          if (message.endsWith('tap to roll!')) p.play({ press: [128, 120] }, 3);
          else if (talk?.moment === 'line') p.play({ press: [128, 190] }, 3);
          else if (talk?.moment === 'choice') p.play({ buttons: ['confirm'] }, 3);
        }
        p.play({}, 90);
      },
      ends: [{ var: 'state', equals: 'won' }],
    },
  ],
  async build(kit: Kit) {
    await kit.call('project.update', {
      settings: {
        simulation: { seed: 3 },
        render2d: { virtualWidth: WIDTH, virtualHeight: HEIGHT, displayAspect: 'square', scaling: 'fit' },
        // The mouse and fingers belong to the game. The keys are for those who like them better.
        input: {
          pointer: true,
          actions: {
            jump: null,
            attack: null,
            confirm: { keys: ['Space', 'Enter'], gamepad: ['A'] },
            next: { keys: ['ArrowRight', 'ArrowDown', 'Tab'], gamepad: ['B'] },
            pause: { keys: ['Escape', 'KeyP'], gamepad: ['Start'] },
          },
        },
      },
    });
    await kit.variables({
      state: 'text',
      turn: 'text',
      who: 'text',
      winner: 'text',
      rolled: 'int',
      steps: 'int',
      rest: 'bool',
      again: 'bool',
      lucky: 'bool',
      squares: 'list',
    });

    // -- pictures
    await kit.sheet('island', art.islandPicture(), { cell: [16, 16], pivot: 'top-left' });
    await kit.sheet('squares', art.squaresPicture(), { cell: [32, 32], pivot: 'top-left' });
    for (const [id, picture] of [
      ['cat', art.catPicture()],
      ['rabbit', art.rabbitPicture()],
      ['frog', art.frogPicture()],
      ['bear', art.bearPicture()],
    ] as const)
      await kit.sheet(id, picture, {
        cell: [24, 34],
        pivot: [12, 32],
        clips: {
          stand: { frames: [0, 0, 0, 0, 0, 0, 1, 0, 0], fps: 5 },
          hop: { frames: [3] },
          land: { frames: [2, 0], fps: 12, loop: false },
          cheer: { frames: [4, 5], fps: 5 },
          sad: { frames: [6] },
        },
      });
    await kit.sheet('heads', art.headsPicture(), { cell: [24, 22], pivot: [12, 18] });
    await kit.sheet('die', art.diePicture(), {
      cell: [32, 32],
      pivot: 'center',
      clips: { ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`${n}`, { frames: [n - 1] }])), roll: { frames: [6, 7, 8, 9, 2, 7, 4, 9], fps: 18 } },
    });
    await kit.sheet('palm', art.palmPicture(), { cell: [48, 52], pivot: [24, 49] });
    await kit.sheet('bush', art.bushPicture(), { cell: [28, 22], pivot: [14, 19] });
    await kit.sheet('ship', art.shipPicture(), { cell: [72, 72], pivot: [36, 62], clips: { rock: { frames: [0, 1], fps: 1.5 } } });
    await kit.sheet('chest', art.chestPicture(), { cell: [32, 32], pivot: [16, 28], clips: { closed: { frames: [0] }, open: { frames: [1] } } });
    await kit.sheet('confetti', art.confettiPicture(), {
      cell: [8, 8],
      pivot: 'center',
      clips: Object.fromEntries(['red', 'gold', 'blue', 'green'].map((name, i) => [name, { frames: [i * 2, i * 2 + 1], fps: 9 }])),
    });
    await kit.sheet('panel', art.panelPicture(), { cell: [240, 30], pivot: 'top-left' });
    await kit.sheet('sign', art.signPicture(), { cell: [216, 84], pivot: 'top-left' });
    await kit.sheet('track', art.trackPicture(), { cell: [240, 8], pivot: 'top-left' });
    await kit.sheet('button', art.buttonPicture(), { cell: [100, 28], pivot: 'top-left' });
    await kit.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
    await kit.scripts();

    await kit.prefab('confetti', 'Confetti', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'confetti', layer: 60 },
      SpriteAnimator: { clip: 'red' },
      Script: { script: 'confetti-script', props: { up: 170 } },
    });

    // -- the island and the board on it
    const { ground, land } = island();
    const signs = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
    await kit.call('tilemap.create', {
      scene: 'main',
      name: 'Island',
      atlas: 'island',
      layer: -10,
      solid: false,
      rows: ground.map((row) => row.map((tile) => signs[tile]).join('')),
      legend: Object.fromEntries([...signs].slice(0, 40).map((sign, i) => [sign, i])),
    });
    const { SQUARE } = art;
    await kit.call('tilemap.create', {
      scene: 'main',
      name: 'Board',
      atlas: 'squares',
      layer: -5,
      solid: false,
      rows: BOARD,
      legend: {
        S: SQUARE.start,
        o: SQUARE.plain,
        '>': SQUARE.forward,
        '<': SQUARE.back,
        A: SQUARE.again,
        Z: SQUARE.rest,
        '?': SQUARE.card,
        T: SQUARE.treasure,
      },
    });
    const at = (sign: string): [number, number] => {
      const row = BOARD.findIndex((line) => line.includes(sign));
      return [(BOARD[row] as string).indexOf(sign) * 32 + 16, row * 32 + 16];
    };

    await kit.call('component.set', { scene: 'main', entity: 1, name: 'Transform2D', value: { position: at('S') } });
    await kit.call('component.set', { scene: 'main', entity: 1, name: 'Camera2D', value: { bounds: [0, 0, COLUMNS * 16, ROWS * 16] } });
    await kit.entity('Game', {
      Transform2D: {},
      Script: {
        script: 'game-script',
        props: { seats: 3, sides: 6, forward: 3, back: 3, hop: 0.28, think: 0.7, cards: ['parrot', 'crab', 'coconut', 'bottle', 'hammock', 'wind'] },
      },
    });

    const [startX, startY] = at('S');
    for (const [i, [name, atlas]] of (
      [
        ['Cat', 'cat'],
        ['Rabbit', 'rabbit'],
        ['Frog', 'frog'],
        ['Bear', 'bear'],
      ] as const
    ).entries())
      await kit.entity(name, {
        Transform2D: { position: [startX + (i % 2 === 0 ? -7 : 7), startY + (i < 2 ? 3 : 10)] },
        SpriteRenderer: { atlas, layer: 10, order: startY + (i < 2 ? 3 : 10) },
        SpriteAnimator: { clip: 'stand' },
        Tags: ['pawn'],
      });
    const [endX, endY] = at('T');
    await kit.entity('Chest', {
      Transform2D: { position: [endX + 34, endY + 12] },
      SpriteRenderer: { atlas: 'chest', layer: 10, order: endY + 12 },
      SpriteAnimator: { clip: 'closed' },
    });
    await kit.entity('Ship', {
      Transform2D: { position: [startX - 58, startY + 34] },
      SpriteRenderer: { atlas: 'ship', layer: 10, order: startY + 34 },
      SpriteAnimator: { clip: 'rock' },
    });

    // Palms and bushes where they do not hide a square.
    const dice = chance('plants');
    const plants: { x: number; y: number }[] = [];
    for (let tries = 0; tries < 900 && plants.length < 26; tries++) {
      const [x, y] = [2 + dice() * (COLUMNS - 4), 3 + dice() * (ROWS - 4)];
      const near = Math.min(...squares.map((s) => Math.max(Math.abs(s.x - x) * 0.9, y > s.y ? (y - s.y) / 2.2 : (s.y - y) * 1.2)));
      const free = plants.every((q) => Math.hypot(q.x - x, q.y - y) > 2.4) && Math.hypot(x - (endX + 34) / 16, y - endY / 16) > 3;
      if (near > 1.35 && land(Math.round(x), Math.round(y)) < 1.9 && free) plants.push({ x, y });
    }
    for (const [i, { x, y }] of plants.sort((a, b) => a.y - b.y).entries()) {
      const what = i % 3 === 2 ? 'bush' : 'palm';
      await kit.entity(what === 'bush' ? `Bush ${i + 1}` : `Palm ${i + 1}`, {
        Transform2D: { position: [Math.round(x * 16), Math.round(y * 16)] },
        SpriteRenderer: { atlas: what, layer: 10, order: Math.round(y * 16), ...(i % 2 === 0 ? { flipX: true } : {}) },
      });
    }

    // -- on the screen
    const sign = { atlas: 'sign', space: 'screen', layer: 90 };
    await kit.entity('Sign', { Transform2D: { position: [20, 6] }, SpriteRenderer: sign, Tags: ['when-title'] });
    await kit.text('Title', [WIDTH / 2, 31], 'TREASURE', { align: 'center', valign: 'middle', tint: '#ffe08a' }, 3, ['when-title']);
    await kit.text('Title too', [WIDTH / 2, 67], 'TRAIL', { align: 'center', valign: 'middle', tint: '#ffe08a' }, 3, ['when-title']);
    for (let i = 0; i < 4; i++) {
      const [x, y] = [WIDTH / 2 + (i % 2 === 0 ? -104 : 4), 142 + Math.floor(i / 2) * 34];
      await kit.entity(`Button ${i + 1}`, {
        Transform2D: { position: [x, y] },
        SpriteRenderer: { atlas: 'button', space: 'screen', layer: 90 },
        Tags: ['button', 'when-title'],
      });
      await kit.text(
        `Button ${i + 1} text`,
        [x + 50, y + 12],
        i === 0 ? '1 player' : `${i + 1} players`,
        { align: 'center', valign: 'middle', tint: '#2c2240', shadow: '#00000000' },
        1,
        ['when-title'],
      );
    }
    const hidden = { space: 'screen', layer: 90, visible: false };
    await kit.entity('Track', { Transform2D: { position: [8, 14] }, SpriteRenderer: { atlas: 'track', ...hidden }, Tags: ['when-play'] });
    for (let i = 0; i < 4; i++)
      await kit.entity(`Head ${i + 1}`, {
        Transform2D: { position: [18, 18] },
        SpriteRenderer: { atlas: 'heads', frame: i, order: 4 - i, ...hidden, layer: 91 },
        Tags: ['head'],
      });
    await kit.entity('Panel', { Transform2D: { position: [8, HEIGHT - 38] }, SpriteRenderer: { atlas: 'panel', ...hidden } });
    await kit.text('Message', [18, HEIGHT - 24], '', { valign: 'middle', width: 190, tint: '#2c2240', shadow: '#00000000', speed: 60 });
    await kit.entity('Die', {
      Transform2D: { position: [WIDTH - 32, HEIGHT - 32] },
      SpriteRenderer: { atlas: 'die', ...hidden, layer: 95 },
      SpriteAnimator: { clip: '6' },
    });
    await kit.entity('Sign for the winner', { Transform2D: { position: [20, 6] }, SpriteRenderer: { ...sign, visible: false }, Tags: ['when-won'] });
    await kit.text('Winner', [WIDTH / 2, 31], '{winner}', { align: 'center', valign: 'middle', tint: '#ffe08a', visible: false }, 3, ['when-won']);
    await kit.text('Winner too', [WIDTH / 2, 66], 'finds the treasure!', { align: 'center', valign: 'middle', visible: false }, 1, ['when-won']);
    await kit.text('Again', [WIDTH / 2, HEIGHT - 20], 'Tap to play again', { align: 'center', visible: false }, 1, ['when-won']);

    // -- the cards
    await kit.call('dialogue.write', { id: 'cards', text: CARDS });
    const paper = { line: '#fffaf0', from: '#f7ead0', to: '#e9d3a8' };
    const gold = { line: '#fff6d0', from: '#ffe596', to: '#f3c763' };
    await kit.dialogue(
      { dialogue: 'cards', layout: 'box', name: 'Cards', autoplay: false },
      { edge: '#2c2240', box: paper, button: gold, mark: '#e0505a' },
      '#2c2240',
    );

    await kit.sounds(['step', 'click', 'confirm', 'power-up', 'lose', 'bell', 'magic', 'desert', 'sea', 'victory'], {
      main: { music: 'desert', ambience: 'sea' },
    });
  },
};
