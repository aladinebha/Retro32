/**
 * Checks of painting tile maps in a real browser (the `tiles` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A scripted
 * person makes a level: paints with the brush, the rectangle, the bucket, the eraser and the picker, with the mouse and with the keyboard alone, adds a
 * layer behind it, and plays the game, where a character stands on what was painted. A phone-sized run paints with a finger.
 */
import type { TileChunk } from '@retro32/commands';
import { tileReader } from '@retro32/commands';
import type { Browser } from 'puppeteer-core';
import { type Ed, entityNamed, openEditor, PHONE, type Pixels, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'painting tiles';
/** Colours of the engine's own tiles: the top of the grass, and the earth. */
const GRASS = [73, 199, 89] as const;
const EARTH = [146, 92, 54] as const;
type Pt = readonly [number, number];

interface TilemapJson {
  atlas: string;
  layer?: number;
  order?: number;
  solid?: boolean;
  chunks?: TileChunk[];
}
type Stored = SavedProject & { assets?: { id: string; frameData?: { frame: number; bounds?: number[] }[] }[] };

const mapNamed = (p: SavedProject | undefined, name: string): TilemapJson | undefined =>
  entityNamed(p, name)?.components.Tilemap2D as unknown as TilemapJson | undefined;

/** A part of a map as lines of text: a digit for each tile, a dot for an empty cell. */
function rows(p: SavedProject | undefined, name: string, [column, row, columns, count]: readonly [number, number, number, number]): string {
  const get = tileReader(mapNamed(p, name)?.chunks ?? []);
  return Array.from({ length: count }, (_, r) =>
    Array.from({ length: columns }, (_, c) => {
      const t = get(column + c, row + r);
      return t < 0 ? '.' : String(t);
    }).join(''),
  ).join('/');
}

/** How many tiles a saved map has, and how wide and high the part with tiles is; counted here, without the editor's own code for it. */
function countOf(p: SavedProject | undefined, name: string): { tiles: number; columns: number; rows: number } {
  const at = (mapNamed(p, name)?.chunks ?? []).flatMap((c) =>
    c.tiles.flatMap((t, i) => (t < 0 ? [] : [[c.at[0] * 16 + (i % 16), c.at[1] * 16 + Math.floor(i / 16)] as const])),
  );
  const span = (axis: 0 | 1): number => Math.max(...at.map((x) => x[axis])) - Math.min(...at.map((x) => x[axis])) + 1;
  return { tiles: at.length, columns: span(0), rows: span(1) };
}

async function openNew(browser: Browser, base: string, viewport?: typeof PHONE) {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, viewport ? { viewport } : {});
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  await ed.until(() => document.querySelector<HTMLElement>('.vp-area')?.dataset.drawn !== undefined);
  return { context, ed };
}

const startPainting = async (ed: Ed): Promise<void> => {
  await ed.click('.vp-bar button[aria-label="Paint tiles"]');
  await ed.wait('.tiles .tiles-canvas[data-drawn="yes"]');
  await ed.frames(4);
};
const tool = (ed: Ed, name: string): Promise<void> => ed.click(`.vp-bar button[aria-label="${name}"]`);
const chosenTool = (ed: Ed): Promise<string | null | undefined> =>
  ed.page.$eval('.vp-bar', (b) => b.querySelector('button.icon[aria-pressed="true"]')?.getAttribute('aria-label'));
const what = (ed: Ed): Promise<string> => ed.page.$eval('.tiles-what', (e) => e.textContent ?? '');

/** The middle of a cell of a map at 0, 0 with cells of 16 units, on the page. */
const cell = async (ed: Ed, column: number, row: number): Promise<Pt> => {
  const p = await ed.vpPoint(column * 16 + 8, row * 16 + 8);
  return [p.x, p.y];
};
/** The middle of a tile of the palette on the page. */
const tile = (ed: Ed, column: number, row = 0): Promise<Pt> =>
  ed.page.$eval(
    '.tiles-canvas',
    (c, x, y) => {
      const r = c.getBoundingClientRect();
      const [w, h] = ((c as HTMLElement).dataset.cell ?? '0,0').split(',').map(Number) as [number, number];
      const s = c.closest('.tiles-scroll') as HTMLElement;
      return [r.left + 2 + (x + 0.5) * w - s.scrollLeft, r.top + 2 + (y + 0.5) * h - s.scrollTop] as [number, number];
    },
    column,
    row,
  );

