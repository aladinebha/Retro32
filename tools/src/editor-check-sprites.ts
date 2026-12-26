/**
 * Checks of the sprite editor in a real browser (the `sprites` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A
 * scripted person makes an animated character from a sprite sheet: cuts it, sets the pivot and the solid part, makes clips and watches them, puts the
 * character in the scene and plays the game, where a script hears the clip's events. A phone-sized run does the main steps with touch.
 */
import { heroAtlas } from '@retro32/runtime';
import type { Browser } from 'puppeteer-core';
import { type Ed, entityNamed, openEditor, PHONE, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

interface Clip {
  frames: number[];
  fps: number;
  loop?: boolean | 'pingpong';
  next?: string;
  events?: { frame: number; name: string }[];
}
interface StoredSheet {
  id: string;
  grid?: { cell: number[]; columns: number; frames: number };
  rects?: number[][];
  pivot?: number[];
  bounds?: number[];
  frameData?: { frame: number; pivot?: number[]; bounds?: number[]; clip?: string }[];
  palettes?: Record<string, Record<string, string>>;
  clips?: Record<string, Clip>;
}
type Stored = SavedProject & { assets?: StoredSheet[] };

const A = 'sprite editor';
const PICTURE = '.sheet-area canvas';
const PREVIEW = '.clip-preview canvas';
const sheetOf = (p: Stored | undefined, id = 'hero'): StoredSheet | undefined => p?.assets?.find((a) => a.id === id);

async function openNew(browser: Browser, base: string, viewport?: typeof PHONE) {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, viewport ? { viewport } : {});
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  return { context, ed };
}

/** Waits until the stored sheet satisfies `ok`. */
const until = async (ed: Ed, ok: (s: StoredSheet) => boolean, timeout = 6000): Promise<StoredSheet | undefined> =>
  sheetOf((await ed.savedUntil((p) => ok(sheetOf(p as Stored) ?? { id: '' }), timeout)) as Stored | undefined);

/** Where a pixel of the picture is on the page. */
const at = (ed: Ed, x: number, y: number): Promise<[number, number]> =>
  ed.page.$eval(PICTURE, (c, px, py) => (c as HTMLCanvasElement & { sheetPoint(x: number, y: number): [number, number] }).sheetPoint(px, py), x, y);

async function tapPixel(ed: Ed, x: number, y: number): Promise<void> {
  await ed.frames(3);
  const [px, py] = await at(ed, x, y);
  await ed.page.mouse.click(px, py);
  await ed.frames(2);
}

async function drag(ed: Ed, from: [number, number], to: [number, number]): Promise<void> {
  await ed.frames(3);
  const [ax, ay] = await at(ed, ...from);
  const [bx, by] = await at(ed, ...to);
  await ed.page.mouse.move(ax, ay);
  await ed.page.mouse.down();
  await ed.page.mouse.move((ax + bx) / 2, (ay + by) / 2, { steps: 3 });
  await ed.page.mouse.move(bx, by, { steps: 3 });
  await ed.page.mouse.up();
  await ed.frames(2);
}

/** Watches the preview for some time: every different thing it showed, in order. */
const watch = (ed: Ed, ms: number): Promise<string[]> =>
  ed.page.evaluate(
    (sel, time) =>
      new Promise<string[]>((resolve) => {
        const out: string[] = [];
        const end = performance.now() + time;
        const step = (): void => {
          const c = document.querySelector<HTMLElement>(sel);
          const now = `${c?.dataset.clip}:${c?.dataset.frame}`;
          if (out.at(-1) !== now) out.push(now);
          if (performance.now() > end) resolve(out);
          else requestAnimationFrame(step);
        };
        step();
      }),
    PREVIEW,
    ms,
  );

/** The smallest box around the pixels that can be seen in any of the hero's four frames, worked out here and not by the editor. */
function heroBox(): number[] {
  const { width, data } = heroAtlas();
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) continue;
    xs.push(((i - 3) / 4) % 32);
    ys.push(Math.floor((i - 3) / 4 / width));
  }
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return [x0, y0, Math.max(...xs) - x0 + 1, Math.max(...ys) - y0 + 1];
}

