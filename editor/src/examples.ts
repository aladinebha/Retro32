/** What the "New project" dialog offers: games to start from, with what to change in them first, and three empty projects. */

import type { JsonObject } from '@retro32/commands';
import { type FileContent, fileKind, holdsBytes } from '@retro32/commands/files';
import { PROJECT_FILE } from '@retro32/project/layout';
import { bytesOfBase64 } from '@retro32/runtime/base64';
import type { Place } from './first-steps.ts';

export type Kind = '2d' | '3d' | 'hybrid';

export const TEMPLATES: readonly { kind: Kind; title: string; blurb: string }[] = [
  { kind: '2d', title: 'Empty 2D game', blurb: 'Sprites, tiles and a camera, in a pixel-perfect virtual screen.' },
  { kind: '3d', title: 'Empty 3D game', blurb: 'Meshes and a light, drawn the way early 3D consoles did.' },
  { kind: 'hybrid', title: 'Empty 2D + 3D game', blurb: '3D scenes with 2D sprites on top, for menus and effects.' },
];

/** Something small to change first, with a button that goes to where it is done. */
export interface FirstStep {
  title: string;
  /** What happens then, or how it is done. */
  text: string;
  go: Place;
}

export interface ExampleInfo {
  id: string;
  title: string;
  kind: Kind;
  /** What sort of game it is, in a word or two. */
  genre: string;
  blurb: string;
  steps: readonly FirstStep[];
}