async function dragMouse(ed: Ed, from: Pt, to: Pt, options: { steps?: number; button?: 'left' | 'right'; hold?: boolean } = {}): Promise<void> {
  const { steps = 6, button = 'left' } = options;
  await ed.page.mouse.move(...from);
  await ed.page.mouse.down({ button });
  await ed.page.mouse.move(...to, { steps });
  if (!options.hold) await ed.page.mouse.up({ button });
  await ed.frames(3);
}
const paintDrag = async (ed: Ed, from: Pt, to: Pt, options: { steps?: number; button?: 'left' | 'right'; hold?: boolean } = {}): Promise<void> =>
  dragMouse(ed, await cell(ed, ...(from as [number, number])), await cell(ed, ...(to as [number, number])), options);

const near = (a: readonly number[], b: readonly number[], by = 14): boolean => a.every((v, i) => Math.abs(v - (b[i] as number)) <= by);

export async function tiles(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew(browser, base);
  const PART = [0, 0, 12, 14] as const;
  /** Waits until a part of the map is stored like this, and says what is there. */
  const map = async (want: string, part: readonly [number, number, number, number], name = 'Tile map'): Promise<string> => {
    const p = await ed.savedUntil((q) => rows(q, name, part) === want, 5000);
    return rows(p ?? (await ed.saved()), name, part);
  };

  // -- a new map ------------------------------------------------------------------------------------------------
  await startPainting(ed);
  const made = (await ed.savedUntil((p) => mapNamed(p, 'Tile map') !== undefined)) as Stored | undefined;
  report.check(
    A,
    'Paint tiles in a scene without a map makes one with the engine’s own tiles, of which grass and earth are solid',
    mapNamed(made, 'Tile map')?.atlas === 'tiles' && made?.assets?.[0]?.frameData?.length === 2,
    JSON.stringify({ map: mapNamed(made, 'Tile map'), sheet: made?.assets?.[0] }),
  );
  await ed.ctrl('z');
  const undone = await ed.savedUntil((p) => mapNamed(p, 'Tile map') === undefined);
  await ed.page.waitForFunction(() => !document.querySelector('.tiles'));
  report.check(
    A,
    'one undo takes the map and its sheet away again, and the painting ends',
    ((undone as Stored | undefined)?.assets ?? []).length === 0,
    JSON.stringify((undone as Stored | undefined)?.assets),
  );
  await ed.page.focus('.vp-area');
  await ed.page.keyboard.press('t');
  await ed.wait('.tiles .tiles-canvas[data-drawn="yes"]');
  await ed.frames(4);

  // -- the brush ------------------------------------------------------------------------------------------------
  await paintDrag(ed, [1, 12], [8, 12], { hold: true });
  const held = await ed.pixels();
  const [gx, gy] = await cell(ed, 5, 12);
  const top = held.at(gx, gy - 14);
  await sleep(1300);
  const during = rows(await ed.saved(), 'Tile map', PART);
  await ed.page.mouse.up();
  const line = await map('.00000000...', [0, 12, 12, 1]);
  report.check(
    A,
    'the brush paints while the mouse is held, and the project changes when it is let go',
    near(top, GRASS) && !during.includes('0') && line === '.00000000...',
    `on the screen ${top}; stored while it was held: ${during.includes('0') ? 'tiles' : 'nothing'}; stored afterwards: ${line}`,
  );
  await ed.ctrl('z');
  const empty = await map('............', [0, 12, 12, 1]);
  await ed.ctrl('y');
  const again = await map('.00000000...', [0, 12, 12, 1]);
  report.check(
    A,
    'a whole stroke is one step to undo and to do again',
    empty === '............' && again === '.00000000...',
    `after undo ${empty}, after redo ${again}`,
  );
  await paintDrag(ed, [0, 2], [11, 8], { steps: 1 });
  await map('0', [11, 8, 1, 1]);
  const slope = rows(await ed.saved(), 'Tile map', [0, 2, 12, 7]);
  const steps = slope.split('/').map((r) => [...r].flatMap((ch, i) => (ch === '0' ? [i] : [])));
  report.check(
    A,
    'a stroke that is faster than the browser’s events has no gaps',
    steps
      .flat()
      .sort((a, b) => a - b)
      .join() === '0,1,2,3,4,5,6,7,8,9,10,11' && steps.every((r) => r.length > 0),
    slope,
  );
  await ed.ctrl('z');

  // -- the palette and the other tools -----------------------------------------------------------------------------
  await ed.page.mouse.click(...(await tile(ed, 1)));
  await tool(ed, 'Rectangle');
  await paintDrag(ed, [8, 13], [1, 13], { hold: true });
  const size = await ed.page.$eval('.tiles-cell', (e) => e.textContent);
  await ed.page.mouse.up();
  const earth = await map('.11111111...', [0, 13, 12, 1]);
  report.check(
    A,
    'a tile from the palette fills the rectangle that is dragged, from any corner, and its size is told',
    earth === '.11111111...' && size === '8 × 1 cells' && (await what(ed)) === 'Tile 1.',
    `${earth}, "${size}", "${await what(ed)}"`,
  );
  await paintDrag(ed, [2, 3], [7, 3]);
  await paintDrag(ed, [2, 7], [7, 7]);
  await paintDrag(ed, [2, 3], [2, 7]);
  await paintDrag(ed, [7, 3], [7, 7]);
  await ed.page.mouse.click(...(await tile(ed, 2)));
  await tool(ed, 'Fill');
  await ed.page.mouse.click(...(await cell(ed, 4, 5)));
  const filled = await map('111111/122221/122221/122221/111111', [2, 3, 6, 5]);
  report.check(A, 'the bucket fills what is closed in, and nothing outside of it', filled === '111111/122221/122221/122221/111111', filled);
  const beside = rows(await ed.saved(), 'Tile map', [0, 3, 2, 5]);
  await ed.page.mouse.click(...(await cell(ed, 0, 5)));
  const sky = await map('22/22/22/22/22', [0, 3, 2, 5]);
  await ed.ctrl('z');
  const back = await map(beside, [0, 3, 2, 5]);
  report.check(
    A,
    'the bucket in the open fills the level and what is in view, as one step',
    sky === '22/22/22/22/22' && back === beside,
    `${sky}, after undo ${back}`,
  );

  await tool(ed, 'Eraser');
  await paintDrag(ed, [3, 4], [6, 4]);
  await tool(ed, 'Brush');
  await paintDrag(ed, [3, 6], [6, 6], { button: 'right' });
  const erased = await map('1....1/122221/1....1', [2, 4, 6, 3]);
  report.check(A, 'the eraser and the right mouse button take tiles away', erased === '1....1/122221/1....1' && (await chosenTool(ed)) === 'Brush', erased);

  await tool(ed, 'Pick');
  await ed.page.mouse.click(...(await cell(ed, 1, 12)));
  await ed.frames(3);
  const picked = [await what(ed), await chosenTool(ed)];
  await tool(ed, 'Pick');
  await paintDrag(ed, [2, 12], [3, 13]);
  const piece = [await what(ed), await chosenTool(ed)];
  await ed.page.mouse.click(...(await cell(ed, 10, 9)));
  const copied = await map('00/11', [10, 9, 2, 2]);
  report.check(
    A,
    'the picker takes a tile, or the piece it is dragged over, and the brush paints with it',
    picked.join() === 'Tile 0.,Brush' && piece.join() === '2 × 2 tiles.,Brush' && copied === '00/11',
    `${picked.join()}; ${piece.join()}; ${copied}`,
  );
  await dragMouse(ed, await tile(ed, 0), await tile(ed, 1));
  await tool(ed, 'Rectangle');
  await paintDrag(ed, [9, 0], [11, 1]);
  const pattern = await map('010/010', [9, 0, 3, 2]);
  report.check(
    A,
    'several tiles of the palette are taken by dragging over them, and repeat in a rectangle',
    pattern === '010/010' && (await what(ed)) === '2 × 1 tiles.',
    `${pattern}, "${await what(ed)}"`,
  );
  await ed.page.click('.tiles-foot button', { offset: { x: 20, y: 20 } });
  await paintDrag(ed, [9, 0], [11, 1]);
  const emptied = await map('.../...', [9, 0, 3, 2]);
  report.check(A, 'Empty makes the rectangle take tiles away', emptied === '.../...', emptied);

  // -- leaving a stroke --------------------------------------------------------------------------------------------
  await ed.page.mouse.click(...(await tile(ed, 0)));
  const before = rows(await ed.saved(), 'Tile map', PART);
  await paintDrag(ed, [0, 0], [11, 9], { hold: true });
  const covered = (await ed.pixels()).at(...(await cell(ed, 0, 0)));
  await ed.page.keyboard.press('Escape');
  await ed.page.mouse.up();
  await ed.frames(4);
  const uncovered = (await ed.pixels()).at(...(await cell(ed, 0, 0)));
  await sleep(1300);
  const after = rows(await ed.saved(), 'Tile map', PART);
  report.check(
    A,
    'Escape leaves a stroke: the picture is as before and nothing is stored',
    near(covered, EARTH, 40) && !near(uncovered, EARTH, 40) && before === after && (await ed.page.$('.tiles')) !== null,
    `the cell was ${covered}, then ${uncovered}; stored: ${before === after ? 'the same' : after}`,
  );

  // -- the keyboard alone -------------------------------------------------------------------------------------------
  await ed.page.focus('.vp-area');
  const key = async (...keys: string[]): Promise<void> => {
    for (const k of keys) await ed.page.keyboard.press(k as 'Enter');
    await ed.frames(2);
  };
  const said = (): Promise<string> => ed.page.$eval('.vp-area output.sr-only', (e) => e.textContent ?? '');
  // The mouse was last on 11, 9: the keys go on from there.
  await key('ArrowUp', 'b', 'ArrowUp', 'ArrowLeft', 'Enter');
  const spoken = await said();
  await key('r', 'ArrowRight', 'ArrowUp', 'Enter', 'ArrowUp', 'ArrowUp', 'ArrowUp', 'Enter');
  const typed = await map('.0/.0/.0/.0/0.', [10, 4, 2, 5]);
  report.check(
    A,
    'with the keys alone: a cell is painted, a rectangle from corner to corner, and what is there is told',
    typed === '.0/.0/.0/.0/0.' && spoken === 'Column 10, row 8: tile 0, solid.',
    `${typed}; "${spoken}"`,
  );
  await key('Delete');
  const gone = await map('.', [11, 4, 1, 1]);
  const still = entityNamed(await ed.saved(), 'Tile map') !== undefined;
  report.check(A, 'Delete takes the tile away, never the map', gone === '.' && still, `${gone}, the map ${still ? 'is there' : 'is gone'}`);

  // -- layers and solid tiles ----------------------------------------------------------------------------------------
  await ed.click('.tiles-head button[aria-label="Layers"]');
  await ed.page.screenshot({ path: shotPath('tiles-layers.png') });
  await ed.press('.tiles-menu button', 'New layer behind');
  await ed.page.waitForFunction(() => document.querySelector<HTMLSelectElement>('#tiles-layer')?.selectedOptions[0]?.text === 'Background');
  await ed.page.mouse.click(...(await tile(ed, 1)));
  await tool(ed, 'Rectangle');
  await paintDrag(ed, [0, 11], [9, 12]);
  const behind = await map('1111111111/1111111111', [0, 11, 10, 2], 'Background');
  const layer = mapNamed(await ed.saved(), 'Background');
  const over = (await ed.pixels()).at((await cell(ed, 5, 12))[0], (await cell(ed, 5, 12))[1] - 14);
  report.check(
    A,
    'a layer behind is painted on its own, is seen where the level is empty, and stops nobody',
    behind === '1111111111/1111111111' && layer?.order === -1 && layer.solid === false && near(over, GRASS),
    `${behind}; ${JSON.stringify({ order: layer?.order, solid: layer?.solid })}; the grass in front is ${over}`,
  );
  await ed.page.select(
    '#tiles-layer',
    await ed.page.$$eval('#tiles-layer option', (o) => (o.find((x) => x.textContent === 'Tile map') as HTMLOptionElement).value),
  );
  await ed.page.mouse.click(...(await tile(ed, 2)));
  await ed.frames(3);
  const wasSolid = await ed.page.$eval('.tiles-foot button:nth-of-type(2)', (b) => b.getAttribute('aria-pressed'));
  await ed.press('.tiles-foot button', 'Solid');
  const solid = (await ed.savedUntil((p) => (p as Stored).assets?.[0]?.frameData?.length === 3)) as Stored | undefined;
  report.check(
    A,
    'Solid makes the chosen tile solid in its sheet',
    wasSolid === 'false' && JSON.stringify(solid?.assets?.[0]?.frameData?.[2]) === '{"frame":2,"bounds":[0,0,16,16]}',
    `was ${wasSolid}; ${JSON.stringify(solid?.assets?.[0]?.frameData)}`,
  );
  await ed.page.screenshot({ path: shotPath('tiles-desktop.png') });
  await ed.page.click('button[aria-label="Edit the sheet"]');
  await ed.wait('.sheet-side .caution');
  const warned = await ed.page.$eval('.sheet-side .caution', (e) => e.textContent ?? '');
  report.check(
    A,
    'the sprite editor says which maps show the sheet, before it is cut in another way',
    warned.includes('Tile map') && warned.includes('Background'),
    warned,
  );
  await ed.page.click('button[aria-label="Close the sprite sheet"]');
  await ed.page.waitForFunction(() => !document.querySelector('.sheet-editor'));
  if (await ed.page.$('.tiles')) await ed.press('.vp-bar button', 'Done');
  await ed.page.waitForFunction(() => !document.querySelector('.tiles'));

  // -- a map among the other things of the scene -----------------------------------------------------------------------
  await ed.press('.tree [role="treeitem"]', 'Camera');
  const view = await ed.vp();
  await dragMouse(ed, await cell(ed, 4, 13), await cell(ed, 6, 13));
  const moved = await ed.vp();
  await sleep(1300);
  const place = entityNamed(await ed.saved(), 'Tile map')?.components.Transform2D as { position?: number[] } | undefined;
  await ed.page.mouse.click(...(await cell(ed, 4, 13)));
  await ed.frames(3);
  const name = await ed.page.$eval('#entity-name', (e) => (e as HTMLInputElement).value);
  report.check(
    A,
    'a click on a tile selects its map; a drag that starts there moves the view and not the level',
    name === 'Tile map' && Math.abs(view.cx - moved.cx - 32) < 0.6 && (place?.position ?? [0, 0]).join() === '0,0',
    `selected ${name}; the view moved by ${(view.cx - moved.cx).toFixed(1)}; the map is at ${(place?.position ?? [0, 0]).join()}`,
  );
  const facts = await ed.page.$$eval('.comp .muted', (e) => e.map((x) => x.textContent ?? '').find((t) => /tiles, /.test(t)));
  await ed.press('.add-component button', 'Add component');
  await ed.press('.add-component .choice', 'Parallax2D');
  await ed.wait('.caution');
  const caution = await ed.page.$eval('.caution', (e) => e.textContent ?? '');
  await ed.ctrl('z');
  await ed.page.waitForFunction(() => !document.querySelector('.caution'));
  const counted = countOf(await ed.saved(), 'Tile map');
  report.check(
    A,
    'the inspector counts the tiles, and says that solid tiles do not belong on a layer that moves with the camera',
    counted.tiles > 0 && facts === `${counted.tiles} tiles, ${counted.columns} × ${counted.rows} cells.` && caution.includes('Tile map'),
    `"${facts}"; "${caution}"`,
  );

  // -- the game ---------------------------------------------------------------------------------------------------------
  await ed.press('.toolbar button', 'Add');
  await ed.press('.menu .choice', 'Sprite');
  await ed.savedUntil((p) => entityNamed(p, 'Sprite') !== undefined);
  await ed.type('[id="f-SpriteRenderer.frame"]', '2');
  await ed.press('.add-component button', 'Add component');
  await ed.press('.add-component .choice', 'CharacterController2D');
  await ed.savedUntil((p) => entityNamed(p, 'Sprite')?.components.CharacterController2D !== undefined);
  await ed.press('button', 'Play');
  await ed.wait('.play');
  await ed.waitText('.play', 'Pause', 30_000);
  await sleep(1500);
  const first = await gamePixels(ed);
  await sleep(500);
  const second = await gamePixels(ed);
  await ed.page.screenshot({ path: shotPath('tiles-play.png') });
  report.check(A, 'the level that was painted is in the game', first.grass > 200, `${first.grass} pixels of grass`);
  report.check(
    A,
    'a character falls onto the painted floor and stays there',
    first.standing !== undefined && first.standing === second.standing,
    `its feet are ${first.standing} and then ${second.standing} pixels over the grass`,
  );
  await ed.press('button', 'Stop');
  await ed.page.waitForFunction(() => !document.querySelector('.play'));
  report.check(
    A,
    'no errors, warnings or policy violations while doing all of it',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

/** What the game shows: how much grass, and how far over it the lowest white pixel (the character's picture) is in the middle of the game. */
async function gamePixels(ed: Ed): Promise<{ grass: number; standing: number | undefined }> {
  const box = await ed.page.$eval('.play iframe', (f) => {
    const r = f.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
  const p: Pixels = await ed.pixels(box);
  let grass = 0;
  let floor: number | undefined;
  let feet: number | undefined;
  for (let y = 0; y < p.height; y += 1) {
    for (let x = 0; x < p.width; x += 1) {
      const c = p.at(x, y);
      if (near(c, GRASS, 10)) {
        grass++;
        if (Math.abs(x - p.width / 2) < 4) floor ??= y;
      } else if (Math.abs(x - p.width / 2) < 12 && c.every((v) => v > 240)) feet = y;
    }
  }
  return { grass, standing: floor !== undefined && feet !== undefined ? floor - feet - 1 : undefined };
}

/** The same under a finger: a phone-sized screen, driven with the browser's own touch events. */
export async function tilesTouch(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew(browser, base, PHONE);
  await startPainting(ed);
  const cdp = await ed.page.createCDPSession();
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: readonly Pt[]): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  };
  const between = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const finger = async (a: Pt, b: Pt, wait = 0): Promise<void> => {
    await touch('touchStart', [a]);
    if (wait > 0) await sleep(wait);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [between(a, b, i / 6)]);
    await touch('touchEnd', []);
    await ed.frames(3);
  };
  const map = async (want: string, part: readonly [number, number, number, number]): Promise<string> => {
    const p = await ed.savedUntil((q) => rows(q, 'Tile map', part) === want, 5000);
    return rows(p ?? (await ed.saved()), 'Tile map', part);
  };

  await finger(await cell(ed, 2, 12), await cell(ed, 9, 12));
  const line = await map('..00000000', [0, 12, 10, 1]);
  report.check(A, 'phone: a finger paints a line', line === '..00000000', line);
  await ed.page.screenshot({ path: shotPath('tiles-phone.png') });

  // The first finger has begun to paint when the second one comes: the stroke is dropped and the view is zoomed.
  const [mx, my] = await cell(ed, 9, 4);
  const pair = (gap: number): Pt[] => [
    [mx - gap / 2, my],
    [mx + gap / 2, my],
  ];
  const zoom = (await ed.vp()).zoom;
  await touch('touchStart', pair(90).slice(0, 1));
  await ed.frames(3);
  await touch('touchStart', pair(90));
  for (let i = 1; i <= 8; i++) await touch('touchMove', pair(90 + (i * 90) / 8));
  await touch('touchEnd', []);
  await ed.frames(4);
  const zoomed = (await ed.vp()).zoom;
  await sleep(1300);
  const clear = rows(await ed.saved(), 'Tile map', [0, 0, 20, 10]);
  report.check(
    A,
    'phone: two fingers zoom while painting, and leave no tile behind',
    Math.abs(zoomed / zoom - 2) < 0.03 && !/\d/.test(clear),
    `the zoom went from ${zoom.toFixed(2)} to ${zoomed.toFixed(2)}; ${/\d/.test(clear) ? clear : 'no tiles there'}`,
  );
  await touch('touchStart', pair(180).slice(0, 1));
  await touch('touchStart', pair(180));
  for (let i = 1; i <= 8; i++) await touch('touchMove', pair(180 - (i * 90) / 8));
  await touch('touchEnd', []);
  await ed.frames(4);

  // The palette.
  const [tx, ty] = await tile(ed, 1);
  await touch('touchStart', [[tx, ty]]);
  await touch('touchEnd', []);
  await ed.frames(3);
  const tapped = await what(ed);
  await finger(await tile(ed, 0), await tile(ed, 1), 450);
  const several = await what(ed);
  report.check(
    A,
    'phone: a tap chooses a tile, and a finger that rests first takes several',
    tapped === 'Tile 1.' && several === '2 × 1 tiles.',
    `${tapped} ${several}`,
  );
  await tool(ed, 'Rectangle');
  await finger(await cell(ed, 2, 8), await cell(ed, 5, 9));
  const rect = await map('0101/0101', [2, 8, 4, 2]);
  report.check(A, 'phone: a finger drags a rectangle, which the piece fills', rect === '0101/0101', rect);
  await ed.click('button[aria-label^="Undo"]');
  const undone = await map('..../....', [2, 8, 4, 2]);
  report.check(A, 'phone: Undo takes the whole rectangle back', undone === '..../....', undone);
  await tool(ed, 'Hand');
  const from = await ed.vp();
  await finger([200, 300], [240, 330]);
  const to = await ed.vp();
  report.check(
    A,
    'phone: with the hand, one finger moves the view',
    Math.abs((from.cx - to.cx) * to.zoom - 40) < 2 && Math.abs((from.cy - to.cy) * to.zoom - 30) < 2,
    `by ${((from.cx - to.cx) * to.zoom).toFixed(1)}, ${((from.cy - to.cy) * to.zoom).toFixed(1)} pixels`,
  );
  await ed.press('.vp-bar button', 'Done');
  await ed.page.waitForFunction(() => !document.querySelector('.tiles'));
  // From the inspector, which lies over the scene on a phone.
  await ed.press('.tabs button', 'Inspector');
  await ed.press('.inspector button', 'Paint tiles');
  await ed.wait('.tiles');
  const free = await ed.page
    .waitForFunction(() => document.querySelector('.panel.inspector') === null, { timeout: 3000 })
    .then(
      () => true,
      () => false,
    );
  const wide = await ed.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  report.check(
    A,
    'phone: Paint tiles in the inspector brings the level up, and nothing is wider than the screen',
    free && wide <= 0,
    `${free ? 'the panel made way' : 'the panel is in the way'}, ${wide} px too wide`,
  );
  report.check(A, 'phone: no errors or warnings', ed.problems.length === 0, clean(ed));
  await context.close();
}
