/**
 * Checks of saved games in the editor, in a real browser (the `saves` group of `editor-check.ts`). A scripted person puts a hero and a save point into an
 * empty game, walks to the save point, goes on from there, and has the editor forget it; on a phone they go on with a story.
 */
import type { Browser } from 'puppeteer-core';
import { openTemplate, playedUntil, tapGame, tapPicture } from './editor-check-templates.ts';
import { DESKTOP, type Ed, entityNamed, openNew2D, type Report, shotPath, sleep } from './editor-kit.ts';

const A = 'saves';

const lines = (ed: Ed): Promise<string[]> => ed.page.$$eval('.console-list .line-text', (l) => l.map((e) => e.textContent ?? ''));
const consoleSays = (ed: Ed, words: string, timeout = 10_000): Promise<boolean> =>
  ed.page
    .waitForFunction(
      (w: string) => [...document.querySelectorAll('.console-list .line-text')].some((e) => (e.textContent ?? '').includes(w)),
      { timeout },
      words,
    )
    .then(() => true)
    .catch(() => false);
/** The button beside Restart that is only there when the game has kept something. */
const KEPT = '.play-bar .menu-box > button';
const entries = (ed: Ed): Promise<string[]> => ed.page.$$eval('.play-bar .menu .name', (l) => l.map((e) => e.textContent ?? ''));

/**
 * Opens the menu of that button and lets it settle. The game takes the keyboard when it begins or is pressed, and the page hears of it later on a busy
 * computer: a menu that is opened in between is closed again. No hand is as quick as this program.
 */
async function openKept(ed: Ed): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await sleep(500);
    await ed.click(KEPT);
    const open = await ed.page
      .waitForSelector('.play-bar .menu', { timeout: 3000 })
      .then(() => true)
      .catch(() => false);
    await sleep(200);
    if (open && (await ed.page.$('.play-bar .menu')) !== null) return;
  }
  throw new Error('the menu of the saved game does not open');
}

async function hold(ed: Ed, key: 'ArrowRight' | 'ArrowLeft', until: () => Promise<boolean>): Promise<boolean> {
  await ed.page.keyboard.down(key);
  const done = await until();
  await ed.page.keyboard.up(key);
  return done;
}

