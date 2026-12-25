/** "Lantern Night", a visual novel: a title, a story with choices and three endings, and a picture for each ending. */
import { readFileSync } from 'node:fs';
import type { Json, Kit, Template } from './kit.ts';
import * as art from './lantern-night-art.ts';
import type { Player } from './player.ts';

const { WIDTH, HEIGHT } = art;

const STORY = readFileSync(new URL('./lantern-night.story.txt', import.meta.url), 'utf8');

/** Reads the story from the title to the end, and gives these answers (counted from 0) where there is something to choose. */
function read(p: Player, answers: readonly number[]): void {
  p.play({}, 90);
  p.play({ press: [WIDTH / 2, 132] }, 3);
  const left = [...answers];
  for (let i = 0; i < 4000 && p.vars().next !== 'ending'; i++) {
    const talk = p.look('Story')?.DialoguePlayer;
    p.play({}, 20);
    if (talk?.moment === 'line') p.play({ press: [WIDTH / 2, 190] }, 3);
    else if (talk?.moment === 'choice') {
      for (let k = left.shift() ?? 0; k > 0; k--) {
        p.play({ move: [0, -127] }, 4);
        p.play({}, 8);
      }
      p.play({ buttons: ['confirm'] }, 3);
    }
  }
  p.play({}, 240);
}

/** An ending is found when its number is there and its lantern is lit. */
const found = (number: number, ending: string): Json[] => [
  { status: 'scene', equals: 'ending' },
  { var: 'ending', equals: ending },
  { var: `found_${number}`, equals: true },
  { entity: { name: `Ending ${number}` }, component: 'SpriteRenderer', path: '/visible', equals: true },
];

