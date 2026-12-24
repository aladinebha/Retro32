/**
 * The exit of Phase 6 for a 2D character (the `figures` group of `editor-check.ts`): "a user can create a basic animated 2D character … without leaving
 * the browser". A program stands in for the user: it brings in a sheet that somebody has drawn, makes the clips, presses "Use as hero", and plays. It
 * writes no script and changes no number. What the figure does is read from the picture of the running game: where its hat is, which way its face looks,
 * how far its legs are apart, and whether its arms are up. The same is done on a phone-sized screen with taps and fingers.
 *
 * The 3D character that is made by hand is in the `characters` group.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePng, type ImageData8 } from '@retro32/runtime';
import type { Browser } from 'puppeteer-core';
import { addAssetToScene, finger, frameRect, hit, leftPanel, newProject, running, saved } from './editor-check-scenario.ts';
import { chooseFile } from './editor-check-zip.ts';
import { type Ed, entityNamed, openEditor, PHONE, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

type Rgb = readonly [number, number, number];
/** Colours that neither the engine's tiles nor the editor have. */
const COLOURS = {
  hat: [255, 96, 0],
  skin: [232, 180, 140],
  face: [0, 176, 240],
  body: [96, 88, 120],
  legs: [120, 60, 255],
  arms: [0, 255, 160],
} as const satisfies Record<string, Rgb>;
type Part = keyof typeof COLOURS;
const LETTERS: Record<string, Part> = { o: 'hat', s: 'skin', b: 'face', g: 'body', v: 'legs', a: 'arms' };

const HEAD = ['......oooo......', '.....oooooo.....', '.....sssbbb.....', '.....sssbbb.....'];
const BODY = ['.....gggggg.....', '.....gggggg.....', '.....gggggg.....', '.....gggggg.....'];
const EMPTY = '................';
/** Two pictures of standing, four of walking, one of jumping. The figure looks to the right. */
const FIGURE: readonly (readonly string[])[] = [
  [EMPTY, EMPTY, EMPTY, EMPTY, ...HEAD, ...BODY, ...Array(4).fill('.....vv..vv.....')],
  [EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, ...HEAD, ...BODY, ...Array(3).fill('.....vv..vv.....')],
  [EMPTY, EMPTY, EMPTY, EMPTY, ...HEAD, ...BODY, ...Array(4).fill('..vv........vv..')],
  [EMPTY, EMPTY, EMPTY, EMPTY, ...HEAD, ...BODY, ...Array(4).fill('....vv....vv....')],
  [EMPTY, EMPTY, EMPTY, EMPTY, ...HEAD, ...BODY, ...Array(4).fill('......vvvv......')],
  [EMPTY, EMPTY, EMPTY, EMPTY, ...HEAD, ...BODY, ...Array(4).fill('...vv......vv...')],
  [EMPTY, EMPTY, ...HEAD.map((l) => `..aa${l.slice(4, 12)}aa..`), ...BODY, '.....vv..vv.....', '.....vv..vv.....', EMPTY, EMPTY, EMPTY, EMPTY],
];

