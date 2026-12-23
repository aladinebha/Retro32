/**
 * `builtin:letters`: a small pixel font of our own with lower case, accents, digits, punctuation and a few signs that games need (arrows, a heart,
 * a star). White, so that a text's tint colours it. Every character is as wide as its picture.
 *
 * A cell has 12 rows. A capital stands on rows 3 to 9; the three rows above are for its accent, the two below for what hangs under the line.
 */
import type { ImageData8 } from '@retro32/renderer/resources';

/** Rows of a cell above the top of a capital. */
const ABOVE = 3;
const CELL = [7, 12] as const;
const COLUMNS = 16;

/** Pictures side by side, one for each character of the first string; row 0 is the top of a capital. */
const DRAWN: readonly (readonly [chars: string, rows: string])[] = [
  [
    'ABCDEFGHIJKLM',
    `
.###. ####. .###. ###.. ##### ##### .###. #...# ### ..### #...# #.... #...#
#...# #...# #...# #..#. #.... #.... #...# #...# .#. ...#. #..#. #.... ##.##
#...# #...# #.... #...# #.... #.... #.... #...# .#. ...#. #.#.. #.... #.#.#
#...# ####. #.... #...# ####. ####. #.### ##### .#. ...#. ##... #.... #.#.#
##### #...# #.... #...# #.... #.... #...# #...# .#. ...#. #.#.. #.... #...#
#...# #...# #...# #..#. #.... #.... #...# #...# .#. #..#. #..#. #.... #...#
#...# ####. .###. ###.. ##### #.... .#### #...# ### .##.. #...# ##### #...#`,
  ],
  [
    'NOPQRSTUVWXYZ',
    `
#...# .###. ####. .###. ####. .#### ##### #...# #...# #...# #...# #...# #####
#...# #...# #...# #...# #...# #.... ..#.. #...# #...# #...# #...# #...# ....#
##..# #...# #...# #...# #...# #.... ..#.. #...# #...# #...# .#.#. #...# ...#.
#.#.# #...# ####. #...# ####. .###. ..#.. #...# #...# #.#.# ..#.. .#.#. ..#..
#..## #...# #.... #.#.# #.#.. ....# ..#.. #...# #...# #.#.# .#.#. ..#.. .#...
#...# #...# #.... #..#. #..#. ....# ..#.. #...# .#.#. #.#.# #...# ..#.. #....
#...# .###. #.... .##.# #...# ####. ..#.. .###. ..#.. .#.#. #...# ..#.. #####`,
  ],
  [
    'abcdefghijklm',
    `
.... #... .... ...# .... .## .... #... # .# #... #. .....
.... #... .... ...# .... #.. .... #... . .. #... #. .....
.##. ###. .### .### .##. ### .### ###. # .# #..# #. ####.
...# #..# #... #..# #..# #.. #..# #..# # .# #.#. #. #.#.#
.### #..# #... #..# #### #.. #..# #..# # .# ##.. #. #.#.#
#..# #..# #... #..# #... #.. #..# #..# # .# #.#. #. #.#.#
.### ###. .### .### .### #.. .### #..# # .# #..# .# #.#.#
.... .... .... .... .... ... ...# .... . .# .... .. .....
.... .... .... .... .... ... .##. .... . #. .... .. .....`,
  ],
  [
    'nopqrstuvwxyz',
    `
.... .... .... .... ... .... .#. .... ..... ..... ..... .... ....
.... .... .... .... ... .... .#. .... ..... ..... ..... .... ....
###. .##. ###. .### #.# .### ### #..# #...# #...# #...# #..# ####
#..# #..# #..# #..# ##. #... .#. #..# #...# #.#.# .#.#. #..# ...#
#..# #..# #..# #..# #.. .##. .#. #..# #...# #.#.# ..#.. #..# .##.
#..# #..# #..# #..# #.. ...# .#. #..# .#.#. #.#.# .#.#. #..# #...
#..# .##. ###. .### #.. ###. .## .### ..#.. .#.#. #...# .### ####
.... .... #... ...# ... .... ... .... ..... ..... ..... ...# ....
.... .... #... ...# ... .... ... .... ..... ..... ..... .##. ....`,
  ],
  [
    '0123456789',
    `
.###. ..#.. .###. ##### ...#. ##### ..##. ##### .###. .###.
#...# .##.. #...# ...#. ..##. #.... .#... ....# #...# #...#
#..## ..#.. ....# ..#.. .#.#. ####. #.... ...#. #...# #...#
#.#.# ..#.. ...#. ...#. #..#. ....# ####. ..#.. .###. .####
##..# ..#.. ..#.. ....# ##### ....# #...# .#... #...# ....#
#...# ..#.. .#... #...# ...#. #...# #...# .#... #...# ...#.
.###. .###. ##### .###. ...#. .###. .###. .#... .###. .##..`,
  ],
  [
    '!"#$%&\'()*+,-./',
    `
# #.# .#.#. ..#.. ##... .##.. # .# #. ..... ..... .. ... . ...#
# #.# .#.#. .#### ##..# #..#. # #. .# ..#.. ..#.. .. ... . ...#
# ... ##### #.#.. ...#. #.#.. . #. .# #.#.# ..#.. .. ... . ..#.
# ... .#.#. .###. ..#.. .#... . #. .# .###. ##### .. ### . ..#.
# ... ##### ..#.# .#... #.#.# . #. .# #.#.# ..#.. .. ... . .#..
. ... .#.#. ####. #..## #..#. . #. .# ..#.. ..#.. .. ... . .#..
# ... .#.#. ..#.. ...## .##.# . .# #. ..... ..... .# ... # #...
. ... ..... ..... ..... ..... . .. .. ..... ..... #. ... . ....`,
  ],
  [
    ':;<=>?@[\\]^_`{|}~',
    `
. .. ...# .... #... .###. .###. ## #... ## .#. .... #. .## # ##. .....
. .. ..#. .... .#.. #...# #...# #. #... .# #.# .... .# .#. # .#. .....
. .. .#.. #### ..#. ....# #.### #. .#.. .# ... .... .. .#. # .#. .....
# .# #... .... ...# ...#. #.#.# #. .#.. .# ... .... .. #.. # ..# .#..#
. .. .#.. #### ..#. ..#.. #.### #. ..#. .# ... .... .. .#. # .#. #.##.
. .. ..#. .... .#.. ..... #.... #. ..#. .# ... .... .. .#. # .#. .....
# .# ...# .... #... ..#.. .###. ## ...# ## ... .... .. .## # ##. .....
. #. .... .... .... ..... ..... .. .... .. ... #### .. ... # ... .....`,
  ],
  [
    '¡¿«»°€£©×÷·•–—…',
    `
. ..... ..... ..... .#. ..### ..##. ..###.. ... ..... . ... ..... ....... .....
. ..... ..... ..... #.# .#... .#..# .#...#. ... ..#.. . ... ..... ....... .....
# ..#.. ..#.# #.#.. .#. ####. .#... #..##.# ... ..... . ### ..... ....... .....
. ..... .#.#. .#.#. ... .#... ####. #.#...# #.# ##### # ### ##### ####### .....
# ..#.. #.#.. ..#.# ... ####. .#... #..##.# .#. ..... . ### ..... ....... .....
# .#... .#.#. .#.#. ... .#... .#... .#...#. #.# ..#.. . ... ..... ....... .....
# #.... ..#.# #.#.. ... ..### ##### ..###.. ... ..... . ... ..... ....... #.#.#
# #...# ..... ..... ... ..... ..... ....... ... ..... . ... ..... ....... .....
# .###. ..... ..... ... ..... ..... ....... ... ..... . ... ..... ....... .....`,
  ],
  [
    '‘’‚“”„ªº',
    `
.# .# .. .#..# .#..# ..... .## .#.
#. .# .. #..#. .#..# ..... #.# #.#
#. #. .. #..#. #..#. ..... .## .#.
.. .. .. ..... ..... ..... ... ...
.. .. .. ..... ..... ..... ### ###
.. .. .. ..... ..... ..... ... ...
.. .. .# ..... ..... .#..# ... ...
.. .. .# ..... ..... .#..# ... ...
.. .. #. ..... ..... #..#. ... ...`,
  ],
  [
    '←→↑↓▶◀▲▼♥★♪✓',
    `
...... ...... ..#.. ..#.. #... ...# ....... ....... ....... ...#... ..#.. ......
..#... ...#.. .###. ..#.. ##.. ..## ....... ....... .##.##. ...#... ..##. .....#
.#.... ....#. #.#.# ..#.. ###. .### ...#... ####### ####### ####### ..#.# ....#.
###### ###### ..#.. ..#.. #### #### ..###.. .#####. ####### .#####. ..#.. #..#..
.#.... ....#. ..#.. #.#.# ###. .### .#####. ..###.. .#####. ..###.. .##.. #.#...
..#... ...#.. ..#.. .###. ##.. ..## ####### ...#... ..###.. .##.##. ###.. .#....
...... ...... ..#.. ..#.. #... ...# ....... ....... ...#... .#...#. .#... ......`,
  ],
  [
    'ÆÐØÞßæðøþŁłŒœıĐđďť',
    `
.###### ###.. .###. #.... .##. ....... .#.# ..... #... #.... #. .###### ....... . ###.. ..#. ...#.# .#..#
#..#... #..#. #..## ####. #..# ....... ..#. ..... #... #.... #. #..#... ....... . #..#. .### ...#.# .#..#
#..#... #...# #..## #...# #..# .##.##. .#.# .###. ###. #.#.. ## #..#... .##.##. # #...# ..#. .###.. ###..
####### ###.# #.#.# #...# #.#. ...#..# ...# #..## #..# ##... #. #..#### #..#..# # ###.# .### #..#.. .#...
#..#... #...# ##..# ####. #..# .###### .### #.#.# #..# #.... ## #..#... #..#### # #...# #.#. #..#.. .#...
#..#... #..#. ##..# #.... #..# #..#... #..# ##..# #..# #.... #. #..#... #..#... # #..#. #.#. #..#.. .#...
#..#### ###.. .###. #.... #.#. .##.### .##. .###. ###. ##### .# .###### .##.### # ###.. .### .###.. .##..
....... ..... ..... ..... .... ....... .... ..... #... ..... .. ....... ....... . ..... .... ...... .....
....... ..... ..... ..... .... ....... .... ..... #... ..... .. ....... ....... . ..... .... ...... .....`,
  ],
];

