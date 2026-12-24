/**
 * The pictures of "Where the Wind Sleeps". Those that lie on blocks are pale and have hardly any colour of their own: the blocks give them one, so the same
 * speckles are sand, grass and rock. All of them go on without a seam at their edges.
 */
import type { ImageData8 } from '@retro32/runtime';
import { type Colour, chance, colours, frames, grain, letters, mix, type Painter } from './art.ts';

const SIDE = 32;
const C = colours({
  white: '#ffffff',
  pale: '#e9edf0',
  light: '#f4f7f8',
  soft: '#dfe5e8',
  stone: '#ccd3d7',
  grey: '#c3cace',
  dark: '#a9b3ba',
  seam: '#7d868e',
  wood: '#d9c3a0',
  board: '#c2a67c',
  gap: '#7a6045',
  nail: '#5a4634',
  leaf: '#eaf2d8',
  shade: '#b9c99c',
  deep: '#8ea574',
  foam: '#ffffff',
  wave: '#d3e6ee',
  sea: '#b3d0dd',
  cloth: '#f4ead2',
  fold: '#dccdaa',
  night: '#101820',
  ink: '#22304a',
  body: '#f4fbff',
  blue: '#bfe0f2',
});

const picture = (paint: Painter, side = SIDE): ImageData8 => frames(side, side, [paint]);
/** The rest of a division, also of a number below zero. */
const around = (n: number, size: number): number => ((n % size) + size) % size;

/** Spots of some sizes that lie across the edges too. */
function spots(p: Parameters<Painter>[0], word: string, sizes: readonly (readonly [count: number, radius: number, c: Colour])[]): void {
  const roll = chance(word);
  for (const [count, radius, c] of sizes)
    for (let i = 0; i < count; i++) {
      const [x, y, r] = [roll() * p.width, roll() * p.height, radius * (0.6 + roll() * 0.8)];
      const reach = Math.ceil(r);
      for (let dy = -reach; dy <= reach; dy++)
        for (let dx = -reach; dx <= reach; dx++)
          if (dx * dx + dy * dy <= r * r) p.dot(around(Math.floor(x + dx), p.width), around(Math.floor(y + dy), p.height), c);
    }
}

/** Speckles for sand, grass and rock. */
export const groundPicture = (): ImageData8 =>
  picture((p) => {
    p.box(0, 0, SIDE, SIDE, C.pale);
    spots(p, 'ground', [
      [16, 3.2, C.soft],
      [10, 2.4, C.light],
      [22, 0.9, C.stone],
      [20, 0.8, C.light],
    ]);
  });

/** Boards beside each other, with nails and a dark gap. */
export const planksPicture = (): ImageData8 =>
  picture((p) => {
    const roll = chance('planks');
    for (let board = 0; board < 4; board++) {
      const y = board * 8;
      p.box(0, y, SIDE, 8, mix(C.wood, C.board, roll() * 0.7));
      for (let i = 0; i < 5; i++) p.box(Math.floor(roll() * SIDE), y + 1 + Math.floor(roll() * 6), 5 + Math.floor(roll() * 9), 1, C.board);
      p.box(0, y + 7, SIDE, 1, C.gap);
      const end = Math.floor(roll() * SIDE);
      p.box(end, y, 1, 7, C.gap);
      p.dot(around(end + 2, SIDE), y + 3, C.nail).dot(around(end - 2, SIDE), y + 3, C.nail);
    }
  });

/** A whitewashed wall of field stones. */
export const wallPicture = (): ImageData8 =>
  picture((p) => {
    const roll = chance('wall');
    p.box(0, 0, SIDE, SIDE, C.dark);
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < 4; i++) {
        const c = mix(C.white, C.grey, roll());
        const x = i * 8 + (row % 2) * 4;
        for (let dy = 0; dy < 7; dy++)
          for (let dx = 0; dx < 7; dx++) {
            const corner = (dx === 0 || dx === 6) && (dy === 0 || dy === 6);
            if (!corner) p.dot(around(x + dx, SIDE), row * 8 + dy, dy === 6 ? mix(c, C.dark, 0.5) : c);
          }
      }
  });

/** Shingles for a roof. */
export const shinglesPicture = (): ImageData8 =>
  picture((p) => {
    const roll = chance('shingles');
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < 4; i++) {
        const c = mix(C.white, C.dark, roll() * 0.55);
        const x = i * 8 + (row % 2) * 4;
        for (let dy = 0; dy < 8; dy++) for (let dx = 0; dx < 8; dx++) p.dot(around(x + dx, SIDE), row * 8 + dy, dx === 0 || dy === 7 ? C.seam : c);
      }
  });

/** Leaves for a tree: patches with a grain between them. */
export const leavesPicture = (): ImageData8 =>
  picture((p) => {
    p.box(0, 0, SIDE, SIDE, C.shade);
    spots(p, 'leaves', [
      [14, 3, C.deep],
      [22, 2.2, C.leaf],
      [26, 1, C.deep],
      [18, 0.8, C.white],
    ]);
  });

/** The sea: a few bright lines that are bent. */
export const waterPicture = (): ImageData8 =>
  picture((p) => {
    p.box(0, 0, SIDE, SIDE, C.sea);
    for (let line = 0; line < 4; line++)
      for (let x = 0; x < SIDE; x++) {
        const y = line * 8 + 3 + Math.round(1.7 * Math.sin((x / SIDE) * Math.PI * 4 + line * 2.1));
        const gone = Math.sin((x / SIDE) * Math.PI * 2 + line * 1.7);
        p.dot(x, around(y, SIDE), C.wave);
        if (gone > 0.2) p.dot(x, around(y - 1, SIDE), C.foam);
      }
  });

/** Cloth on a wooden grid, for the sails of the mill and of the boat. */
export const clothPicture = (): ImageData8 =>
  picture((p) => {
    p.box(0, 0, 16, 16, C.cloth).box(0, 7, 16, 1, C.fold).box(7, 0, 1, 16, C.fold);
    p.box(0, 0, 16, 1, C.gap).box(0, 0, 1, 16, C.gap);
  }, 16);

/** A round shadow with holes: 3D things are solid or not there at all, so it gets its softness from a pattern, as on old consoles. */
export const shadowPicture = (): ImageData8 =>
  picture((p) => {
    for (let y = 0; y < SIDE; y++)
      for (let x = 0; x < SIDE; x++) {
        const far = Math.hypot(x - 15.5, y - 15.5) / 15.5;
        if (1.25 * (1 - far * far) > grain(x, y)) p.dot(x, y, C.night);
      }
  });

/** The face of a breeze, for the corner of the picture. */
export const facePicture = (): ImageData8 =>
  frames(16, 16, [
    (p) =>
      letters(
        p,
        [
          '................',
          '..oo........oo..',
          '.owwo......owwo.',
          '.obwwo.oo.owwbo.',
          '..obwwowwowwbo..',
          '..oowwwwwwwwoo..',
          '.owwwwwwwwwwwwo.',
          '.owwwwwwwwwwwwo.',
          'owwwoowwwwoowwwo',
          'owwwoowwwwoowwwo',
          'owwwoowwwwoowwwo',
          'owwwwwwwwwwwwwwo',
          '.owwwwwoowwwwwo.',
          '.obwwwwwwwwwwbo.',
          '..oobbwwwwbboo..',
          '....oooooooo....',
        ],
        { o: C.ink, w: C.body, b: C.blue },
      ),
  ]);

/** Nothing but white, for the curtain. */
export const whitePicture = (): ImageData8 => frames(16, 16, [(p) => p.box(0, 0, 16, 16, C.white)]);