export async function saves(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew2D(browser, base, DESKTOP);
  await ed.addThing('Hero seen from the side');
  await ed.addThing('Save point');
  await ed.until(() => (document.querySelector('#entity-name') as HTMLInputElement | null)?.value === 'Save point', 8000, 'the save point to be selected');
  // The hero stands at 160, 168; the save point comes onto the same floor, a few steps to the right of it.
  await ed.type('input[aria-label="Position x"]', '220');
  await ed.type('input[aria-label="Position y"]', '168');
  // Both numbers are typed without a pause: the second must not send the first one as it was.
  const placed = await ed.savedUntil((p) => JSON.stringify(p).includes('[220,168]'));
  if (!JSON.stringify(placed).includes('[220,168]'))
    throw new Error(`the save point was not put where it was typed: ${JSON.stringify(entityNamed(await ed.saved(), 'Save point')?.components.Transform2D)}`);
  await ed.page.screenshot({ path: shotPath('saves-point.png') });

  await ed.press('.topbar button', 'Play');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 20);
  const nothing = await ed.page.$(KEPT);
  const saved = await hold(ed, 'ArrowRight', () => consoleSays(ed, 'Saved in main at Save point.', 30_000));
  report.check(
    A,
    'a hero and a save point from the list of things are enough: walking onto it saves the game, and the console says where',
    nothing === null && saved,
    (await lines(ed)).slice(-3).join(' / '),
  );

  await openKept(ed);
  const offered = await entries(ed);
  await ed.page.screenshot({ path: shotPath('saves-menu.png') });
  await ed.press('.play-bar .menu button', 'Go on in main at Save point');
  const goesOn = await consoleSays(ed, 'Goes on in main at Save point.');
  const early = await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5);
  await ed.page.screenshot({ path: shotPath('saves-goes-on.png') });
  report.check(
    A,
    'the button beside Restart goes on from there: the game begins again, at the save point',
    goesOn && offered.join() === 'Go on in main at Save point,Forget it and start again' && early.tick < 200,
    `offered: ${offered.join(' | ')}; step ${early.tick} after it`,
  );

  // Stopped, it can be found like every other thing that can be done.
  await ed.press('.topbar button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 5000, 'the game to be gone');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('k');
  await ed.page.keyboard.up('Control');
  await ed.wait('.palette');
  await ed.page.keyboard.type('saved game');
  await ed.press('.palette-row', 'Play from the saved game');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5 && s.tick < 200);
  const again = await consoleSays(ed, 'Goes on in main at Save point.');
  report.check(A, 'after Stop, "Find or do" has "Play from the saved game", and it does', again, (await lines(ed)).slice(-3).join(' / '));

  // The menu closes when the game is pressed, which this page does not hear.
  await openKept(ed);
  await tapGame(ed, false, 0.5, 0.3);
  const closed = await ed.page
    .waitForFunction(() => document.querySelector('.play-bar .menu') === null, { timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  await openKept(ed);
  await ed.press('.play-bar .menu button', 'Forget it and start again');
  // The game from before may still be seen for a moment, and it is not older than the new one.
  await ed.until(() => document.querySelector('.play-bar .menu-box > button') === null, 15_000, 'the button for the saved game to be gone');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5 && s.tick < 200);
  const left = await ed.page.$(KEPT);
  report.check(
    A,
    'a press in the game closes the menu, and what was saved can be forgotten: the button is gone and the game begins from the start',
    closed && left === null && !(await lines(ed)).some((l) => l.startsWith('Goes on')),
    (await lines(ed)).join(' / '),
  );
  report.check(A, 'no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();

  await storyGoesOn(browser, base, report, clean);
}

/** Lantern Night on a phone: some lines are read, and the game goes on with the passage where it was saved. */
async function storyGoesOn(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const ed = await openTemplate(browser, base, 'Lantern Night', true);
  await ed.press('.tabs button', 'Play');
  await playedUntil(ed, (s) => s.phase === 'running' && s.vars.scene === 'main' && s.tick > 60);
  const picture: [number, number] = [256, 224];
  await tapPicture(ed, true, picture, [128, 132]);
  await playedUntil(ed, (s) => s.vars.scene === 'story');
  // A tap where the first answer stands picks it, and before that it turns the page.
  for (const end = Date.now() + 40_000; Date.now() < end && (await ed.page.$(KEPT)) === null; await sleep(250)) await tapPicture(ed, true, picture, [128, 67]);
  await ed.page.screenshot({ path: shotPath('saves-phone.png') });
  const button = await ed.page.$(KEPT);
  let readable = false;
  if (button) {
    await openKept(ed);
    await sleep(250);
    // On a small screen the buttons of the bar show only their icons. The entries of the menu say what they are.
    readable = await ed.page.$$eval('.play-bar .menu .name', (l) => l.length > 0 && l.every((e) => e.getBoundingClientRect().width > 60));
    await ed.page.screenshot({ path: shotPath('saves-phone-menu.png') });
    await ed.press('.play-bar .menu button', 'Go on in story');
  }
  const now = await playedUntil(ed, (s) => s.phase === 'running' && s.vars.scene === 'story' && s.tick < 300 && s.tick > 10);
  await ed.page.screenshot({ path: shotPath('saves-phone-goes-on.png') });
  report.check(
    A,
    'on a phone, a story that was saved goes on in its own scene, without the title; the menu says so in words',
    button !== null && readable && now.vars.scene === 'story' && now.tick < 300,
    `scene ${String(now.vars.scene)}, step ${now.tick}; ${readable ? 'the entries have names' : 'the entries have no names'}`,
  );
  report.check(A, 'no errors on the page of the phone', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await ed.page.browserContext().close();
}