export const EXAMPLE_INFO: readonly ExampleInfo[] = [
  {
    id: 'fox-dash',
    title: 'Fox Dash',
    kind: '2d',
    genre: 'Endless runner',
    blurb: 'A fox runs through a forest that never ends. One tap jumps, two make a somersault.',
    steps: [
      {
        title: 'More hearts',
        text: 'The fox may stumble this often before a run is over. Type another number and press Play.',
        go: { entity: 'Fox', field: 'Script.props.hearts' },
      },
      {
        title: 'A faster fox',
        text: 'How fast a run begins. The forest is built for the speed: a faster fox gets longer gaps.',
        go: { entity: 'Fox', field: 'Script.props.startSpeed' },
      },
      {
        title: 'Another forest',
        text: 'How often there is a gap; below it are the rocks, the steps and the crows. 0 is never.',
        go: { entity: 'Ground', field: 'Script.props.gaps' },
      },
      {
        title: 'Your own hero',
        text: 'These are the pictures of the fox. Draw over one of them, or replace the whole sheet with yours.',
        go: { sheet: 'fox' },
      },
    ],
  },
  {
    id: 'tin-garden',
    title: 'Tin Garden',
    kind: '2d',
    genre: 'Platformer',
    blurb: 'A robot that is a watering can brings two dry gardens back to life, flower by flower. Mind the beetles.',
    steps: [
      {
        title: 'Higher jumps',
        text: 'How fast the robot leaves the ground. With 470 it gets onto the high wall without the mushroom.',
        go: { entity: 'Robot', field: 'CharacterController2D.jumpSpeed' },
      },
      {
        title: 'Flowers and beetles',
        text: 'Paint a sign where you want a flower, a beetle, a mushroom or a fountain. When the game starts, the real ones come there.',
        go: { paint: 'Things' },
      },
      {
        title: 'Another garden',
        text: 'Paint the ground, pipes, bricks and thorns. Dry tiles are in the first row; water makes them those of the second.',
        go: { paint: 'Garden' },
      },
      {
        title: 'More hearts',
        text: 'How often the robot may be hurt before it has to go back to the last fountain.',
        go: { entity: 'Robot', field: 'Script.props.hearts' },
      },
    ],
  },
  {
    id: 'moon-under-the-hill',
    title: 'Moon Under the Hill',
    kind: '2d',
    genre: 'Adventure',
    blurb: 'The moon has fallen into the hill. A mouse with a needle for a sword gets it back from the king of the slimes.',
    steps: [
      {
        title: 'What the toad says',
        text: 'Everybody here speaks plain text. Change a line, or give the mouse another answer: a line that begins with "-".',
        go: { dialogue: 'island' },
      },
      {
        title: 'Slimes and lanterns',
        text: 'Paint a sign where you want a slime, a lantern or a firefly. When the game starts, the real ones come there.',
        go: { paint: 'Things' },
      },
      {
        title: 'Two endings',
        text: 'In one of them the toad sings. The map of the story says what that takes: make it 5 slimes instead of 12.',
        go: { part: 'quiet-nights' },
      },
      {
        title: 'A weaker king',
        text: 'How many hits the king of the slimes takes. How fast it jumps and how long it rests is below it.',
        go: { entity: 'King', field: 'Script.props.hearts', scene: 'cave' },
      },
    ],
  },
  {
    id: 'where-the-wind-sleeps',
    title: 'Where the Wind Sleeps',
    kind: 'hybrid',
    genre: '3D explorer',
    blurb: 'An island in the fog. Little breezes hide on it, and carry you up the hill to somebody very large who is asleep.',
    steps: [
      {
        title: 'Higher jumps',
        text: 'How many metres the hero jumps before a breeze is found. With 3 the whole island is open from the start.',
        go: { entity: 'Hero', field: 'Script.props.jump' },
      },
      {
        title: 'Less fog',
        text: 'How many metres one can see at the beginning. How many more each breeze gives is below it.',
        go: { entity: 'Sun', field: 'Script.props.see' },
      },
      {
        title: 'Another hiding place',
        text: 'A breeze hides here. Drag it to another place, or press Duplicate and drag the copy: the game counts them by itself.',
        go: { show: 'Breeze 1' },
      },
      {
        title: 'Your own dance',
        text: 'This is what the hero does when a breeze is found. Drag an arm in the scene: that is its pose at this moment.',
        go: { pose: 'Hero', clip: 'cheer' },
      },
    ],
  },
  {
    id: 'treasure-trail',
    title: 'Treasure Trail',
    kind: '2d',
    genre: 'Board game',
    blurb: 'For one to four: roll the die, draw cards, and be the first at the treasure. The computer plays the others.',
    steps: [
      {
        title: 'A card of your own',
        text: 'Every passage is a card. "[set steps 3]" sends a pawn on, -3 sends it back. Change the words of one.',
        go: { dialogue: 'cards' },
      },
      {
        title: 'Another way',
        text: 'Paint the squares where you want them. The pawns follow them from the start to the treasure.',
        go: { paint: 'Board' },
      },
      {
        title: 'Who plays',
        text: 'How many play in all. The computer plays for those who are not there.',
        go: { entity: 'Game', field: 'Script.props.seats' },
      },
      {
        title: 'Wilder squares',
        text: 'How far a green square sends a pawn on. The red ones are below it.',
        go: { entity: 'Game', field: 'Script.props.forward' },
      },
    ],
  },
  {
    id: 'lantern-night',
    title: 'Lantern Night',
    kind: '2d',
    genre: 'Visual novel',
    blurb: 'One night in a small town, two people with a secret, choices, and three endings.',
    steps: [
      {
        title: 'Another story',
        text: 'All of it is plain text. Change a line and press "Play from here".',
        go: { dialogue: 'lantern-night' },
      },
      { title: 'Other names', text: 'Give Juna another name or colour: every line that she says changes with it.', go: { character: 'juna' } },
      {
        title: 'Another place',
        text: 'This is the street of lanterns. Replace the picture with one of yours, a photograph too.',
        go: { sheet: 'street' },
      },
      { title: 'Your own title', text: 'Type another title. The word below it is an entity of its own.', go: { entity: 'Title', field: 'Text2D.text' } },
    ],
  },
  {
    id: 'coin-run',
    title: 'Coin Run',
    kind: '2d',
    genre: 'Tiny platformer',
    blurb: 'Collect the coins, do not fall. As small as a game can be.',
    steps: [
      { title: 'Higher jumps', text: 'How fast the hero leaves the ground.', go: { entity: 'Player', field: 'CharacterController2D.jumpSpeed' } },
      { title: 'A faster hero', text: 'How fast the hero runs, in pixels per second.', go: { entity: 'Player', field: 'CharacterController2D.speed' } },
    ],
  },
  {
    id: 'star-catcher',
    title: 'Star Catcher',
    kind: '2d',
    genre: 'Arcade',
    blurb: 'Catch falling stars with a basket before time runs out.',
    steps: [
      {
        title: 'More stars',
        text: 'Steps between two stars; a second has 60. A smaller number makes it rain.',
        go: { entity: 'Director', field: 'Script.props.interval' },
      },
      { title: 'A faster catcher', text: 'How fast the one with the basket runs.', go: { entity: 'Player', field: 'Script.props.speed' } },
    ],
  },
  {
    id: 'gem-garden',
    title: 'Gem Garden',
    kind: '3d',
    genre: '3D garden',
    blurb: 'Walk through a small 3D garden and collect the gems.',
    steps: [
      { title: 'Higher jumps', text: 'How fast the hero leaves the ground.', go: { entity: 'Player', field: 'CharacterController3D.jumpSpeed' } },
      { title: 'A faster walk', text: 'How fast the hero walks.', go: { entity: 'Player', field: 'CharacterController3D.speed' } },
    ],
  },
  {
    id: 'crystal-rush',
    title: 'Crystal Rush',
    kind: '3d',
    genre: '3D chase',
    blurb: 'Collect every crystal while a sentinel patrols the floor.',
    steps: [
      { title: 'More time', text: 'Seconds until the rush is over.', go: { entity: 'Director', field: 'Script.props.seconds' } },
      { title: 'A wider patrol', text: 'How far the sentinel walks to each side.', go: { entity: 'Sentinel', field: 'Script.props.range' } },
    ],
  },
];