async function addHero(ed: Ed): Promise<void> {
  await ed.assets();
  await ed.press('.toolbar button', 'Add asset');
  await ed.click(
    'li.builtin[data-source="builtin:hero"] button[aria-label="Add Hero as a sprite sheet"], li.builtin[data-source="builtin:hero"] .actions button',
  );
  await ed.press('.dialog button.primary', 'Done');
  await ed.wait('.asset-list > li[data-asset="hero"]');
}

async function openSheet(ed: Ed): Promise<void> {
  if (!(await ed.page.$('.asset-detail'))) await ed.click('.asset-list > li[data-asset="hero"] .asset-open');
  await ed.press('.asset-detail button', 'Edit frames and clips');
  await ed.wait('.sheet-editor');
  await ed.page.waitForSelector(`${PICTURE}[data-drawn="yes"]`, { timeout: 10_000 });
}

async function newClip(ed: Ed, name: string): Promise<void> {
  await ed.press('.clip-list button', 'New clip');
  await ed.wait('.dialog input');
  await ed.page.$eval('.dialog input', (i) => (i as HTMLInputElement).select());
  await ed.page.keyboard.type(name);
  await ed.page.keyboard.press('Enter');
  await ed.waitText('.clip-list button[aria-pressed="true"]', name);
}

/** What the panel says is picked: "Frame 2", "3 frames" or "No frame is picked". */
const pickedText = async (ed: Ed): Promise<string | undefined> => (await legends(ed)).find((l) => /^(Frame \d+|\d+ frames|No frame is picked)$/.test(l));
const legends = (ed: Ed): Promise<string[]> => ed.page.$$eval('.sheet-side legend', (l) => l.map((e) => e.textContent ?? ''));
const val = (ed: Ed, selector: string): Promise<string> => ed.page.$eval(selector, (e) => (e as HTMLInputElement).value);

/** How many different pictures the middle of the game shows until there are as many as wanted, or the time is over. */
async function pictures(ed: Ed, wanted: number, timeout = 8000): Promise<number> {
  const box = await ed.page.$eval('.play iframe', (f) => {
    const r = f.getBoundingClientRect();
    return { x: r.left + r.width * 0.35, y: r.top + r.height * 0.3, width: r.width * 0.3, height: r.height * 0.4 };
  });
  const seen = new Set<string>();
  // Looked at after uneven times: in step with the clip, the same few of its frames would be seen again and again.
  let n = 0;
  for (const end = Date.now() + timeout; seen.size < wanted && Date.now() < end; await sleep(30 + ((n++ * 37) % 100)))
    seen.add(Buffer.from((await ed.pixels(box)).data).toString('base64'));
  return seen.size;
}