/** The figure as an artist would hand it in: 32 pixels for each picture, side by side, on magenta paper. */
function sheet(): ImageData8 {
  const [w, h] = [FIGURE.length * 32, 32];
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const part = LETTERS[FIGURE[x >> 5]?.[y >> 1]?.[(x & 31) >> 1] ?? ''];
      data.set([...(part ? COLOURS[part] : [255, 0, 255]), 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data };
}

/** What can be seen of the figure in the picture of the game. Lengths are in widths of its hat, which is 12 pixels wide in the sheet. */
interface Look {
  /** Where the hat is, in parts of the picture. */
  x: number;
  y: number;
  looks: 'right' | 'left' | undefined;
  /** How far the legs are apart, from outside to outside. */
  legs: number;
  /** The highest part of the face, seen from the feet: it is lower when the figure breathes in. */
  tall: number;
  armsUp: boolean;
  /** Where the coin is, in parts of the picture. */
  coin: number | undefined;
}
const near = (a: readonly number[], b: Rgb): boolean => a.length >= 3 && b.every((v, i) => Math.abs(v - (a[i] as number)) <= 10);

async function look(ed: Ed): Promise<Look | undefined> {
  // A phone has several pixels of the screen for one of the page: this counts those of the screen.
  const px = await ed.pixels(await frameRect(ed));
  const seen = new Map<Part | 'coin', { n: number; sx: number; x0: number; x1: number; y0: number; y1: number }>();
  const [w, h] = [px.width, px.height];
  for (let y = 1; y < h - 1; y += 2)
    for (let x = 1; x < w - 1; x += 2) {
      const c = px.at(x, y);
      // The coin is the only thing here that is golden.
      const golden = (c[0] ?? 0) > 200 && (c[1] ?? 0) > 150 && (c[2] ?? 0) < 110;
      const part = golden ? 'coin' : (Object.keys(COLOURS) as Part[]).find((k) => near(c, COLOURS[k]));
      if (!part) continue;
      const s = seen.get(part) ?? { n: 0, sx: 0, x0: x, x1: x, y0: y, y1: y };
      seen.set(part, { n: s.n + 1, sx: s.sx + x, x0: Math.min(s.x0, x), x1: Math.max(s.x1, x), y0: Math.min(s.y0, y), y1: Math.max(s.y1, y) });
    }
  const [hat, skin, face, legs, coin] = (['hat', 'skin', 'face', 'legs', 'coin'] as const).map((k) => seen.get(k));
  if (!hat || !legs) return undefined;
  const unit = hat.x1 - hat.x0 + 2;
  const middle = (s: { n: number; sx: number }): number => s.sx / s.n;
  return {
    x: middle(hat) / w,
    y: hat.y0 / h,
    looks: skin && face ? (middle(face) > middle(skin) ? 'right' : 'left') : undefined,
    legs: Math.round(((legs.x1 - legs.x0 + 2) / unit) * 10) / 10,
    tall: Math.round(((legs.y1 - hat.y0 + 2) / unit) * 10) / 10,
    armsUp: (seen.get('arms')?.n ?? 0) > 6,
    coin: coin && coin.n > 6 ? middle(coin) / w : undefined,
  };
}

/** Looks at the figure again and again for some time, or until there was enough to see. */
async function watch(ed: Ed, ms: number, enough: (seen: Look[]) => boolean): Promise<Look[]> {
  const seen: Look[] = [];
  for (const end = Date.now() + ms; Date.now() < end && !enough(seen); await sleep(25)) {
    const l = await look(ed);
    if (l) seen.push(l);
  }
  return seen;
}
/** At half the speed: a picture of the screen takes a quarter of a second here, and a step of the figure only an eighth. */
const slowly = async (ed: Ed): Promise<void> => void (await ed.page.select('select[aria-label=Speed]', '0.5'));
const kinds = <T>(all: readonly T[]): number => new Set(all).size;
const short = (all: readonly Look[]): string =>
  all
    .slice(-8)
    .map((l) => `${l.looks ?? '?'} legs ${l.legs}${l.armsUp ? ' arms up' : ''} coin ${l.coin?.toFixed(2) ?? '-'}`)
    .join('; ');

type Clips = Record<string, { frames: number[] }>;
const clipsIn = (p: SavedProject | undefined): Clips =>
  ((p as { assets?: { id: string; clips?: Clips }[] } | undefined)?.assets?.find((a) => a.id === 'little-man')?.clips ?? {}) as Clips;

export async function figures(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string, phone: boolean): Promise<void> {
  const A = phone ? 'a drawn hero (phone)' : 'a drawn hero';
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, phone ? { viewport: PHONE } : {});
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  const cdp = await finger(ed);
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  };
  const press = (selector: string, text: string): Promise<void> => hit(ed, phone, selector, text);
  await ed.wait('.library');
  await newProject(ed, phone, 'Little Man', 'Empty 2D game');

  // -- the picture ---------------------------------------------------------------------------------------------------------------
  const file = join(mkdtempSync(join(tmpdir(), 'r32-figures-')), 'Little Man.png');
  writeFileSync(file, encodePng(sheet()));
  await leftPanel(ed, 'Assets');
  await press('.toolbar button', 'Add asset');
  await chooseFile(ed, () => press('.dialog button', 'Choose a picture'), file);
  await ed.wait('.picture-form');
  await ed.frames(4);
  await press('.picture-form button', 'Bring in');
  await ed.wait('.sheet-editor');
  await ed.page.waitForSelector('.sheet-area canvas[data-drawn="yes"]', { timeout: 10_000 });

  // -- its clips: the frames are picked with Several, and then get a name ------------------------------------------------------------
  const pick = async (frames: readonly number[]): Promise<void> => {
    await press('.sheet-editor .seg button', 'Frames');
    if ((await ed.page.$('.sheet-editor button[aria-pressed="true"][title^="Taps add"]')) === null) await press('.sheet-editor button', 'Several');
    for (const f of frames) {
      await ed.frames(3);
      const [x, y] = await ed.page.$eval(
        '.sheet-area canvas',
        (c, px) => (c as HTMLCanvasElement & { sheetPoint(x: number, y: number): [number, number] }).sheetPoint(px, 16),
        f * 32 + 16,
      );
      if (phone) {
        await touch('touchStart', [{ x, y }]);
        await touch('touchEnd', []);
      } else await ed.page.mouse.click(x, y);
      await ed.frames(2);
    }
  };
  const clips: Record<string, number[]> = { idle: [0, 1], walk: [2, 3, 4, 5], jump: [6] };
  let before: readonly number[] = [];
  for (const [name, frames] of Object.entries(clips)) {
    // A second tap on a frame takes it out again: the ones from before go, and one picked frame alone would be read as "looked at".
    await pick([...before, ...frames]);
    before = frames;
    await press('.sheet-editor .seg button', 'Clips');
    await press('.clip-list button', 'New clip');
    await ed.wait('.dialog input');
    await ed.page.$eval('.dialog input', (i) => (i as HTMLInputElement).select());
    await ed.page.keyboard.type(name);
    await ed.page.keyboard.press('Enter');
    await ed.waitText('.clip-list button[aria-pressed="true"]', name);
    // A sheet of few frames gives them all to a clip for which less than two were picked: what is too much is taken out.
    for (let n = clipsIn(await ed.savedUntil((p) => clipsIn(p)[name] !== undefined))[name]?.frames.length ?? 0; n > frames.length; n--) {
      const wrong = (clipsIn(await ed.savedUntil((p) => clipsIn(p)[name]?.frames.length === n))[name]?.frames ?? []).findIndex((f) => !frames.includes(f));
      const row = await ed.wait(`.clip-strip li:nth-child(${wrong + 1}) button`);
      await row.evaluate((e) => e.scrollIntoView({ block: 'center' }));
      if (phone) await row.tap();
      else await row.click();
      await press('.sheet-side .actions button', 'Take out');
    }
    await ed.savedUntil((p) => clipsIn(p)[name]?.frames.join() === frames.join());
  }
  const drawn = clipsIn(await ed.savedUntil((p) => clipsIn(p).jump?.frames.join() === '6'));
  report.check(
    A,
    'a sheet that somebody drew is brought in, and gets clips for standing, walking and jumping by picking its pictures',
    Object.entries(clips).every(([n, f]) => drawn[n]?.frames.join() === f.join()),
    JSON.stringify(drawn),
  );

  // -- the hero -----------------------------------------------------------------------------------------------------------------
  await press('.sheet-side .actions button', 'Use as hero');
  const made = await ed.savedUntil((p) => entityNamed(p, 'Hero') !== undefined);
  const hero = entityNamed(made, 'Hero');
  const props = (hero?.components.Script as { props?: Record<string, unknown> } | undefined)?.props;
  const [, solid] = (hero?.components.Collider2D as { size?: [number, number] } | undefined)?.size ?? [0, 0];
  report.check(
    A,
    'Use as hero makes a character out of it, in one change: it knows its three clips, its box is as high as the figure, it has a floor to stand on, and the camera follows it',
    JSON.stringify(props) === '{"idle":"idle","walk":"walk","jump":"jump"}' &&
      solid === 24 &&
      entityNamed(made, 'Floor') !== undefined &&
      made?.scenes[0]?.entities.some((e) => (e.components.Camera2D as { follow?: number } | undefined)?.follow === hero?.id) === true,
    `settings ${JSON.stringify(props)}; box ${JSON.stringify(hero?.components.Collider2D)}; scene: ${made?.scenes[0]?.entities.map((e) => e.name).join(', ')}`,
  );
  await ed.place('scene');
  // Something that stays where it is, to see by it that the figure moves.
  await addAssetToScene(ed, phone, 'Add coin as a sprite sheet', 'coin');
  await ed.savedUntil((p) => entityNamed(p, 'Coin') !== undefined);
  await saved(ed);
  await ed.page.screenshot({ path: shotPath(`figures-${phone ? 'phone' : 'desktop'}-scene.png`) });

  // -- the game ----------------------------------------------------------------------------------------------------------------
  let from = { x: 0, y: 0 };
  let holding = false;
  const go = async (way: -1 | 0 | 1): Promise<void> => {
    if (!phone) {
      await ed.page.keyboard.up('ArrowRight');
      await ed.page.keyboard.up('ArrowLeft');
      if (way !== 0) await ed.page.keyboard.down(way > 0 ? 'ArrowRight' : 'ArrowLeft');
      return;
    }
    if (holding) await touch('touchEnd', []);
    holding = way !== 0;
    if (!holding) return;
    const box = await frameRect(ed);
    from = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.5 };
    await touch('touchStart', [from]);
    for (let i = 1; i <= 4; i++) await touch('touchMove', [{ x: from.x + way * i * 14, y: from.y }]);
  };
  /** Presses the button for jumping, or lets it go. Never while a picture is taken: on a phone's screen the browser then sends the finger somewhere else. */
  const jump = async (down: boolean): Promise<void> => {
    if (!phone) return void (await (down ? ed.page.keyboard.down('Space') : ed.page.keyboard.up('Space')));
    if (!down) return void (await touch('touchEnd', []));
    const box = await frameRect(ed);
    // The first button is in the corner at the lower right.
    await touch('touchStart', [{ x: box.x + box.width - 48, y: box.y + box.height - 48 }]);
  };
  const bar = phone ? '.tabs button' : '.topbar button';
  await press(bar, 'Play');
  await running(ed);
  await slowly(ed);
  const stands = await watch(ed, 8000, (s) => kinds(s.map((l) => l.tall)) > 1 && s.length > 4);
  const first = stands.at(-1);
  report.check(
    A,
    'in the game it stands in the middle, looks to the right, and breathes: both of its pictures for standing are seen',
    first !== undefined &&
      Math.abs(first.x - 0.5) < 0.05 &&
      stands.every((l) => l.looks === 'right' && !l.armsUp && l.legs === stands[0]?.legs) &&
      kinds(stands.map((l) => l.tall)) === 2,
    `${stands.length} looks: ${short(stands)}`,
  );
  await go(1);
  // Where the coin was seen first and last: it is out of sight while the hero stands in front of it or is far away from it.
  const coins = (s: readonly Look[]): number[] => s.flatMap((l) => (l.coin === undefined ? [] : [l.coin]));
  const right = await watch(ed, 12_000, (s) => kinds(s.map((l) => l.legs)) >= 4 && (coins(s).at(-1) ?? 1) < (first?.coin ?? 0) - 0.12);
  if (!phone) await ed.page.screenshot({ path: shotPath('figures-desktop-walk.png') });
  await go(-1);
  await sleep(150);
  const left = await watch(ed, 16_000, (s) => kinds(s.map((l) => l.legs)) >= 4 && (coins(s).at(-1) ?? 0) > (coins(s)[0] ?? 1) + 0.12);
  await go(0);
  const [away, back] = [(first?.coin ?? 0) - (coins(right).at(-1) ?? 1), (coins(left).at(-1) ?? 0) - (coins(left)[0] ?? 1)];
  report.check(
    A,
    `${phone ? 'a finger that is dragged to the right and to the left makes' : 'the arrow keys make'} it walk to both sides: all four pictures of its steps are seen, it looks where it goes, and the coin goes by the other way`,
    kinds(right.map((l) => l.legs)) >= 4 &&
      kinds(left.map((l) => l.legs)) >= 4 &&
      right.slice(1).every((l) => l.looks === 'right') &&
      left.every((l) => l.looks === 'left') &&
      away > 0.1 &&
      back > 0.1,
    `to the right: ${short(right)} | to the left: ${short(left)}`,
  );
  await sleep(500);
  const ground = await look(ed);
  await jump(true);
  const up = await watch(ed, 3000, (s) => s.some((l) => l.armsUp));
  await jump(false);
  const air = [...up, ...(await watch(ed, 5000, (s) => s.length >= 3 && s.slice(-3).every((l) => !l.armsUp)))];
  if (phone) await ed.page.screenshot({ path: shotPath('figures-phone-game.png') });
  report.check(
    A,
    `${phone ? 'the jump button on the screen' : 'the space bar'} makes it jump with its arms up, and it stands on the floor again afterwards`,
    ground?.armsUp === false && air.some((l) => l.armsUp) && air.at(-1)?.armsUp === false && air.at(-1)?.legs === ground.legs,
    short(air),
  );
  await press(bar, 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');

  // -- another day ----------------------------------------------------------------------------------------------------------------
  await saved(ed);
  const url = ed.page.url();
  await ed.page.goto('about:blank');
  await ed.page.goto(url, { waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
  await press(bar, 'Play');
  await running(ed, 'the game of the page that was opened again');
  await slowly(ed);
  await go(1);
  const again = await watch(ed, 12_000, (s) => kinds(s.map((l) => l.legs)) >= 4);
  await go(0);
  await press(bar, 'Stop');
  report.check(A, 'after the page was closed and opened again it is still there and walks', kinds(again.map((l) => l.legs)) >= 4, short(again));
  report.check(
    A,
    'the run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}
