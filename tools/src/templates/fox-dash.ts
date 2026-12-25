/** Fox Dash: an endless runner. A fox runs through a forest that is built in front of it. */
import * as art from './fox-dash-art.ts';
import type { Kit, Template } from './kit.ts';

const [WIDTH, HEIGHT] = [320, 180];

/** How a run begins. Lines are rows of tiles, from the row of the plants down; the legend is below. */
const START = [
  '........,...*..................',
  '...m,......f...,..*..,.b...,...',
  '[gGggGGgGgggGgGGgGggGgGggGGgGgg',
  '{eEeeEEeEeeeEeEEeEeeEeEeeEEeEee',
  '{EeEeeEeEEeEeeEeEeeEeeEeEeeEeEe',
  '{eeEEeEeeEeEEeEeeEeEEeEeeEeEEeE',
];

export const foxDash: Template = {
  id: 'fox-dash',
  name: 'Fox Dash',
  kind: '2d',
  runs: [
    {
      name: 'half-a-kilometre',
      says: 'The fox runs 520 metres, through the night and past the place where the forest is moved back to its beginning, and never stumbles.',
      play(p) {
        p.play({}, 40);
        while ((p.vars().metres as number) < 520 && p.vars().state !== 'over') p.play(p.vars().bot ? { press: [160, 100] } : {});
      },
      ends: [
        { var: 'metres', gte: 520 },
        { var: 'state', equals: 'run' },
        { var: 'hearts', equals: 3 },
        { var: 'berries', gte: 50 },
      ],
    },
  ],
  async build(kit: Kit) {
    const { TILE } = art;
    await kit.call('project.update', {
      settings: {
        simulation: { seed: 7 },
        render2d: { virtualWidth: WIDTH, virtualHeight: HEIGHT, displayAspect: 'square', scaling: 'fit' },
        // One action is all that this game needs: a key, a button of a gamepad, and a tap anywhere.
        input: {
          actions: {
            move: null,
            attack: null,
            jump: { keys: ['Space', 'ArrowUp', 'KeyW', 'Enter'], gamepad: ['A'], pointer: true },
            pause: { keys: ['Escape', 'KeyP'], gamepad: ['Start'] },
          },
        },
      },
    });
    await kit.variables({
      state: 'text',
      hearts: 'int',
      berries: 'int',
      metres: 'int',
      best: ['int', 'always'],
      record: 'text',
      again: 'bool',
      speed: 'number',
      shake: 'number',
    });

    // -- pictures
    await kit.sheet('fox', art.foxPicture(), {
      cell: [36, 30],
      pivot: [18, 30],
      clips: {
        run: { frames: [0, 1, 2, 3, 4, 5], fps: 13 },
        gallop: { frames: [0, 1, 2, 3, 4, 5], fps: 19 },
        up: { frames: [6] },
        down: { frames: [7] },
        spin: { frames: [11, 12, 13, 14], fps: 20 },
        wait: { frames: [8, 8, 8, 8, 8, 9], fps: 3 },
        hurt: { frames: [10] },
      },
    });
    const solid = [...'ground'].map((_, i) => i);
    await kit.sheet('forest', art.forestPicture(), {
      cell: [16, 16],
      pivot: 'top-left',
      solid: [
        { frames: [...solid, TILE.earthStart, TILE.earthEnd], bounds: [0, 0, 16, 16] },
        // A little smaller than what is seen, so that the fox does not stumble over what it did not touch.
        { frames: [TILE.rock], bounds: [3, 5, 10, 11] },
        { frames: [TILE.stump], bounds: [3, 5, 10, 11] },
        { frames: [TILE.logLeft], bounds: [2, 5, 14, 11] },
        { frames: [TILE.logRight], bounds: [0, 5, 14, 11] },
        { frames: [TILE.ledgeLeft], bounds: [2, 0, 14, 8] },
        { frames: [TILE.ledge], bounds: [0, 0, 16, 8] },
        { frames: [TILE.ledgeRight], bounds: [0, 0, 14, 8] },
      ],
    });
    await kit.sheet('berry', art.berryPicture(), { cell: [14, 16], pivot: 'bottom-center', clips: { swing: { frames: [0, 1, 2, 3], fps: 6 } } });
    await kit.sheet('crow', art.crowPicture(), { cell: [28, 22], pivot: 'bottom-center', clips: { fly: { frames: [0, 1, 2, 3], fps: 10 } } });
    await kit.sheet('bits', art.bitsPicture(), {
      cell: [16, 16],
      pivot: 'bottom-center',
      clips: { sparkle: { frames: [0, 1, 2, 3], fps: 16, loop: false }, dust: { frames: [4, 5, 6, 7], fps: 14, loop: false } },
    });
    await kit.sheet('sky', art.skyPicture(), { cell: [32, 180], pivot: 'top-left' });
    await kit.sheet('stars', art.starsPicture(), { cell: [256, 96], pivot: 'top-left' });
    await kit.sheet('sun', art.sunPicture(), { cell: [48, 48], pivot: 'center' });
    await kit.sheet('far', art.farPicture(), { cell: [256, 96], pivot: 'top-left' });
    await kit.sheet('hills', art.hillsPicture(), { cell: [256, 80], pivot: 'top-left' });
    await kit.sheet('pines', art.pinesPicture(), { cell: [256, 120], pivot: 'top-left' });
    await kit.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
    await kit.scripts();

    // -- what the scripts put into the forest
    await kit.prefab('berry', 'Berry', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'berry', layer: 1 },
      SpriteAnimator: { clip: 'swing' },
      Collider2D: { shape: 'circle', radius: 9, offset: [0, -7], trigger: true },
      Tags: ['berry', 'passing'],
    });
    await kit.prefab('crow', 'Crow', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'crow', layer: 3 },
      SpriteAnimator: { clip: 'fly' },
      Collider2D: { shape: 'rect', size: [18, 8], offset: [0, -10], trigger: true },
      Script: { script: 'crow-script', props: { speed: 45 } },
      Tags: ['crow', 'passing'],
    });
    for (const [id, name] of [
      ['sparkle', 'Sparkle'],
      ['dust', 'Dust'],
    ] as const)
      await kit.prefab(id, name, {
        Transform2D: {},
        SpriteRenderer: { atlas: 'bits', layer: 2 },
        SpriteAnimator: { clip: id },
        Script: { script: 'once-script' },
        Tags: ['passing'],
      });

    // -- the scene
    await kit.call('component.set', { scene: 'main', entity: 1, name: 'Transform2D', value: { position: [WIDTH / 2, HEIGHT / 2] } });
    await kit.call('component.set', { scene: 'main', entity: 1, name: 'Script', value: { script: 'camera-script', props: { ahead: 96, shake: 5 } } });

    await kit.entity('Game', { Transform2D: {}, Script: { script: 'game-script' } });
    await kit.entity('Fox', {
      Transform2D: { position: [64, 128] },
      SpriteRenderer: { atlas: 'fox', frame: 8, layer: 2 },
      SpriteAnimator: { clip: 'wait' },
      Collider2D: { shape: 'rect', size: [16, 18], offset: [2, -9] },
      CharacterController2D: { speed: 0, acceleration: 0, jumpSpeed: 330, gravity: 1100, maxFallSpeed: 420, coyoteTime: 0.08 },
      Script: { script: 'fox-script', props: { startSpeed: 110, faster: 2, topSpeed: 240, airJumps: 1, hearts: 3, berriesForHeart: 25 } },
    });

    await kit.call('tilemap.create', {
      scene: 'main',
      name: 'Ground',
      atlas: 'forest',
      at: [-2, 6],
      rows: START,
      legend: {
        g: TILE.grass,
        G: TILE.grassToo,
        '[': TILE.start,
        e: TILE.earth,
        E: TILE.earthToo,
        '{': TILE.earthStart,
        ',': TILE.tuft,
        f: TILE.flower,
        m: TILE.mushroom,
        '*': TILE.fern,
        b: TILE.bush,
      },
    });
    const ground = await kit.idOf('Ground');
    await kit.call('component.set', {
      scene: 'main',
      entity: ground,
      name: 'Script',
      value: { script: 'course-script', props: { gaps: 3, rocks: 4, steps: 2, crows: 2, berries: 5, rest: 0.7 } },
    });

    // Far things first: they move the least when the camera moves.
    await kit.entity('Sky', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'sky', layer: -100 },
      Parallax2D: { factor: [0, 0], repeat: [32, 0] },
      Script: { script: 'sky-script', props: { every: 200 } },
    });
    await kit.entity('Stars', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'stars', layer: -99, tint: '#ffffff00' },
      Parallax2D: { factor: [0.03125, 0], repeat: [256, 0] },
    });
    await kit.entity('Sun', { Transform2D: { position: [238, 84] }, SpriteRenderer: { atlas: 'sun', layer: -98 }, Parallax2D: { factor: [0, 0] } });
    await kit.entity('Moon', { Transform2D: { position: [70, 150] }, SpriteRenderer: { atlas: 'sun', frame: 1, layer: -98 }, Parallax2D: { factor: [0, 0] } });
    await kit.entity('Far mountains', {
      Transform2D: { position: [0, 50] },
      SpriteRenderer: { atlas: 'far', layer: -90 },
      Parallax2D: { factor: [0.125, 0], repeat: [256, 0] },
    });
    await kit.entity('Hills', {
      Transform2D: { position: [0, 78] },
      SpriteRenderer: { atlas: 'hills', layer: -80 },
      Parallax2D: { factor: [0.25, 0], repeat: [256, 0] },
    });
    await kit.entity('Pines', {
      Transform2D: { position: [0, 62] },
      SpriteRenderer: { atlas: 'pines', layer: -70 },
      Parallax2D: { factor: [0.5, 0], repeat: [256, 0] },
    });

    // -- the words on the screen. An entity with the tag "when-over" is only seen when a run is over; the script "game" sees to it.
    await kit.text('Title', [WIDTH / 2, 34], 'FOX DASH', { align: 'center', valign: 'middle', tint: '#ffe9cf' }, 4, ['when-ready']);
    await kit.text('How to play', [WIDTH / 2, 58], 'Tap or press Space to run and to jump', { align: 'center' }, 1, ['when-ready']);
    await kit.text('Metres', [WIDTH - 10, 8], '{metres} m', { align: 'right', visible: false }, 2, ['when-run']);
    await kit.text('Berries', [WIDTH - 24, 28], '{berries}', { align: 'right', visible: false }, 1, ['when-run']);
    await kit.entity('Berry sign', {
      Transform2D: { position: [WIDTH - 15, 40] },
      SpriteRenderer: { atlas: 'berry', space: 'screen', layer: 100, visible: false },
      Tags: ['when-run'],
    });
    for (let i = 0; i < 5; i++)
      await kit.entity(`Heart ${i + 1}`, {
        Transform2D: { position: [16 + i * 13, 21] },
        SpriteRenderer: { atlas: 'bits', frame: 8, space: 'screen', layer: 100, visible: false },
        Tags: ['heart'],
      });
    await kit.text('Distance', [WIDTH / 2, 44], '{metres} m', { align: 'center', valign: 'middle', tint: '#ffe9cf', visible: false }, 4, ['when-over']);
    await kit.text('Record', [WIDTH / 2, 70], '{record}', { align: 'center', visible: false }, 1, ['when-over']);
    await kit.text('Again', [WIDTH / 2, 86], 'Tap to run again', { align: 'center', visible: false }, 1, ['when-over']);

    await kit.sounds(['coin', 'jump', 'land', 'hurt', 'power-up', 'adventure', 'defeat'], { main: { music: 'adventure' } });
  },
};