/** Accents. Their last row is one row above a letter; a `below` one starts on the row under the line. */
const MARKS = {
  grave: ['#.', '.#'],
  acute: ['.#', '#.'],
  circumflex: ['.#.', '#.#'],
  tilde: ['.#.#', '#.#.'],
  dots: ['#.#'],
  ring: ['.#.', '#.#', '.#.'],
  caron: ['#.#', '.#.'],
  breve: ['#..#', '.##.'],
  double: ['#.#', '#.#'],
  dot: ['#'],
} as const;
const HOOKS = { cedilla: ['.#', '#.'], ogonek: ['#.', '.#'], comma: ['#', '#'] } as const;

/** Letters that are another letter with an accent: the accent, then pairs of the letter that is made and the one it is made from. */
const MADE: readonly (readonly [mark: keyof typeof MARKS | keyof typeof HOOKS, pairs: string])[] = [
  ['grave', 'ÀAÈEÌIÒOÙUàaèeìıòoùu'],
  ['acute', 'ÁAÉEÍIÓOÚUÝYáaéeíıóoúuýyĆCćcŃNńnŚSśsŹZźz'],
  ['circumflex', 'ÂAÊEÎIÔOÛUâaêeîıôoûu'],
  ['tilde', 'ÃAÑNÕOãañnõo'],
  ['dots', 'ÄAËEÏIÖOÜUäaëeïıöoüuÿy'],
  ['ring', 'ÅAåaŮUůu'],
  ['cedilla', 'ÇCçcŞSşs'],
  ['ogonek', 'ĄAąaĘEęe'],
  ['caron', 'ČCčcĎDĚEěeŇNňnŘRřrŠSšsŤTŽZžz'],
  ['breve', 'ĞGğg'],
  ['double', 'ŐOőoŰUűu'],
  ['dot', 'İIŻZżz'],
  ['comma', 'ȘSșsȚTțt'],
];