export const lanternNight: Template = {
  id: 'lantern-night',
  name: 'Lantern Night',
  kind: '2d',
  runs: [
    {
      name: 'a-light-on-the-river',
      says: 'Somebody who asks for the train and keeps quiet about the reeds leaves in the morning.',
      play: (p) => read(p, [1, 0, 0, 0]),
      ends: found(1, 'A light on the river'),
    },
    {
      name: 'two-more-hands',
      says: 'Somebody who gets into the boat stays longer than one night.',
      play: (p) => read(p, [0, 0, 1, 1]),
      ends: found(2, 'Two more hands'),
    },
    {
      name: 'a-warm-coat',
      says: 'Two kind answers open a third one at the river: Juna learns what her grandmother did every year.',
      play: (p) => read(p, [0, 1, 0, 2, 0]),
      ends: [...found(3, 'A warm coat'), { var: 'trust', equals: 2 }],
    },
  ],
  async build(kit: Kit) {
    await kit.call('project.update', {
      settings: {
        simulation: { seed: 5 },
        render2d: { virtualWidth: WIDTH, virtualHeight: HEIGHT, displayAspect: 'square', scaling: 'fit' },
        // A story is read with the mouse or a finger. The keys are for those who like them better: up and down for the answers.
        input: {
          pointer: true,
          actions: {
            jump: null,
            attack: null,
            confirm: { keys: ['Space', 'Enter'], gamepad: ['A'] },
            hurry: { keys: ['KeyS'], gamepad: ['X'] },
            pause: { keys: ['Escape', 'KeyP'], gamepad: ['Start'] },
          },
        },
      },
    });
    await kit.variables({ next: 'text', number: 'int', ending: 'text', trust: 'int', found: 'int', 'found_*': ['bool', 'always'] });

    // -- pictures
    for (const [id, picture, clip] of [
      ['street', art.streetPicture(), 'night'],
      ['bridge', art.bridgePicture(), 'night'],
      ['river', art.riverPicture(), 'night'],
      ['reeds', art.reedsPicture(), 'night'],
      ['train', art.trainPicture(), 'morning'],
      ['drying', art.dryingPicture(), 'morning'],
    ] as const)
      await kit.sheet(id, picture, { cell: [WIDTH, HEIGHT], pivot: 'top-left', clips: { [clip]: { frames: [0, 1, 2, 3], fps: 3 } } });
    await kit.sheet('juna', art.junaPicture(), { cell: [...art.JUNA], pivot: 'bottom-center', clips: art.JUNA_CLIPS });
    await kit.sheet('bram', art.bramPicture(), { cell: [...art.BRAM], pivot: 'bottom-center', clips: art.BRAM_CLIPS });
    await kit.sheet('floating', art.floatingPicture(), { cell: [...art.FLOATING], pivot: [15, 26] });
    await kit.sheet('found', art.foundPicture(), { cell: [16, 20], pivot: 'center' });
    await kit.sheet('button', art.buttonPicture(), { cell: [...art.BUTTON], pivot: 'center' });
    await kit.sheet('hurry', art.hurryPicture(), { cell: [22, 16], pivot: 'top-left' });
    await kit.sheet('black', art.blackPicture(), { cell: [8, 8], pivot: 'top-left' });
    await kit.call('asset.add', { id: 'letters', kind: 'atlas', source: 'builtin:letters' });
    await kit.scripts();
    await kit.prefab('lantern', 'Lantern', { Transform2D: {}, SpriteRenderer: { atlas: 'floating', space: 'screen', layer: -5 } });

    const onScreen = { space: 'screen' };
    const curtain = async (): Promise<void> => {
      await kit.entity('Curtain', {
        Transform2D: { scale: [WIDTH / 8, HEIGHT / 8] },
        SpriteRenderer: { atlas: 'black', ...onScreen, layer: 200 },
        Script: { script: 'curtain-script', props: { seconds: 0.6 } },
      });
    };
    const middle = { align: 'center', valign: 'middle' };

    // -- the title
    await kit.entity('Night on the river', {
      Transform2D: {},
      SpriteRenderer: { atlas: 'river', ...onScreen, layer: -10 },
      SpriteAnimator: { clip: 'night' },
      Script: { script: 'river-script', props: { count: 14, seconds: 26 } },
    });
    await kit.text('Title', [WIDTH / 2, 34], 'LANTERN', { ...middle, tint: '#ffe2a0', shadow: '#7d3a6e' }, 4);
    await kit.text('Title too', [WIDTH / 2, 74], 'NIGHT', { ...middle, tint: '#ffb866', shadow: '#7d3a6e' }, 4);
    await kit.entity('Begin', { Transform2D: { position: [WIDTH / 2, 132] }, SpriteRenderer: { atlas: 'button', ...onScreen, layer: 90 } });
    await kit.text('Begin text', [WIDTH / 2, 132], 'Begin the story', { ...middle, tint: '#2a1b3c', shadow: '#00000000' });
    await kit.entity('Plate', {
      Transform2D: { position: [WIDTH / 2 - 56, 153], scale: [14, 5.5] },
      SpriteRenderer: { atlas: 'black', ...onScreen, layer: 80, tint: '#ffffffa0' },
    });
    for (let i = 0; i < 3; i++)
      await kit.entity(`Found ${i + 1}`, {
        Transform2D: { position: [WIDTH / 2 + (i - 1) * 24, 168] },
        SpriteRenderer: { atlas: 'found', ...onScreen, layer: 90 },
        Tags: ['found'],
      });
    await kit.text('Endings', [WIDTH / 2, 188], '{found} of 3 endings', middle);
    await kit.entity('Title script', { Transform2D: {}, Script: { script: 'title-script', props: { opens: 'story' } } });
    await curtain();

    // -- the story
    await kit.call('scene.create', { id: 'story', name: 'Story' });
    kit.scene = 'story';
    await kit.call('dialogue.setCharacter', { id: 'juna', name: 'Juna', color: '#ffd0a0', atlas: 'juna' });
    await kit.call('dialogue.setCharacter', { id: 'bram', name: 'Bram', color: '#a9c8ff', atlas: 'bram' });
    await kit.call('dialogue.write', { id: 'lantern-night', text: STORY });
    await kit.dialogue(
      { dialogue: 'lantern-night', layout: 'stage', name: 'Story' },
      {
        edge: '#120e26',
        box: { line: '#ffc873', from: '#2b1f4cf0', to: '#171232f0' },
        button: { line: '#ffc873', from: '#7d3a6ef6', to: '#43296bf6' },
        mark: '#ffb45a',
      },
      '#fff6e6',
    );
    // Nothing else goes on in this scene, and the button for hurrying has to hear the pointer.
    await kit.call('component.set', { scene: 'story', entity: await kit.idOf('Story'), name: 'DialoguePlayer', value: { freeze: false } });
    await kit.entity('Hurry', {
      Transform2D: { position: [WIDTH - 28, 6] },
      SpriteRenderer: { atlas: 'hurry', ...onScreen, layer: 120 },
      Script: { script: 'hurry-script', props: { speed: 20 } },
      // With this tag, a press on it does not make the story go on by itself.
      Tags: ['button'],
    });
    await curtain();

    // -- the endings
    await kit.call('scene.create', { id: 'ending', name: 'Ending' });
    kit.scene = 'ending';
    for (const [i, [atlas, clip]] of (
      [
        ['train', 'morning'],
        ['reeds', 'night'],
        ['drying', 'morning'],
      ] as const
    ).entries())
      await kit.entity(`Ending ${i + 1}`, {
        Transform2D: {},
        SpriteRenderer: { atlas, ...onScreen, layer: -10, ...(i === 0 ? {} : { visible: false }) },
        SpriteAnimator: { clip },
        Tags: ['picture', `ending-${i + 1}`],
      });
    await kit.entity('Shade', {
      Transform2D: { position: [0, 142], scale: [WIDTH / 8, 6] },
      SpriteRenderer: { atlas: 'black', ...onScreen, layer: 80, tint: '#ffffffb0' },
    });
    await kit.text('Which', [WIDTH / 2, 152], 'Ending {number} of 3', { ...middle, tint: '#ffc873' });
    await kit.text('Name of the ending', [WIDTH / 2, 172], '{ending}', middle, 2);
    await kit.text('Go on', [WIDTH / 2, 212], 'Tap to go back to the title', { ...middle, visible: false });
    await kit.entity('Ending script', { Transform2D: {}, Script: { script: 'ending-script', props: { wait: 1.5, opens: 'main' } } });
    await curtain();

    const evening = { music: 'calm', ambience: 'night' };
    await kit.sounds(['confirm', 'magic', 'talk-high', 'talk-low', 'calm', 'night'], { main: evening, story: evening, ending: evening });
    await kit.call('dialogue.setCharacter', { id: 'juna', voice: 'talk-high' });
    await kit.call('dialogue.setCharacter', { id: 'bram', voice: 'talk-low' });
  },
};
