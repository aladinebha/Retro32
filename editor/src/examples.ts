/** What the "New project" dialog offers: three empty templates and copies of the sample games. */
import { fileKind } from '@retro32/commands';
import { PROJECT_FILE } from './storage/backend.ts';

export type Kind = '2d' | '3d' | 'hybrid';

export const TEMPLATES: readonly { kind: Kind; title: string; blurb: string }[] = [
  { kind: '2d', title: 'Empty 2D game', blurb: 'Sprites, tiles and a camera, in a pixel-perfect virtual screen.' },
  { kind: '3d', title: 'Empty 3D game', blurb: 'Meshes and a light, drawn the way early 3D consoles did.' },
  { kind: 'hybrid', title: 'Empty 2D + 3D game', blurb: '3D scenes with 2D sprites on top, for menus and effects.' },
];

export const EXAMPLE_INFO: readonly { id: string; title: string; kind: Kind; blurb: string }[] = [
  {
    id: 'fox-dash',
    title: 'Fox Dash',
    kind: '2d',
    blurb: 'An endless runner: a fox runs through a forest that never ends. One tap jumps, two make a somersault.',
  },
  {
    id: 'treasure-trail',
    title: 'Treasure Trail',
    kind: '2d',
    blurb: 'A board game for one to four: roll the die, draw cards, and be the first at the treasure. The computer plays the others.',
  },
  {
    id: 'lantern-night',
    title: 'Lantern Night',
    kind: '2d',
    blurb: 'A visual novel: one night in a small town, two people with a secret, choices, and three endings. The story is plain text.',
  },
  { id: 'coin-run', title: 'Coin Run', kind: '2d', blurb: 'A small platformer: collect the coins, do not fall.' },
  { id: 'star-catcher', title: 'Star Catcher', kind: '2d', blurb: 'Catch falling stars with a basket before time runs out.' },
  { id: 'gem-garden', title: 'Gem Garden', kind: '3d', blurb: 'Walk a 3D garden and collect the gems.' },
  { id: 'crystal-rush', title: 'Crystal Rush', kind: '3d', blurb: 'Collect every crystal while a sentinel patrols the floor.' },
];

/** A sample project as the build writes it to `examples/<id>.json`. */
export interface ExampleBundle {
  id: string;
  name: string;
  kind: Kind;
  files: Map<string, string>;
}

/** Checks a downloaded sample: it is the build's own output, but the page does not trust a file's shape because of where it came from. */
export function parseExample(value: unknown): ExampleBundle {
  const v = value as { id?: unknown; name?: unknown; kind?: unknown; files?: unknown } | null;
  if (typeof v !== 'object' || v === null || typeof v.id !== 'string' || typeof v.name !== 'string')
    throw new Error('the sample project file is not what the editor expects');
  if (v.kind !== '2d' && v.kind !== '3d' && v.kind !== 'hybrid') throw new Error('the sample project has an unknown kind');
  if (typeof v.files !== 'object' || v.files === null || Array.isArray(v.files)) throw new Error('the sample project has no files');
  const files = new Map<string, string>();
  for (const [path, text] of Object.entries(v.files)) {
    if (typeof text !== 'string') throw new Error(`the sample project's file ${path} is not text`);
    if (path !== PROJECT_FILE && fileKind(path) === undefined) throw new Error(`the sample project holds a file a project may not have: ${path}`);
    files.set(path, text);
  }
  if (!files.has(PROJECT_FILE)) throw new Error('the sample project has no project.json');
  return { id: v.id, name: v.name, kind: v.kind, files };
}

export async function fetchExample(id: string, fetcher: typeof fetch = fetch): Promise<ExampleBundle> {
  if (!EXAMPLE_INFO.some((e) => e.id === id)) throw new Error(`there is no sample project "${id}"`);
  const res = await fetcher(`./examples/${id}.json`);
  if (!res.ok) throw new Error(`the sample project could not be loaded (${res.status})`);
  return parseExample(await res.json());
}
