/**
 * Checks of the templates in a real browser (the `templates` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A scripted
 * person starts a project from a template and plays it, with the mouse on a desktop and with a finger on a phone-sized screen.
 */
import type { Browser } from 'puppeteer-core';
import { DESKTOP, type Ed, openEditor, PHONE, type Report, shotPath, sleep } from './editor-kit.ts';

const A = 'templates';

/** What the editor knows about the running game: its state and its variables. */
export interface Playing {
  phase: string;
  tick: number;
  vars: Record<string, unknown>;
}

export const playing = (ed: Ed): Promise<Playing> =>
  ed.page.$eval('.play-stage', (e) => {
    const d = (e as HTMLElement).dataset;
    return { phase: d.phase ?? '', tick: Number(d.tick || -1), vars: JSON.parse(d.status || '{}') as Record<string, unknown> };
  });

/** Waits until the game is as it should be, or until the time is over; what it was like then. */
export async function playedUntil(ed: Ed, ok: (s: Playing) => boolean, timeout = 15_000): Promise<Playing> {
  const end = Date.now() + timeout;
  for (;;) {
    const last = await playing(ed);
    if (ok(last) || Date.now() > end) return last;
    await sleep(50);
  }
}

/** Taps (or clicks) a place in the picture of the game, given in parts of its width and height. */
export async function tapGame(ed: Ed, phone: boolean, x = 0.5, y = 0.5): Promise<void> {
  const box = await ed.page.$eval('iframe.play-frame', (f) => {
    const r = f.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  const at = { x: box.x + box.w * x, y: box.y + box.h * y };
  await (phone ? ed.page.touchscreen.tap(at.x, at.y) : ed.page.mouse.click(at.x, at.y));
}

/** Taps a place in a picture of `width` by `height` pixels that is shown as large as the frame allows, in its middle (the setting "fit"). */
export async function tapPicture(ed: Ed, phone: boolean, [width, height]: [number, number], [x, y]: [number, number]): Promise<void> {
  const frame = await ed.page.$eval('iframe.play-frame', (f) => [f.clientWidth, f.clientHeight] as [number, number]);
  const scale = Math.min(frame[0] / width, frame[1] / height);
  await tapGame(ed, phone, 0.5 + ((x - width / 2) * scale) / frame[0], 0.5 + ((y - height / 2) * scale) / frame[1]);
}

type Side = 'left' | 'right' | 'up' | 'down';

/** What walks and presses the button in a game: the arrow keys and the space bar, or two fingers on the controls on the screen. */
interface Steer {
  /** One way, or two at the same time for one in between. */
  walk(...sides: Side[]): Promise<void>;
  button(down: boolean): Promise<void>;
  stop(): Promise<void>;
}

function keys(ed: Ed): Steer {
  const arrow = { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown' } as const;
  let held: (typeof arrow)[Side][] = [];
  const stop = async () => {
    for (const key of held) await ed.page.keyboard.up(key);
    held = [];
  };
  return {
    async walk(...sides) {
      await stop();
      held = sides.map((side) => arrow[side]);
      for (const key of held) await ed.page.keyboard.down(key);
    },
    button: (down) => (down ? ed.page.keyboard.down('Space') : ed.page.keyboard.up('Space')),
    stop,
  };
}

async function fingers(ed: Ed): Promise<Steer> {
  const cdp = await ed.page.createCDPSession();
  const box = await ed.page.$eval('iframe.play-frame', (f) => {
    const r = f.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  // Chrome is told what one finger does: it comes down, moves, or is lifted. The others stay as they are.
  const [STICK, BUTTON] = [0, 1];
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', id: number, at: { x: number; y: number }) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ ...at, id }] });
  // The stick is where the finger comes down in the left half; the first button is in the corner at the lower right.
  const from = { x: box.x + box.w * 0.2, y: box.y + box.h * 0.75 };
  const way = { left: [-52, 0], right: [52, 0], up: [0, -52], down: [0, 52] } as const;
  const corner = { x: box.x + box.w - 48, y: box.y + box.h - 48 };
  let stick: { x: number; y: number } | undefined;
  return {
    async walk(...sides) {
      if (!stick) await send('touchStart', STICK, from);
      stick = { x: from.x, y: from.y };
      for (const side of sides) stick = { x: stick.x + way[side][0], y: stick.y + way[side][1] };
      await send('touchMove', STICK, stick);
    },
    async button(down) {
      await send(down ? 'touchStart' : 'touchEnd', BUTTON, corner);
    },
    async stop() {
      if (stick) await send('touchEnd', STICK, stick);
      stick = undefined;
    },
  };
}

/** Starts a project from a template and waits for its scene. `before` runs in the page before anything else. */
export async function openTemplate(browser: Browser, base: string, title: string, phone: boolean, before?: string): Promise<Ed> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { viewport: phone ? PHONE : DESKTOP, ...(before === undefined ? {} : { before }) });
  await ed.press('button', 'New project');
  await ed.press('.dialog button.choice', title);
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
  return ed;
}

/** What is done in each game to see that it is alive, and how it is known. */
const GAMES: readonly { title: string; play(ed: Ed, phone: boolean): Promise<string>; ok(seen: string): boolean; what: string }[] = [
  {
    title: 'Fox Dash',
    what: 'a tap begins the run, another one makes the fox jump, and a fox that is not helped has no hearts left in the end',
    async play(ed, phone) {
      await tapGame(ed, phone);
      const run = await playedUntil(ed, (s) => Number(s.vars.metres) >= 8);
      await tapGame(ed, phone);
      await sleep(250);
      await ed.page.screenshot({ path: shotPath(`templates-fox-dash-${phone ? 'phone' : 'desktop'}.png`) });
      const over = await playedUntil(ed, (s) => s.vars.state === 'over', 40_000);
      return `${run.vars.state} at ${run.vars.metres} m; ${over.vars.state} with ${over.vars.hearts} hearts`;
    },
    ok: (seen) => /^run at \d+ m; over with 0 hearts$/.test(seen),
  },
  {
    title: 'Tin Garden',
    what: 'walking opens the first flower and takes the title away, and a jump gets the robot onto the step where the next one is',
    async play(ed, phone) {
      const steer = phone ? await fingers(ed) : keys(ed);
      await steer.walk('right');
      const first = await playedUntil(ed, (s) => s.vars.flowers === 1);
      // The step stops the robot, so it does not matter when the button is pressed.
      await sleep(1200);
      const before = await playing(ed);
      await steer.button(true);
      const second = await playedUntil(ed, (s) => s.vars.flowers === 2, 3000);
      await steer.button(false);
      await ed.page.screenshot({ path: shotPath(`templates-tin-garden-${phone ? 'phone' : 'desktop'}.png`) });
      await steer.stop();
      return `flowers ${first.vars.flowers}, ${before.vars.flowers}, ${second.vars.flowers} of ${second.vars.of}; started ${first.vars.started}, hearts ${second.vars.hearts}`;
    },
    ok: (seen) => seen === 'flowers 1, 1, 2 of 13; started true, hearts 3',
  },
  {
    title: 'Moon Under the Hill',
    what: 'holding "up" leads the mouse along the path to the door in the hill, the button says that it is locked, and the mouse walks away only when that has been read',
    async play(ed, phone) {
      const steer = phone ? await fingers(ed) : keys(ed);
      const press = async () => {
        await steer.button(true);
        await sleep(60);
        await steer.button(false);
      };
      const atDoor = (s: Playing) => Number(s.vars.front) > 0;
      await steer.walk('up');
      const met = await playedUntil(ed, atDoor, 30_000);
      await press();
      await steer.walk('down');
      await sleep(2500);
      const reads = await playing(ed);
      await ed.page.screenshot({ path: shotPath(`templates-moon-under-the-hill-${phone ? 'phone' : 'desktop'}.png`) });
      await press();
      const gone = await playedUntil(ed, (s) => !atDoor(s), 5000);
      await steer.stop();
      const [came, stayed, left] = [atDoor(met), atDoor(reads), !atDoor(gone)];
      return `${came ? 'came to' : 'did not find'} the door, ${stayed ? 'stood' : 'did not stand'} there to read, ${left ? 'walked' : 'did not walk'} away; key ${gone.vars.key}`;
    },
    ok: (seen) => seen === 'came to the door, stood there to read, walked away; key false',
  },
  {
    title: 'Where the Wind Sleeps',
    what: 'the button begins, "up" and "left" at the same time lead over the beach to the first breeze, and the hero can stop there',
    async play(ed, phone) {
      const steer = phone ? await fingers(ed) : keys(ed);
      await steer.button(true);
      const begun = await playedUntil(ed, (s) => s.vars.state === 'play');
      await steer.button(false);
      await steer.walk('up', 'left');
      const met = await playedUntil(ed, (s) => s.vars.found === 1, 20_000);
      await steer.stop();
      await sleep(900);
      await ed.page.screenshot({ path: shotPath(`templates-where-the-wind-sleeps-${phone ? 'phone' : 'desktop'}.png`) });
      const after = await playedUntil(ed, (s) => s.vars.missing === 7, 3000);
      return `${begun.vars.state}: found ${met.vars.found}, ${after.vars.missing} are missing`;
    },
    ok: (seen) => seen === 'play: found 1, 7 are missing',
  },
  {
    title: 'Treasure Trail',
    what: 'a tap on "1 player" begins, taps roll the die and answer the cards, and the computer plays the two others in between',
    async play(ed, phone) {
      const picture: [number, number] = [256, 224];
      await tapPicture(ed, phone, picture, [74, 156]);
      const begun = await playedUntil(ed, (s) => s.vars.state === 'play');
      const turns: unknown[] = [begun.vars.turn];
      const squares = (s: Playing): number[] => (Array.isArray(s.vars.squares) ? (s.vars.squares as number[]) : []);
      // A tap rolls the die, turns a page, or chooses the first answer, which is where the finger comes down.
      for (const end = Date.now() + 60_000; Date.now() < end; ) {
        await tapPicture(ed, phone, picture, [128, 68]);
        const now = await playedUntil(ed, (s) => s.vars.turn !== turns.at(-1), 700);
        if (now.vars.turn !== turns.at(-1)) turns.push(now.vars.turn);
        if (turns.length === 2) await ed.page.screenshot({ path: shotPath(`templates-treasure-trail-${phone ? 'phone' : 'desktop'}.png`) });
        if (turns.length > 3) break;
      }
      const seen = await playing(ed);
      return `${begun.vars.state}: ${turns.join(', ')}; ${squares(seen).filter((n) => n > 0).length} have moved`;
    },
    ok: (seen) => /^play: Cat, Rabbit, Frog, Cat; [23] have moved$/.test(seen),
  },
  {
    title: 'Lantern Night',
    what: 'taps begin the story, turn its pages and pick answers up to an ending, and the title knows which one was found',
    async play(ed, phone) {
      const picture: [number, number] = [256, 224];
      await tapPicture(ed, phone, picture, [128, 132]);
      const scenes = [(await playedUntil(ed, (s) => s.vars.scene === 'story')).vars.scene];
      // A tap where the first answer stands picks it, and before that it turns the page.
      for (const end = Date.now() + 90_000; Date.now() < end; ) {
        await tapPicture(ed, phone, picture, [128, 67]);
        const now = await playedUntil(ed, (s) => s.vars.scene !== scenes.at(-1), 300);
        if (now.vars.scene !== scenes.at(-1)) scenes.push(now.vars.scene);
        // Somebody talks to Bram by now.
        if (now.tick > 700 && now.tick < 760) await ed.page.screenshot({ path: shotPath(`templates-lantern-night-${phone ? 'phone' : 'desktop'}.png`) });
        if (scenes.length > 2) break;
      }
      const { vars } = await playedUntil(ed, (s) => s.vars.found === 1, 1000);
      return `${scenes.join(', ')}; "${vars.ending}", ${vars.found} of 3`;
    },
    ok: (seen) => seen === 'story, ending, main; "A light on the river", 1 of 3',
  },
];

/** With `--game <title>`, only that one is played: enough while one works on it. */
const wanted = process.argv.includes('--game') ? process.argv[process.argv.indexOf('--game') + 1] : undefined;

export async function templates(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const games = GAMES.filter(({ title }) => !wanted || title === wanted);
  if (games.length === 0) throw new Error(`there is no game called "${wanted}"`);
  for (const game of games)
    for (const phone of [false, true]) {
      const ed = await openTemplate(browser, base, game.title, phone);
      await ed.press(phone ? '.tabs button' : '.topbar button', 'Play');
      // Nobody presses anything in the first half second, and a title may leave out what comes that early: it can be the key that pressed Play.
      const begun = await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 30, 30_000);
      const seen = begun.phase === 'running' ? await game.play(ed, phone) : `the game is ${begun.phase}`;
      report.check(A, `${game.title}, ${phone ? 'with a finger on a phone-sized screen' : 'with the mouse'}: ${game.what}`, game.ok(seen), seen);
      report.check(A, `${game.title}: no errors on the page (${phone ? 'phone' : 'desktop'})`, ed.problems.length === 0, clean(ed));
      await ed.page.browserContext().close();
    }
}