type Picture = { width: number; pixels: [x: number, y: number][] };

function pictures(): Map<string, Picture> {
  const out = new Map<string, Picture>([[' ', { width: 3, pixels: [] }]]);
  for (const [chars, text] of DRAWN) {
    const rows = text.trim().split('\n');
    const columns = rows.map((r) => r.split(' '));
    [...chars].forEach((c, i) => {
      const pixels: [number, number][] = [];
      columns.forEach((cells, y) => {
        [...(cells[i] ?? '')].forEach((p, x) => {
          if (p === '#') pixels.push([x, y]);
        });
      });
      out.set(c, { width: columns[0]?.[i]?.length ?? 0, pixels });
    });
  }
  for (const [name, pairs] of MADE) {
    const list = [...pairs];
    for (let i = 0; i < list.length; i += 2) {
      const [made, from] = [list[i] as string, list[i + 1] as string];
      const base = out.get(from);
      if (!base) throw new Error(`no letter "${from}" to make "${made}" from`);
      const hook = Object.hasOwn(HOOKS, name);
      const rows: readonly string[] = hook ? HOOKS[name as keyof typeof HOOKS] : MARKS[name as keyof typeof MARKS];
      const wide = rows[0]?.length ?? 0;
      const top = Math.min(...base.pixels.map((p) => p[1]));
      const width = Math.max(base.width, wide);
      const inset = Math.floor((width - base.width) / 2);
      // An ogonek hangs from the right leg of a letter, everything else from its middle.
      const left = name === 'ogonek' ? width - wide : Math.floor((width - wide + (name === 'acute' || name === 'cedilla' ? 1 : 0)) / 2);
      // One clear row between a letter and its accent, except where the cell has no room for it (a ring on a capital).
      const y0 = hook ? 7 : Math.max(-ABOVE, top - 1 - rows.length);
      const pixels: [number, number][] = base.pixels.map(([x, y]) => [x + inset, y]);
      rows.forEach((row, y) => {
        [...row].forEach((p, x) => {
          if (p === '#') pixels.push([x + Math.min(left, width - wide), y + y0]);
        });
      });
      out.set(made, { width, pixels });
    }
  }
  return out;
}