/** A sample project as the build writes it to `examples/<id>.json`: its `project.json`, its text files, and its pictures and sounds as base64 text. */
export interface ExampleBundle {
  id: string;
  name: string;
  kind: Kind;
  project: JsonObject;
  files: Map<string, FileContent>;
}

/** Checks a downloaded sample: it is the build's own output, but the page does not trust a file's shape because of where it came from. */
export function parseExample(value: unknown): ExampleBundle {
  const v = value as { id?: unknown; name?: unknown; kind?: unknown; files?: unknown } | null;
  if (typeof v !== 'object' || v === null || typeof v.id !== 'string' || typeof v.name !== 'string')
    throw new Error('the sample project file is not what the editor expects');
  if (v.kind !== '2d' && v.kind !== '3d' && v.kind !== 'hybrid') throw new Error('the sample project has an unknown kind');
  if (typeof v.files !== 'object' || v.files === null || Array.isArray(v.files)) throw new Error('the sample project has no files');
  const files = new Map<string, FileContent>();
  let project: JsonObject | undefined;
  for (const [path, text] of Object.entries(v.files)) {
    if (typeof text !== 'string') throw new Error(`the sample project's file ${path} is not text`);
    if (path === PROJECT_FILE) project = JSON.parse(text) as JsonObject;
    else {
      const kind = fileKind(path);
      if (kind === undefined) throw new Error(`the sample project holds a file a project may not have: ${path}`);
      const content = holdsBytes(kind) ? bytesOfBase64(text) : text;
      if (content === undefined) throw new Error(`the sample project's file ${path} is not base64 text`);
      files.set(path, content);
    }
  }
  if (!project) throw new Error('the sample project has no project.json');
  return { id: v.id, name: v.name, kind: v.kind, project, files };
}

/** The same project with a name of its own; without one it keeps the name of the sample. */
export function named(bundle: ExampleBundle, name: string): ExampleBundle {
  const title = name.trim().slice(0, 128);
  return title === '' || title === bundle.name ? bundle : { ...bundle, name: title, project: { ...bundle.project, name: title } };
}

export async function fetchExample(id: string, fetcher: typeof fetch = fetch): Promise<ExampleBundle> {
  if (!EXAMPLE_INFO.some((e) => e.id === id)) throw new Error(`there is no sample project "${id}"`);
  const res = await fetcher(`./examples/${id}.json`);
  if (!res.ok) throw new Error(`the sample project could not be loaded (${res.status})`);
  return parseExample(await res.json());
}
