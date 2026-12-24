/**
 * Makes the pictures of the "New project" dialog: every game that is offered there plays one of its saved games in Chrome, and what it
 * shows at a chosen moment is kept in `editor/gallery/<id>.png`. Needs `pnpm build:demo`.
 *
 *   node tools/src/make-gallery.ts [id…]
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { ImageData8, ReplayFile } from '@retro32/runtime';
import { presentLayout } from '../../renderer/src/shared/layout.ts';
import { encodePng } from '../../runtime/src/png-write.ts';
import { root } from './runtime-build.ts';
import { shoot } from './templates/shots.ts';

interface Moment {
  /** One of the saved games in the project. */
  replay: string;
  /** The picture is taken after this step of it. */
  step: number;
  /** Which part is kept of a picture that has another shape than a card: 0 is its left or top edge, 1 its right or bottom one. */
  from?: number;
}

/** The moment of each game that says best what it is. */
const MOMENTS: Readonly<Record<string, Moment>> = {
  'fox-dash': { replay: 'half-a-kilometre', step: 2744, from: 0 },
  'tin-garden': { replay: 'both-gardens', step: 1690, from: 1 },
  'moon-under-the-hill': { replay: 'the-moon-is-back', step: 310, from: 1 },
  'where-the-wind-sleeps': { replay: 'all-of-them', step: 1280, from: 0.5 },
  'treasure-trail': { replay: 'to-the-treasure', step: 2120, from: 1 },
  'lantern-night': { replay: 'a-warm-coat', step: 440, from: 0.8 },
  'coin-run': { replay: 'clear', step: 150 },
  'star-catcher': { replay: 'win', step: 400 },
  'gem-garden': { replay: 'clear', step: 200 },
  'crystal-rush': { replay: 'win', step: 200 },
};

/** A card is drawn at half this size, so that its picture is sharp on a screen with twice as many pixels, too. */
const [WIDTH, HEIGHT] = [512, 384];

interface Shown {
  settings: { render2d?: { virtualWidth?: number; virtualHeight?: number; displayAspect?: 'square' | [number, number]; scaling?: string } };
}

/** What the game drew without the black around it, cut to the shape of a card. */
function card(shot: ImageData8, { settings: { render2d = {} } }: Shown, from = 0.5): ImageData8 {
  const { virtualWidth: vw = 320, virtualHeight: vh = 240, displayAspect = 'square', scaling } = render2d;
  const at = presentLayout(shot.width, shot.height, vw, vh, displayAspect === 'square' ? [vw, vh] : displayAspect, scaling === 'fit');
  const scale = Math.max(WIDTH / at.width, HEIGHT / at.height);
  const left = at.x + (at.width - WIDTH / scale) * from;
  const top = at.y + (at.height - HEIGHT / scale) * from;
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const pixel = (Math.floor(top + (y + 0.5) / scale) * shot.width + Math.floor(left + (x + 0.5) / scale)) * 4;
      data.set(shot.data.subarray(pixel, pixel + 4), (y * WIDTH + x) * 4);
    }
  return { width: WIDTH, height: HEIGHT, data } as ImageData8;
}

const wanted = process.argv.slice(2);
mkdirSync(`${root}editor/gallery`, { recursive: true });
for (const [id, { replay, step, from }] of Object.entries(MOMENTS)) {
  if (wanted.length > 0 && !wanted.includes(id)) continue;
  const read = (path: string): unknown => JSON.parse(readFileSync(`${root}examples/${id}/${path}`, 'utf8'));
  const shot = (await shoot(id, read(`replays/${replay}.json`) as ReplayFile, [step])).get(step);
  if (!shot) throw new Error(`${id}: the saved game "${replay}" has no step ${step}`);
  const png = encodePng(card(shot, read('project.json') as Shown, from));
  writeFileSync(`${root}editor/gallery/${id}.png`, png);
  console.log(`${id}: ${replay}, step ${step}, ${png.length} bytes`);
}