const PICTURES = pictures();
/**
 * The characters in frame order: by their codes, so that those of ASCII come first. A project keeps its own copy of this order (in the `font` of its
 * asset), so it must never change: a character that is drawn later goes behind the others.
 */
const CHARS = [...PICTURES.keys()].sort((a, b) => (a.codePointAt(0) as number) - (b.codePointAt(0) as number));

/** How the picture is cut, and which characters its frames show: what an atlas asset for it holds. */
export const LETTERS_GRID = { cell: CELL, columns: COLUMNS, frames: CHARS.length } as const;
export const LETTERS_FONT = {
  chars: CHARS.join(''),
  widths: CHARS.map((c) => (PICTURES.get(c) as Picture).width),
  spacing: 1,
  lineHeight: 12,
};

export function lettersAtlas(): ImageData8 {
  const [w, h] = CELL;
  const [width, height] = [COLUMNS * w, Math.ceil(CHARS.length / COLUMNS) * h];
  const data = new Uint8Array(width * height * 4);
  CHARS.forEach((c, i) => {
    const [x0, y0] = [(i % COLUMNS) * w, Math.floor(i / COLUMNS) * h + ABOVE];
    for (const [x, y] of (PICTURES.get(c) as Picture).pixels) {
      const at = ((y0 + y) * width + x0 + x) * 4;
      data.fill(255, at, at + 4);
    }
  });
  return { width, height, data };
}