export async function sprites(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew(browser, base);
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await addHero(ed);
  await openSheet(ed);

  // -- cutting -------------------------------------------------------------------------------------------------
  report.check(
    A,
    'the sheet opens over the viewport with its picture and four frames',
    /4 frames/.test(await ed.page.$eval('.sheet-editor .code-head', (e) => e.textContent ?? '')),
    'opened from Assets',
  );
  await ed.type('#cut-w', '16');
  await ed.type('#cut-h', '16');
  const note = await ed.page.$eval('.sheet-side output', (e) => e.textContent ?? '');
  const before = await until(ed, (s) => s.grid !== undefined);
  await ed.page.screenshot({ path: shotPath('sprites-cut.png') });
  report.check(
    A,
    'what is typed is worked out and drawn before anything changes',
    note === 'Makes 16 frames: 8 across, 2 down.' && before?.grid?.frames === 4,
    `the note says "${note}"; stored so far: ${before?.grid?.frames} frames`,
  );
  await ed.press('.sheet-side .actions button', 'Cut into 16 frames');
  const cut = await until(ed, (s) => s.grid?.frames === 16);
  await ed.page.click('button[aria-label^="Undo"]');
  const back = await until(ed, (s) => s.grid?.frames === 4);
  report.check(
    A,
    'cutting into 16 by 16 stores a grid of 8 across, one Undo brings the old one back, and the fields follow',
    JSON.stringify(cut?.grid) === '{"cell":[16,16],"columns":8,"frames":16}' && back?.grid?.frames === 4 && (await val(ed, '#cut-w')) === '32',
    `stored ${JSON.stringify(cut?.grid)}, then ${JSON.stringify(back?.grid)}; the width field says ${await val(ed, '#cut-w')}`,
  );
  await ed.type('#cut-w', '200');
  const refused = await ed.page.$eval('.sheet-side output', (e) => e.textContent ?? '');
  report.check(
    A,
    'a frame that is wider than the picture is refused in words, and the button waits',
    /does not fit in the picture, which is 128x32/.test(refused),
    refused,
  );
  await ed.type('#cut-w', '32');

  await tapPixel(ed, 80, 16);
  const frame2 = [await val(ed, '#frame-x'), await val(ed, '#frame-w'), await pickedText(ed)];
  report.check(A, 'a tap picks the frame under it and shows its place', JSON.stringify(frame2) === '["64","32","Frame 2"]', JSON.stringify(frame2));

  await ed.press('.vp-bar button', 'Cut');
  await drag(ed, [3.4, 2.2], [20.6, 29.8]);
  const boxed = await until(ed, (s) => s.rects?.length === 5);
  report.check(
    A,
    'the Cut tool makes a frame of the box that is dragged, in whole pixels, and picks it',
    JSON.stringify(boxed?.rects?.[4]) === '[3,2,18,28]' && boxed?.grid === undefined && (await pickedText(ed)) === 'Frame 4',
    `rects: ${JSON.stringify(boxed?.rects)}`,
  );
  await ed.type('#frame-w', '10');
  const narrower = await until(ed, (s) => s.rects?.[4]?.[2] === 10);
  await ed.press('.sheet-side .actions button', 'Delete frame');
  const four = await until(ed, (s) => s.rects?.length === 4);
  report.check(
    A,
    'its size can be typed, and it can be deleted',
    JSON.stringify(narrower?.rects?.[4]) === '[3,2,10,28]' && four?.rects?.length === 4,
    `width typed: ${JSON.stringify(narrower?.rects?.[4])}; then ${four?.rects?.length} frames`,
  );
  await ed.press('.sheet-side .actions button', 'Cut into 4 frames');
  await until(ed, (s) => s.grid?.frames === 4);

  // -- pivot and solid part -------------------------------------------------------------------------------------
  await ed.press('.vp-bar button', 'Pivot');
  await tapPixel(ed, 32 + 15, 30);
  const tapped = await until(ed, (s) => s.pivot !== undefined);
  report.check(
    A,
    'a tap with the Pivot tool sets the pivot of every frame, in the pixels of the frame',
    JSON.stringify(tapped?.pivot) === '[15,30]',
    JSON.stringify(tapped?.pivot),
  );
  await ed.press('.sheet-side .actions button', 'Feet');
  const feet = await until(ed, (s) => s.pivot?.[1] === 32);
  await tapPixel(ed, 96 + 10, 20);
  await ed.press('.sheet-side .seg button', 'The picked one');
  await tapPixel(ed, 96 + 12, 28);
  const own = await until(ed, (s) => s.frameData?.length === 1);
  await ed.page.screenshot({ path: shotPath('sprites-pivot.png') });
  report.check(
    A,
    'Feet is the middle of the bottom edge, and one picked frame can have its own',
    JSON.stringify(feet?.pivot) === '[16,32]' && own?.frameData?.[0]?.frame === 3 && JSON.stringify(own.frameData[0].pivot) === '[12,28]',
    `sheet ${JSON.stringify(feet?.pivot)}, own ${JSON.stringify(own?.frameData)}`,
  );
  await ed.press('.sheet-side .seg button', 'Every frame');
  await ed.press('.sheet-side .actions button', 'Feet');
  await until(ed, (s) => s.frameData === undefined);
  await ed.press('.sheet-side .actions button', 'Around the picture');
  const solid = await until(ed, (s) => s.bounds !== undefined);
  report.check(
    A,
    'the solid part goes around what can be seen in the frames',
    JSON.stringify(solid?.bounds) === JSON.stringify(heroBox()),
    `${JSON.stringify(solid?.bounds)}, worked out here: ${JSON.stringify(heroBox())}`,
  );

  // -- clips ---------------------------------------------------------------------------------------------------
  await ed.press('.code-head .seg button', 'Clips');
  await newClip(ed, 'walk');
  const walk = await until(ed, (s) => s.clips?.walk !== undefined);
  const seen = await watch(ed, 1100);
  report.check(
    A,
    'a new clip of a small sheet has all of its frames, and the preview plays them in order at 8 a second',
    JSON.stringify(walk?.clips?.walk) === '{"frames":[0,1,2,3],"fps":8}' && seen.length >= 7 && seen.join().includes('walk:0,walk:1,walk:2,walk:3,walk:0'),
    `stored ${JSON.stringify(walk?.clips?.walk)}; seen in 1.1 s: ${seen.join(' ')}`,
  );
  await tapPixel(ed, 40, 16);
  const longer = await until(ed, (s) => s.clips?.walk?.frames.length === 5);
  await ed.click('.clip-strip li:nth-child(5) button');
  await ed.press('.sheet-side .actions button', 'Earlier');
  const moved = await until(ed, (s) => s.clips?.walk?.frames.join() === '0,1,2,1,3');
  await ed.press('.sheet-side .actions button', 'Take out');
  const shorter = await until(ed, (s) => s.clips?.walk?.frames.join() === '0,1,2,3');
  report.check(
    A,
    'a tap on a frame of the sheet adds it to the clip; in the strip it moves and is taken out again',
    longer?.clips?.walk?.frames.join() === '0,1,2,3,1' &&
      moved?.clips?.walk?.frames.join() === '0,1,2,1,3' &&
      shorter?.clips?.walk?.frames.join() === '0,1,2,3',
    `${longer?.clips?.walk?.frames} / ${moved?.clips?.walk?.frames} / ${shorter?.clips?.walk?.frames}`,
  );
  await ed.click('.clip-strip li:nth-child(2) button');
  await ed.type('#clip-event', 'step');
  await until(ed, (s) => s.clips?.walk?.events?.[0]?.name === 'step');
  await ed.type('#clip-fps', '10');
  await ed.page.select('#clip-loop', 'back');
  const sway = await until(ed, (s) => s.clips?.walk?.loop === 'pingpong');
  const both = await watch(ed, 1000);
  report.check(
    A,
    'speed, there and back, and an event are stored, and the preview goes there and back',
    JSON.stringify(sway?.clips?.walk) === '{"frames":[0,1,2,3],"fps":10,"loop":"pingpong","events":[{"frame":1,"name":"step"}]}' &&
      both.join().includes('walk:2,walk:3,walk:2,walk:1,walk:0,walk:1'),
    `stored ${JSON.stringify(sway?.clips?.walk)}; seen ${both.join(' ')}`,
  );
  // -- the same clip on the timeline --
  const lane = await (await ed.wait('.clip-tl .tl-lane[data-id="frames"]')).boundingBox();
  if (!lane) throw new Error('the clip has no timeline');
  const wide = (lane.width - 32) / 4;
  const row = lane.y + lane.height / 2;
  const { mouse } = ed.page;
  const pull = async (from: number, to: number, y: number): Promise<void> => {
    await mouse.move(lane.x + 16 + from, y);
    await mouse.down();
    await mouse.move(lane.x + 16 + to, y, { steps: 5 });
    await ed.frames(2);
    await mouse.up();
  };
  await pull(2 * wide - 2, 3 * wide - 2, row);
  const held = await until(ed, (s) => s.clips?.walk?.frames.length === 5);
  await ed.until(() => document.querySelectorAll('.clip-tl .tl-lane[data-id="frames"] .tl-span').length === 4, 5000, 'the longer bar');
  const event = await (await ed.wait('.clip-tl .tl-key')).boundingBox();
  const fifth = (lane.width - 32) / 5;
  const sends = (event?.y ?? 0) + (event?.height ?? 0) / 2;
  await pull(fifth, 4 * fifth, sends);
  const sent = await until(ed, (s) => s.clips?.walk?.events?.[0]?.frame === 4);
  await pull(3.5 * fifth, 0.5, row);
  const first = await until(ed, (s) => s.clips?.walk?.frames[0] === 2);
  await ed.page.focus('.clip-tl .tl-ruler');
  await ed.page.keyboard.press('End');
  await ed.frames(2);
  const last = await watch(ed, 100);
  await ed.page.screenshot({ path: shotPath('sprites-timeline.png') });
  for (let i = 0; i < 3; i++) await ed.ctrl('z');
  const again = await until(ed, (s) => JSON.stringify(s.clips?.walk) === JSON.stringify(sway?.clips?.walk));
  report.check(
    A,
    'on the timeline a frame is seen longer when its end is dragged, a message is sent later, a frame goes to the beginning, the playhead shows the frame under it, and three "Undo" take it all back',
    held?.clips?.walk?.frames.join() === '0,1,1,2,3' &&
      sent?.clips?.walk?.frames.join() === '0,1,1,2,3' &&
      first?.clips?.walk?.frames.join() === '2,0,1,1,3' &&
      last.join() === 'walk:3' &&
      JSON.stringify(again?.clips?.walk) === JSON.stringify(sway?.clips?.walk),
    `${held?.clips?.walk?.frames} / sent at ${sent?.clips?.walk?.events?.[0]?.frame} / ${first?.clips?.walk?.frames} / at the end ${last.join(' ')} / ${again?.clips?.walk?.frames}`,
  );
  await ed.click('.clip-controls button[aria-label="Play the clip"]');
  await newClip(ed, 'jump');
  for (let i = 0; i < 3; i++) {
    await ed.click('.clip-strip li:last-child button');
    await ed.press('.sheet-side .actions button', 'Take out');
    await until(ed, (s) => s.clips?.jump?.frames.length === 3 - i);
  }
  await ed.page.select('#clip-loop', 'once');
  await ed.wait('#clip-next');
  await ed.page.select('#clip-next', 'walk');
  const jump = await until(ed, (s) => s.clips?.jump?.next === 'walk');
  const chain = await watch(ed, 1000);
  await ed.page.screenshot({ path: shotPath('sprites-clips.png') });
  report.check(
    A,
    'a clip that plays once goes on with another, in the project and in the preview',
    JSON.stringify(jump?.clips?.jump) === '{"frames":[0],"fps":8,"loop":false,"next":"walk"}' && chain.join().includes('jump:0,walk:0,walk:1'),
    `stored ${JSON.stringify(jump?.clips?.jump)}; seen ${chain.join(' ')}`,
  );
  await ed.click('.clip-controls button[aria-label="Pause"]');
  await ed.frames(2);
  const paused = await watch(ed, 400);
  await ed.click('.clip-controls button[aria-label="Next frame"]');
  // On a busy computer the picture comes a little after the press.
  await sleep(300);
  const stepped = await watch(ed, 100);
  report.check(
    A,
    'the preview pauses, and steps one frame',
    paused.length === 1 && stepped.length === 1 && stepped[0] !== paused[0],
    `${paused.join(' ')} then ${stepped.join(' ')}`,
  );
  await ed.press('.sheet-side .actions button', 'Rename');
  await ed.wait('.dialog input');
  await ed.page.$eval('.dialog input', (i) => (i as HTMLInputElement).select());
  await ed.page.keyboard.type('hop');
  await ed.page.keyboard.press('Enter');
  const hop = await until(ed, (s) => s.clips?.hop !== undefined);
  report.check(A, 'a clip is renamed in its place', Object.keys(hop?.clips ?? {}).join() === 'walk,hop', Object.keys(hop?.clips ?? {}).join());

  // -- the frames before and after ---------------------------------------------------------------------------------
  await ed.press('.clip-list button', 'walk');
  await ed.press('.clip-controls button', 'Before and after');
  await ed.click('.clip-strip li:nth-child(2) button');
  await ed.frames(3);
  const near = await ed.page.$eval(PREVIEW, (c) => ({ ...(c as HTMLElement).dataset }));
  const pivotOf = (s: StoredSheet | undefined, frame: number): number[] | undefined => s?.frameData?.find((f) => f.frame === frame)?.pivot ?? s?.pivot;
  const shown = Number(near.frame);
  const was = pivotOf(await until(ed, () => true), shown) ?? [0, 0];
  await ed.page.screenshot({ path: shotPath('sprites-before-after.png') });
  await ed.page.focus(PREVIEW);
  await ed.page.keyboard.press('ArrowRight');
  const nudged = pivotOf(await until(ed, (s) => pivotOf(s, shown)?.[0] !== was[0]), shown);
  await ed.frames(3);
  const film = await (await ed.wait(PREVIEW)).boundingBox();
  if (!film) throw new Error('the preview is not on the page');
  const [mx, my] = [film.x + film.width / 2, film.y + film.height / 2];
  await mouse.move(mx, my);
  await mouse.down();
  await mouse.move(mx, my - 24, { steps: 4 });
  await mouse.up();
  const dragged = pivotOf(await until(ed, (s) => (pivotOf(s, shown)?.[1] ?? 0) > was[1]!), shown);
  await ed.ctrl('z');
  await ed.ctrl('z');
  const calm = pivotOf(await until(ed, (s) => JSON.stringify(pivotOf(s, shown)) === JSON.stringify(was)), shown);
  report.check(
    A,
    'the frames before and after are seen through the one that is shown; an arrow key and a drag put it between them, and "Undo" takes both back',
    near.before === '0' &&
      near.after === '2' &&
      nudged?.[0] === was[0]! - 1 &&
      nudged[1] === was[1] &&
      dragged?.[0] === nudged[0] &&
      dragged[1]! > was[1]! &&
      JSON.stringify(calm) === JSON.stringify(was),
    `frame ${near.frame} between ${near.before} and ${near.after}; its pivot ${was} / ${nudged} / ${dragged} / ${calm}`,
  );
  await ed.press('.clip-controls button', 'Before and after');

  // -- a tile that moves, and palettes -----------------------------------------------------------------------------
  await ed.click('#clip-tile');
  const tile = await until(ed, (s) => s.frameData?.some((f) => f.clip === 'walk') === true);
  await ed.click('#clip-tile');
  const still = await until(ed, (s) => !s.frameData?.some((f) => f.clip !== undefined));
  report.check(
    A,
    'one switch makes the tile of the first frame move with the clip, and stand still again',
    JSON.stringify(tile?.frameData) === '[{"frame":0,"clip":"walk"}]' && still?.frameData === undefined,
    `${JSON.stringify(tile?.frameData)}, then ${JSON.stringify(still?.frameData)}`,
  );
  await ed.press('.code-head .seg button', 'Colours');
  await ed.press('.clip-list button', 'New palette');
  await ed.wait('.dialog input');
  await ed.page.$eval('.dialog input', (i) => (i as HTMLInputElement).select());
  await ed.page.keyboard.type('red');
  await ed.page.keyboard.press('Enter');
  const red = await until(ed, (s) => s.palettes?.red !== undefined);
  await ed.waitText('.clip-list button[aria-pressed="true"]', 'red');
  await ed.frames(3);
  const first1 = await ed.page.$eval('.recolour input', (i) => {
    const input = i as HTMLInputElement;
    const from = input.getAttribute('aria-label')?.slice(0, 7) ?? '';
    // The window for choosing a colour belongs to the system: what comes out of it is put in here.
    input.value = '#ff00ff';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return from;
  });
  const pink = await until(ed, (s) => s.palettes?.red?.[first1] === '#ff00ff');
  await ed.frames(4);
  const drawn = await ed.page.$eval(PICTURE, (el) => {
    const c = el as HTMLCanvasElement;
    const { data } = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 255 && data[i + 3] === 255) n++;
    return n;
  });
  await ed.page.screenshot({ path: shotPath('sprites-colours.png') });
  report.check(
    A,
    'a new palette is another colouring of the picture, each colour of which can be changed and is seen at once',
    Object.keys(red?.palettes?.red ?? {}).length > 0 && pink !== undefined && drawn > 200,
    `made ${JSON.stringify(red?.palettes?.red)}; ${first1} is #ff00ff now, on ${drawn} pixels of the screen`,
  );

  // -- the character in the game --------------------------------------------------------------------------------
  await ed.press('.code-head .seg button', 'Clips');
  await ed.press('.clip-list button', 'walk');
  await ed.press('.sheet-side .actions button', 'Add to scene');
  const placed = (await ed.savedUntil((p) => entityNamed(p, 'Hero') !== undefined)) as Stored | undefined;
  const hero = entityNamed(placed, 'Hero');
  report.check(
    A,
    'Add to scene makes an entity that starts with the clip',
    JSON.stringify(hero?.components.SpriteAnimator) === '{"clip":"walk"}' && JSON.stringify(hero?.components.SpriteRenderer) === '{"atlas":"hero"}',
    JSON.stringify(hero?.components),
  );
  await ed.press('.clip-list button', 'walk');
  await ed.press('.code-head .seg button', 'Frames');
  await ed.press('.sheet-side .actions button', 'Use as the collision shape of Hero');
  const [bx, by, bw, bh] = heroBox() as [number, number, number, number];
  const want = { shape: 'rect', size: [bw, bh], offset: [bx + bw / 2 - 16, by + bh / 2 - 32] };
  const shaped = (await ed.savedUntil((p) => entityNamed(p, 'Hero')?.components.Collider2D !== undefined)) as Stored | undefined;
  report.check(
    A,
    'the solid part becomes the collision shape of the selected entity, seen from the pivot',
    JSON.stringify(entityNamed(shaped, 'Hero')?.components.Collider2D) === JSON.stringify(want),
    JSON.stringify(entityNamed(shaped, 'Hero')?.components.Collider2D),
  );
  await ed.press('.code-head .seg button', 'Colours');
  await ed.press('.clip-list button', 'red');
  await ed.press('.sheet-side .actions button', 'Use on Hero');
  const wears = (await ed.savedUntil((p) => (entityNamed(p, 'Hero')?.components.SpriteRenderer as { palette?: string })?.palette === 'red')) as
    | Stored
    | undefined;
  await ed.press('.sheet-side .actions button', 'Rename');
  await ed.wait('.dialog input');
  await ed.page.$eval('.dialog input', (i) => (i as HTMLInputElement).select());
  await ed.page.keyboard.type('party');
  await ed.page.keyboard.press('Enter');
  const party = (await ed.savedUntil((p) => (entityNamed(p, 'Hero')?.components.SpriteRenderer as { palette?: string })?.palette === 'party')) as
    | Stored
    | undefined;
  report.check(
    A,
    'the hero wears the palette, and goes on wearing it when it gets another name',
    wears !== undefined && party !== undefined && Object.keys(sheetOf(party)?.palettes ?? {}).join() === 'party',
    JSON.stringify(entityNamed(party, 'Hero')?.components.SpriteRenderer),
  );
  await ed.press('button', 'Play');
  await ed.wait('.play');
  await ed.waitText('.play', 'Pause', 30_000);
  await sleep(800);
  const moving = await pictures(ed, 3);
  await ed.page.screenshot({ path: shotPath('sprites-play.png') });
  const look = await ed.pixels(
    await ed.page.$eval('.play iframe', (f) => {
      const r = f.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    }),
  );
  let pinks = 0;
  for (let i = 0; i < look.data.length; i += 4) if (look.data[i]! > 200 && look.data[i + 1]! < 60 && look.data[i + 2]! > 200) pinks++;
  report.check(A, 'in the game the hero is seen in the colours of its palette', pinks > 100, `${pinks} pixels of the chosen colour`);
  report.check(A, 'the character walks in the game', moving >= 3, `${moving} different pictures of the middle of the game`);
  await ed.press('button', 'Stop');
  await ed.page.waitForFunction(() => !document.querySelector('.play'));
  report.check(A, 'after the game is stopped the sprite editor is still open', (await ed.page.$('.sheet-editor')) !== null, 'the sheet is where it was');
  await ed.place('scene');
  await ed.page.waitForFunction(() => !document.querySelector<HTMLElement>('.sheet-editor')?.offsetParent);

  report.check(
    A,
    'no errors, warnings or policy violations while doing all of it',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

/** The same editor under a finger: a phone-sized screen, driven with the browser's own touch events. */
export async function spritesTouch(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew(browser, base, PHONE);
  await ed.list();
  await addHero(ed);
  await openSheet(ed);
  await ed.page.screenshot({ path: shotPath('sprites-phone-frames.png') });
  const cdp = await ed.page.createCDPSession();
  type Pt = readonly [number, number];
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: readonly Pt[]): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i + 1 })) });
  };
  const between = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const tap = async (x: number, y: number): Promise<void> => {
    await ed.frames(3);
    await touch('touchStart', [await at(ed, x, y)]);
    await touch('touchEnd', []);
    await ed.frames(2);
  };
  const finger = async (from: Pt, to: Pt): Promise<void> => {
    await ed.frames(3);
    const [a, b] = [await at(ed, ...from), await at(ed, ...to)];
    await touch('touchStart', [a]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [between(a, b, i / 6)]);
    await touch('touchEnd', []);
    await ed.frames(2);
  };

  await tap(80, 16);
  report.check(A, 'phone: a tap picks the frame under the finger', (await pickedText(ed)) === 'Frame 2', (await legends(ed)).join(', '));

  // Two fingers over the picture, first 80 and then 160 pixels apart.
  const pixel = async (): Promise<number> => (await at(ed, 1, 0))[0] - (await at(ed, 0, 0))[0];
  const before = await pixel();
  const [mx, my] = await at(ed, 64, 16);
  const pair = (gap: number): Pt[] => [
    [mx - gap / 2, my],
    [mx + gap / 2, my],
  ];
  await touch('touchStart', pair(80).slice(0, 1));
  await touch('touchStart', pair(80));
  for (let i = 1; i <= 8; i++) await touch('touchMove', pair(80 + i * 10));
  await touch('touchEnd', []);
  await ed.frames(3);
  const after = await pixel();
  report.check(
    A,
    'phone: moving two fingers from 80 to 160 pixels apart doubles the picture, and cuts and picks nothing',
    Math.abs(after / before - 2) < 0.02 && (await pickedText(ed)) === 'Frame 2',
    `a pixel was ${before.toFixed(2)} wide and is ${after.toFixed(2)} wide; ${(await legends(ed)).join(', ')}`,
  );
  await ed.click('.sheet-zoom button[title="Show the whole picture"]');
  await ed.frames(3);

  await ed.press('.vp-bar button', 'Cut');
  await finger([3.4, 2.2], [20.6, 29.8]);
  const boxed = await until(ed, (s) => s.rects?.length === 5);
  report.check(A, 'phone: the Cut tool cuts the box a finger draws', JSON.stringify(boxed?.rects?.[4]) === '[3,2,18,28]', JSON.stringify(boxed?.rects));
  await ed.press('.vp-bar button', 'Pivot');
  await tap(32 + 15, 30);
  const pivot = await until(ed, (s) => s.pivot !== undefined || s.frameData !== undefined);
  report.check(A, 'phone: the Pivot tool puts the pivot under the finger', JSON.stringify(pivot?.pivot) === '[15,30]', JSON.stringify(pivot?.pivot));

  await ed.press('.code-head .seg button', 'Clips');
  await newClip(ed, 'walk');
  await tap(80, 16);
  const longer = await until(ed, (s) => s.clips?.walk?.frames.length === 6);
  report.check(
    A,
    'phone: a tap on a frame of the sheet adds it to the clip',
    JSON.stringify(longer?.clips?.walk?.frames) === '[0,1,2,3,4,2]',
    JSON.stringify(longer?.clips?.walk?.frames),
  );
  await sleep(300);
  await ed.page.screenshot({ path: shotPath('sprites-phone-clips.png') });
  const wide = await ed.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  report.check(A, 'phone: nothing is wider than the screen', wide <= 0, `${wide} px too wide`);
  report.check(A, 'phone: no errors or warnings', ed.problems.length === 0, clean(ed));
  await context.close();
}
