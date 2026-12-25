/**
 * Checks of publishing, in a real browser (the `publish` group of `editor-check.ts`). A person publishes a game from the editor; what the browser saved is unpacked
 * by another program, put into a folder of another website, and played there on a phone. An empty game is not called good.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser } from 'puppeteer-core';
import { openTemplate } from './editor-check-templates.ts';
import { downloadsTo, newDownload, snapshot } from './editor-check-zip.ts';
import { DESKTOP, type Ed, openNew2D, PHONE, type Report, shotPath } from './editor-kit.ts';
import { staticHandler } from './static-server.ts';

const A = 'publish';
const SECRET = 'The bell was never lost: QX7-canary.';
const TITLE = 'Moon Under the Hill';

async function open(ed: Ed): Promise<void> {
  await ed.click('.project-name button');
  await ed.press('.project-name .menu button', 'Publish the game');
  await ed.wait('.dialog.publish');
}
const over = (ed: Ed): Promise<unknown> => ed.page.waitForSelector('.dialog.publish .findings, .dialog.publish [role=alert]', { timeout: 90_000 });
const found = (ed: Ed): Promise<string[]> =>
  ed.page.$$eval('.dialog.publish .findings .finding > span, .dialog.publish [role=alert]', (l) => l.map((e) => e.textContent ?? ''));

/** The buttons and fields of the window that a finger cannot hit, or that are outside of the screen. */
const small = (ed: Ed): Promise<string[]> =>
  ed.page.$$eval('.dialog.publish :is(button, input[type=text], textarea, summary, .covers label)', (l) =>
    l.flatMap((e) => {
      const b = e.getBoundingClientRect();
      return b.height < 44 || b.left < 0 || b.right > innerWidth ? [`${e.textContent?.slice(0, 30)} ${Math.round(b.width)}x${Math.round(b.height)}`] : [];
    }),
  );

export async function publishing(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const ed = await openTemplate(browser, base, TITLE, false);
  // A note for the makers, which nobody who plays the game may see.
  await ed.place('story');
  await ed.press('.toolbar button', 'New note');
  await ed.type('.dialog input', 'The secret of the hill');
  await ed.wait('.note textarea');
  await ed.page.focus('.note textarea');
  await ed.page.keyboard.press('End');
  await ed.page.keyboard.type(SECRET);
  await ed.until(() => document.querySelector('.note .code-status')?.textContent === 'Kept in the project', 5000, 'the note to be kept');
  await ed.page.screenshot({ path: shotPath('publish-note.png') });
  const dir = mkdtempSync(`${tmpdir()}/r32-publish-`);
  await downloadsTo(browser, ed.page.browserContext(), dir);
  await open(ed);
  await ed.page.waitForSelector('.publish-stage iframe', { timeout: 20_000 });
  // The game stays in its place in the window.
  const inside = await ed.page.$eval('.publish-stage iframe', (e) => {
    const [a, b] = [e.getBoundingClientRect(), (e.closest('.publish-stage') as HTMLElement).getBoundingClientRect()];
    return a.height > 100 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1 && a.right <= b.right + 1;
  });
  const playing =
    inside &&
    (await ed.page
      .waitForFunction(() => document.querySelector('.publish-stage + output')?.textContent?.includes('2 of 3'), { timeout: 60_000 })
      .then(
        () => true,
        () => false,
      ));
  await ed.page.screenshot({ path: shotPath('publish-plays.png') });
  await over(ed);
  const says = await found(ed);
  await ed.page.screenshot({ path: shotPath('publish-found.png') });
  report.check(
    A,
    'the engine plays the game by itself in the window, and says what it found: nothing broke, nothing is missing, and the name is still that of the template',
    playing &&
      says.length === 3 &&
      says[0]?.includes('Nothing broke') === true &&
      says[1]?.includes('nothing is missing') === true &&
      says[2]?.includes(TITLE) === true,
    says.join(' / '),
  );
  const pictures = await ed.page.$$eval('.covers img', (l) => l.map((e) => (e as HTMLImageElement).naturalWidth));
  await ed.page.click('.covers label:nth-of-type(3)');
  await ed.page.type('.publish-text input', 'Mia & <friends>');
  await ed.page.type('.publish-text textarea', 'A moon fell asleep in a hill.');
  await ed.press('.publish-ways button', 'ZIP for a website');
  const zip = basename(await newDownload(dir, new Map()));
  const saved = await ed.savedUntil((p) => JSON.stringify(p).includes('"publish"'));
  const kept = (saved as { publish?: Record<string, unknown> } | undefined)?.publish;
  report.check(
    A,
    'one of its pictures is chosen, and the ZIP file is saved by the browser; the project keeps the name, the text, the picture and a key',
    pictures.length >= 4 &&
      pictures.every((w) => w > 100) &&
      zip === 'moon-under-the-hill-web.zip' &&
      kept?.by === 'Mia & <friends>' &&
      /^[a-z0-9]{12}$/.test(String(kept?.key)),
    `${zip}; ${pictures.length} pictures; ${JSON.stringify(kept)}`,
  );

  // -- Somewhere else entirely.
  const site = mkdtempSync(`${tmpdir()}/r32-website-`);
  const list = execFileSync('unzip', ['-o', `${dir}/${zip}`, '-d', `${site}/games of mine`], { encoding: 'utf8' })
    .split('\n')
    .filter((l) => /inflating|extracting/.test(l));
  const server = createServer(staticHandler(site)).listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/games%20of%20mine/index.html`;
  const player = await browser.createBrowserContext();
  try {
    const page = await player.newPage();
    const wrong: string[] = [];
    page.on('pageerror', (e) => wrong.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && wrong.push(m.text()));
    page.on('request', (r) => !/^(blob|data):/.test(r.url()) && !r.url().startsWith(address.replace('index.html', '')) && wrong.push(r.url()));
    await page.setViewport(PHONE);
    await page.goto(address);
    await page.waitForSelector('#start .first:enabled', { timeout: 20_000 });
    const title = await page.$eval('#words', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
    await page.screenshot({ path: shotPath('publish-phone-title.png') });
    await page.tap('#start .first');
    await page.waitForFunction(() => document.getElementById('title')?.hidden, { timeout: 20_000 });
    await new Promise((ok) => setTimeout(ok, 1500));
    await page.screenshot({ path: shotPath('publish-phone-game.png') });
    const stopped = await page.$eval('#over', (e) => !(e as HTMLElement).hidden);
    report.check(
      A,
      'unpacked by another program into a folder of another website, the game starts on a phone, with its name, its maker and its text, and asks nothing from anywhere else',
      title.startsWith(`${TITLE} by Mia & <friends> A moon fell asleep in a hill. Play`) && !stopped && wrong.length === 0 && list.length > 40,
      `${list.length} files; "${title}"; ${wrong.slice(0, 3).join(' / ')}`,
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }

  // -- The other two, one by one: the browser asks the person before a page saves a second file by itself, and here somebody presses a button each time.
  let before = snapshot(dir);
  await ed.press('.publish-ways button', 'One file for a friend');
  const one = basename(await newDownload(dir, before));
  before = snapshot(dir);
  await ed.press('.publish-ways button', 'The picture alone');
  const cover = basename(await newDownload(dir, before));
  const png = readFileSync(`${dir}/${cover}`);
  const files = readdirSync(site, { recursive: true, withFileTypes: true }).filter((f) => f.isFile());
  const told = [`${dir}/${one}`, ...files.map((f) => `${f.parentPath}/${f.name}`)].filter(
    (path) => readFileSync(path).includes(SECRET) || path.endsWith('.md'),
  );
  report.check(
    A,
    'a note that the makers wrote for themselves is in none of the files that are published',
    told.length === 0 && files.length > 40,
    `${files.length + 1} files looked through; ${told.join(', ')}`,
  );
  const friend = await player.newPage();
  await friend.goto(pathToFileURL(`${dir}/${one}`).href);
  const starts = await friend.waitForSelector('#start .first:enabled', { timeout: 20_000 }).then(
    () => true,
    () => false,
  );
  report.check(
    A,
    'the game as one file opens with a double-click, and the picture alone has the size that itch.io asks for',
    starts && one === 'moon-under-the-hill.html' && cover === 'moon-under-the-hill-cover.png' && png.readUInt32BE(16) === 630 && png.readUInt32BE(20) === 500,
    `${one} ${statSync(`${dir}/${one}`).size} bytes, ${cover} ${png.readUInt32BE(16)} x ${png.readUInt32BE(20)}`,
  );
  await player.close();
  await ed.page.keyboard.press('Escape');
  await ed.until(() => document.querySelector('.dialog.publish') === null, 3000, 'the window to be gone');
  await open(ed);
  await over(ed);
  const back = await ed.page.$$eval('.publish-text :is(input, textarea)', (l) => l.map((e) => (e as HTMLInputElement).value));
  const first = await ed.page.$eval('.covers label', (e) => e.className);
  report.check(
    A,
    'opened again, it has the name, the text and the picture that were chosen',
    back.join('|') === 'Mia & <friends>|A moon fell asleep in a hill.' && first === 'on',
    back.join('|'),
  );
  report.check(A, 'no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await ed.page.browserContext().close();

  await broken(browser, base, report, clean);
}

async function broken(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { ed } = await openNew2D(browser, base, DESKTOP);
  await ed.page.setViewport(PHONE);
  await ed.wait('.topbar');
  await open(ed);
  await over(ed);
  const says = await found(ed);
  await ed.page.screenshot({ path: shotPath('publish-empty-phone.png') });
  const tight = await small(ed);
  const primary = await ed.page.$('.publish-ways .primary');
  report.check(
    A,
    'an empty game, on a phone: there is nothing to see and it answers to nothing, so no button is recommended; everything is large enough for a finger',
    says.some((s) => s.startsWith('Broken: There is nothing to see')) &&
      says.some((s) => s.includes('listen to the keys')) &&
      primary === null &&
      tight.length === 0,
    `${tight.join(', ')}; ${says.join(' / ')}`,
  );
  report.check(A, 'no errors on the page of the phone', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await ed.page.browserContext().close();
}
