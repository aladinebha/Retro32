/**
 * The page of a published game, in a real browser: `pnpm player:check` (`--only <group>` for one part). A small game is packed as it is given to others, put in a subfolder of a website
 * and also opened as one single file, and a player with a mouse, keys and fingers does with it what players do. There are games for what can go wrong too:
 * one that breaks, one that never answers again, and one that tries to tell somebody outside what it knows.
 *
 * The page has no doors for tests, so everything here is seen from the outside: what is on the screen, what is asked of the website, what the browser keeps.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng, encodeWav } from '@retro32/runtime';
import puppeteer, { type Browser, type BrowserContext, type Page } from 'puppeteer-core';
import { type GameParts, type PageParts, packAsOneFile, packForWebsite } from '../../player/src/pack.ts';
import { packPictures } from '../../player/src/small-pictures.ts';
import { ENGLISH } from '../../player/src/words.ts';
import { pageParts } from './build-player.ts';
import { CHROME_ARGS, chromePath } from './chrome.ts';
import { pictureChrome } from './headless/picture-chrome.ts';
import { measuring } from './headless/publish-cli.ts';
import { compileExample } from './runtime-build.ts';
import { createCanary } from './site.ts';

const { words: WORDS, card: CARD_WORDS, ask: ASK, keep: KEEP, problem: PROBLEM, record: RECORD } = ENGLISH;
const root = fileURLToPath(new URL('../../', import.meta.url));
const shots = `${tmpdir()}/retro32-player-check`;
mkdirSync(shots, { recursive: true });
let failed = 0;
function check(what: string, ok: boolean, detail: unknown = ''): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${detail === '' ? '' : ` (${typeof detail === 'string' ? detail : JSON.stringify(detail)})`}`);
  if (!ok) failed++;
}
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// -- The game ---------------------------------------------------------------------------------------------

const WHERE = '/games/some where/moon/';
/** Where games are that follow it. */
const BESIDE = '/games/some where/';
const KEY = 'checkgame1';
const RECORD_NAME = `retro32/${KEY}/record`;

/** Coin Run with one more script. */
async function gameWith(step: string): Promise<GameParts> {
  const { project: text, scripts } = await compileExample('coin-run');
  const project = JSON.parse(text);
  project.name = 'Coin Run & <friends>';
  project.assets.push({ id: 'more-script', kind: 'script', source: 'scripts/more.ts' });
  project.variables.push({ id: 'marks', type: 'int' });
  const id = Math.max(...project.scenes[0].entities.map((e: { id: number }) => e.id)) + 1;
  project.scenes[0].entities.push({ id, name: 'More', components: { Script: { script: 'more-script' } } });
  const code = `const { Behavior, saves, vars, time, world, input } = globalThis.__r32;
export default class extends Behavior {
  onStart() { this.n = 0; console.log('marks ' + (vars.get('marks') ?? 0)); }
  onUpdate() { this.n++; ${step} }
}`;
  const data = new Uint8Array(320 * 180 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i >> 4) & 255));
  return {
    project,
    scripts: [...scripts.map(({ id, code }) => ({ id, code })), { id: 'more-script', code }],
    files: new Map(),
    about: { key: KEY, by: 'Somebody', about: 'Collect every coin.' },
    cover: { width: 320, height: 180, data },
  };
}
const SAVES = `if (this.n === 40) { vars.set('marks', (vars.get('marks') ?? 0) + 1); saves.save(); }`;

// -- The website -------------------------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  png: 'image/png',
  wasm: 'application/wasm',
};

/** A website like any other: no headers of its own, and the game in a folder of it. `fault` decides what goes wrong with a file. */
interface Website {
  url: string;
  asked: string[];
  files: Map<string, Uint8Array>;
  fault: ((path: string) => 'missing' | 'broken' | 'hang' | 'page' | undefined) | undefined;
}

const sites: { close(): void }[] = [];
async function website(files: Map<string, Uint8Array>): Promise<Website> {
  const site: Website = { url: '', asked: [], files, fault: undefined };
  const server = createServer((q, s) => {
    const path = decodeURIComponent((q.url ?? '').split('?')[0] ?? '');
    site.asked.push(path);
    const name = path.startsWith(WHERE)
      ? path.slice(WHERE.length) || 'index.html'
      : path.startsWith(BESIDE)
        ? `../${path.slice(BESIDE.length)}`.replace(/\/$/, '/index.html')
        : undefined;
    const file = name === undefined ? undefined : site.files.get(name);
    const fault = site.fault?.(name ?? '');
    if (fault === 'broken') q.socket.destroy();
    else if (fault === 'hang') s.writeHead(200).write('x');
    else if (fault === 'page') s.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Nothing here</title>');
    else if (!file || fault === 'missing') s.writeHead(404).end('not found');
    else s.writeHead(200, { 'content-type': TYPES[name?.split('.').pop() ?? ''] ?? 'application/octet-stream' }).end(file);
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  site.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${encodeURI(WHERE)}`;
  sites.push({
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  });
  return site;
}

// -- The player --------------------------------------------------------------------------------------------

interface Visit {
  page: Page;
  context: BrowserContext;
  said: string[];
  errors: string[];
}

async function visit(browser: Browser, url: string, before?: (page: Page) => Promise<unknown>, context?: BrowserContext): Promise<Visit> {
  const own = context ?? (await browser.createBrowserContext());
  const page = await own.newPage();
  const v: Visit = { page, context: own, said: [], errors: [] };
  page.on('console', (m) => (m.type() === 'error' ? v.errors : v.said).push(m.text()));
  page.on('pageerror', (e) => v.errors.push(String(e)));
  await page.setViewport({ width: 1280, height: 720 });
  await before?.(page);
  await page.goto(url);
  return v;
}
const shows = (page: Page, text: string, timeout = 12_000): Promise<boolean> =>
  page
    .waitForFunction((t: string) => document.body.innerText.includes(t), { timeout, polling: 50 }, text)
    .then(() => true)
    .catch(() => false);
const ready = (page: Page): Promise<boolean> =>
  page
    .waitForSelector('#start .first:enabled', { timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
async function press(page: Page, text: string): Promise<void> {
  const found = await page.evaluateHandle((t: string) => {
    const layer = document.querySelector('#over:not([hidden])') ?? document.querySelector('#title:not([hidden])');
    return [...(layer?.querySelectorAll('button') ?? [])].find((b) => b.textContent === t);
  }, text);
  const element = found.asElement();
  if (!element) throw new Error(`there is no button "${text}"`);
  await (element as unknown as { click(): Promise<void> }).click();
}
const playing = (page: Page): Promise<boolean> =>
  page
    .waitForFunction(() => document.getElementById('title')?.hidden && document.getElementById('over')?.hidden, { timeout: 15_000, polling: 50 })
    .then(() => true)
    .catch(() => false);
const words = (page: Page, selector: string): Promise<string> =>
  page.$eval(selector, (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).catch(() => '');
const kept = (page: Page): Promise<Record<string, string>> => page.evaluate(() => ({ ...localStorage }));
const keptUntil = (page: Page): Promise<boolean> =>
  page
    .waitForFunction((n: string) => (localStorage.getItem(n) ?? '').includes('"saved"'), { timeout: 10_000, polling: 50 }, RECORD_NAME)
    .then(() => true)
    .catch(() => false);
const picture = (page: Page): Promise<string> => page.screenshot({ encoding: 'base64', clip: { x: 160, y: 0, width: 900, height: 720 } });

/** Puts a loudness meter between everything that a page plays and its loudspeaker. */
const METER = `(() => {
  const Real = AudioContext;
  window.AudioContext = class extends Real {
    constructor(o) { super(o); this.meter = this.createAnalyser(); this.meter.fftSize = 32768; this.meter.connect(super.destination); window.heard = this; }
    get destination() { return this.meter ?? super.destination; }
  };
  window.loud = () => { const a = new Float32Array(32768); heard.meter.getFloatTimeDomainData(a); return Math.max(...a.map(Math.abs)); };
})()`;

// -- What is checked ----------------------------------------------------------------------------------------

async function plays(browser: Browser, good: Map<string, Uint8Array>): Promise<void> {
  const site = await website(good);
  const { page, said, errors, context } = await visit(browser, site.url, (p) => p.evaluateOnNewDocument(METER));
  await page.evaluate(() => localStorage.setItem('another game', 'precious'));
  check(
    'website: the title, who made it and one button',
    (await ready(page)) && (await words(page, '#words')).startsWith('Coin Run & <friends> by Somebody Collect every coin. Play'),
    await words(page, '#words'),
  );
  check('the cover is there', await page.$eval('#cover', (e) => (e as HTMLImageElement).naturalWidth === 320));
  await page.screenshot({ path: `${shots}/title.png` });
  await page.keyboard.press('Enter');
  check('the Enter key starts the game', await playing(page));
  await sleep(700);
  const loud = await page.evaluate('loud()');
  check('there is sound', Number(loud) > 0.01, loud);
  const still = await picture(page);
  await page.keyboard.down('ArrowRight');
  await sleep(500);
  await page.keyboard.up('ArrowRight');
  check('the keys reach the game', still !== (await picture(page)));
  check(
    'the game saves, and only its own entry is new',
    (await keptUntil(page)) && JSON.stringify(Object.keys(await kept(page)).sort()) === JSON.stringify(['another game', RECORD_NAME]),
  );
  await page.keyboard.press('Escape');
  check('Escape: the menu', (await words(page, '#over')).startsWith(WORDS.paused), await words(page, '#over'));
  // The picture that was being made when the key was pressed may still come. A coin that turns never looks the same for half a second.
  let rests = false;
  for (const end = Date.now() + 4000; !rests && Date.now() < end; ) {
    const one = await picture(page);
    await sleep(500);
    rests = one === (await picture(page));
  }
  check('the game stands still meanwhile', rests);
  await press(page, WORDS.keys);
  check('the keys are listed', (await words(page, '#over')).includes('Jump'), await words(page, '#over'));
  await press(page, WORDS.back);
  await press(page, WORDS.sound);
  await page.focus('#over input');
  await page.keyboard.press('Home');
  await press(page, WORDS.back);
  await press(page, WORDS.goOn);
  check('and it goes on', await playing(page));
  await sleep(1300);
  check('the sound can be switched off', Number(await page.evaluate('loud()')) < 0.001, await page.evaluate('loud()'));
  await page.keyboard.press('Escape');
  await press(page, WORDS.full);
  await page.waitForFunction(() => document.fullscreenElement !== null, { timeout: 5000 }).catch(() => undefined);
  const full = await page.evaluate(() => document.fullscreenElement !== null);
  await press(page, WORDS.goOn);
  await playing(page);
  await page.evaluate(() => document.exitFullscreen());
  check('full screen, and a player who leaves it finds the menu', full && (await shows(page, WORDS.paused, 3000)), { full });
  await press(page, WORDS.goOn);
  await playing(page);
  await page.evaluate(() => (document.getElementById('view') as HTMLCanvasElement).getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext());
  await sleep(1500);
  const before = await picture(page);
  await page.keyboard.down('ArrowLeft');
  await sleep(500);
  const after = await picture(page);
  await page.keyboard.up('ArrowLeft');
  check('the game goes on when the graphics are lost', before !== after && (await playing(page)));
  await page.keyboard.press('Escape');
  await press(page, WORDS.title);
  check('the way back to the title is asked first', (await words(page, '#over')).startsWith(ASK.leave.title));
  await press(page, ASK.leave.yes);
  check(
    'the title offers to go on',
    (await shows(page, WORDS.goOn)) && (await words(page, '#start')).includes('Level 1 · less than a minute played'),
    await words(page, '#start'),
  );
  await page.reload();
  await ready(page);
  check(
    'and so it does when the page is loaded again',
    (await words(page, '#start')).startsWith(`${WORDS.goOn} ${WORDS.newGame}`),
    await words(page, '#start'),
  );
  await page.screenshot({ path: `${shots}/go-on.png` });
  await press(page, WORDS.goOn);
  await playing(page);
  check('it goes on with what was saved', await until(() => said.at(-1)?.includes('marks 1') === true), said.at(-1));
  await page.reload();
  await ready(page);
  await press(page, WORDS.newGame);
  check('a new game is asked first', (await words(page, '#over')).startsWith(ASK.newGame.title));
  const old = (await kept(page))[RECORD_NAME];
  await press(page, ASK.newGame.yes);
  await playing(page);
  check('it begins from the start', await until(() => said.at(-1)?.includes('marks 0') === true), said.at(-1));
  check('the other games of the website are as they were', (await kept(page))['another game'] === 'precious' && old !== undefined);
  check(
    'the website is asked for files of the game only, and has them all',
    site.asked.every((p) => p.startsWith(WHERE) && good.has(p.slice(WHERE.length) || 'index.html')),
    `${site.asked.length} requests`,
  );
  check('nothing went wrong on the way', errors.length === 0, errors.slice(0, 3));
  await context.close();
}

/** Three games beside each other, each of which ends by itself and goes on with the next. */
async function follows(browser: Browser): Promise<void> {
  const one = async (at: string, name: string, step: string, next?: string, change?: (p: PageParts) => PageParts) => {
    const parts = await gameWith(step);
    const about = { ...parts.about, key: `${at.replace(/\W/g, '')}aaaaaaaa`, about: `About ${name}.`, ...(next ? { next } : {}) };
    const page = pageParts();
    const files = await packForWebsite({ ...parts, project: { ...parts.project, name }, about }, change ? change(page) : page);
    return [...files].map(([path, bytes]): [string, Uint8Array] => [at + path, bytes]);
  };
  const ends = `if (this.n === 60) { saves.forget(); world.nextGame(); }`;
  const three = [
    ...(await one('', 'First', ends, '../second/')),
    ...(await one(
      '../second/',
      'Second',
      `if (this.n === 5) console.log('second'); ${SAVES} if (input.pressed('jump')) { saves.forget(); world.nextGame(); }`,
      '../third/',
    )),
    ...(await one('../third/', 'Third', `if (this.n === 5) console.log('third');`)),
  ];
  const site = await website(new Map(three));
  const { page, said, errors, context } = await visit(browser, site.url);
  const at = () => new URL(page.url()).pathname.split('/').at(-2);
  const heard = (what: string): Promise<boolean> => until(() => said.some((s) => s.endsWith(what)), 15_000);
  await ready(page);
  await press(page, WORDS.picture).catch(() => undefined);
  await press(page, WORDS.full);
  await press(page, WORDS.play);
  check('a game that ends goes on with the one that follows, without a press', (await heard('second')) && (await playing(page)));
  check('it is still in full screen', await page.evaluate(() => document.fullscreenElement !== null));
  check(
    'the page is that of the next game now',
    at() === 'second' && (await page.title()) === 'Second' && (await page.$eval('#about', (e) => e.textContent)) === 'About Second.',
    `${at()}, ${await page.title()}`,
  );
  await page.waitForFunction(() => (localStorage.getItem('retro32/secondaaaaaaaa/record') ?? '').includes('"saved"'), { timeout: 10_000 });
  await page.goto(site.url);
  await ready(page);
  const goOn = WORDS.goOn;
  /** Without the hint about a slow graphics card, which depends on the computer that runs this check. */
  const title = async (): Promise<string> => (await words(page, '#start')).replace(CARD_WORDS.slow, '').trim();
  check(
    'the title of a finished game offers to go on first, and then itself again',
    (await title()).startsWith(`${goOn} ${WORDS.newGame}`),
    await words(page, '#start'),
  );
  await page.screenshot({ path: `${shots}/follows.png` });
  said.length = 0;
  await press(page, goOn);
  check('and leads to where the player was in it', (await playing(page)) && (await until(() => said.some((s) => s.includes('marks 1')))), said.at(-1));
  await sleep(300);
  await page.keyboard.press('Space', { delay: 200 });
  check('the second one goes on with the third', (await heard('third')) && (await playing(page)) && at() === 'third');
  await page.goto(site.url);
  await ready(page);
  said.length = 0;
  await press(page, goOn);
  check('games that are finished are passed by', (await heard('third')) && at() === 'third' && !said.includes('second'), at());
  check('nothing went wrong on the way', errors.length === 0, errors.slice(0, 3));

  site.fault = (p) => (p === '../third/index.html' ? 'missing' : undefined);
  await page.goto(site.url);
  await ready(page);
  await press(page, goOn);
  check('a next game that is not there is told', await shows(page, PROBLEM.missing.title));
  await press(page, WORDS.again);
  check('and the title comes back', (await ready(page)) && (await title()).startsWith(goOn));

  site.fault = undefined;
  const other = await one('../third/', 'Third', `if (this.n === 5) console.log('third');`, undefined, (p) => ({
    ...p,
    script: `${p.script}\n// Another version.`,
  }));
  site.files = new Map([...three, ...other]);
  await press(page, goOn);
  check(
    'a game with another version of the page opens its own page',
    (await until(() => at() === 'third', 15_000)) && (await ready(page)) && (await words(page, '#start')).startsWith(WORDS.play),
  );
  await context.close();
}

async function until(ok: () => boolean, ms = 5000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (ok()) return true;
  return false;
}

async function records(browser: Browser, good: Map<string, Uint8Array>): Promise<void> {
  const site = await website(good);
  const first = await visit(browser, site.url);
  await ready(first.page);
  await press(first.page, WORDS.play);
  await keptUntil(first.page);
  const record = (await kept(first.page))[RECORD_NAME] ?? '';
  const cases = { damaged: record.replace('"steps":', '"steps":1'), newer: record.replace('"format":1', '"format":2'), damagedText: 'nonsense' };
  for (const [name, text] of Object.entries(cases)) {
    const { page, context } = await visit(browser, site.url, (p) => p.evaluateOnNewDocument((n, t) => localStorage.setItem(n, t), RECORD_NAME, text));
    await ready(page);
    const id = name === 'newer' ? 'newer' : 'damaged';
    const seen = await words(page, '#start');
    check(
      `a saved game that is not usable (${name}) is one sentence, and the game can be played`,
      seen.startsWith(RECORD[id]) && seen.includes(WORDS.play),
      seen,
    );
    await press(page, WORDS.play);
    if (name === 'newer') {
      check('one from a newer version is not given up without asking', (await words(page, '#over')).startsWith(ASK.newGame.title));
      await press(page, ASK.newGame.yes);
    }
    check(`and begins (${name})`, await playing(page));
    await context.close();
  }
  const refuse = `Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('no', 'SecurityError'); } })`;
  const { page, context } = await visit(browser, site.url, (p) => p.evaluateOnNewDocument(refuse));
  await ready(page);
  check('a browser that keeps nothing: the player hears it before they play', (await words(page, '#start')).startsWith(KEEP.refused));
  await press(page, WORDS.play);
  check('and can play', await playing(page));
  await context.close();
  await first.context.close();
}

async function connection(browser: Browser, good: Map<string, Uint8Array>): Promise<void> {
  const site = await website(good);
  site.fault = (p) => (p === 'game.json' ? 'missing' : undefined);
  const { page, context } = await visit(browser, site.url);
  check('a file that the website does not have', await shows(page, PROBLEM.missing.title), await words(page, '.problem'));
  await page.screenshot({ path: `${shots}/missing.png` });
  site.fault = (p) => (p === 'core.wasm' ? 'page' : undefined);
  await page.reload();
  check('a page that says "not found" in the place of a file', await shows(page, PROBLEM.damaged.title));
  let breaks = 2;
  site.fault = (p) => (p === 'worker.js' && breaks-- > 0 ? 'broken' : undefined);
  await page.reload();
  check('a connection that breaks off is tried again without a word', await ready(page));
  site.fault = (p) => (p === 'worker.js' ? 'broken' : undefined);
  await page.reload();
  check('a connection that does not come back', await shows(page, PROBLEM.connection.title, 20_000));
  site.fault = undefined;
  await press(page, WORDS.again);
  check('"Try again" helps when the website does', await ready(page));
  await context.close();
}

/** What only a later scene needs is not waited for, and is asked for again when it does not come. */
async function later(browser: Browser): Promise<void> {
  const g = await gameWith(`if (this.n === 60) world.loadScene('second');`);
  const project = g.project as unknown as {
    assets: object[];
    scenes: { id: string; name: string; entities: { id: number; name: string; components: Record<string, unknown> }[] }[];
  };
  project.assets.push({ id: 'late', kind: 'atlas', source: 'assets/late.png', grid: { cell: [32, 32], columns: 1, frames: 1 } });
  project.scenes.push({
    id: 'second',
    name: 'Second',
    entities: [
      { id: 1, name: 'Camera', components: { Transform2D: {}, Camera2D: {} } },
      { id: 2, name: 'Late', components: { Transform2D: {}, SpriteRenderer: { atlas: 'late' } } },
      { id: 3, name: 'More', components: { Script: { script: 'more-script' } } },
    ],
  });
  g.files = new Map([['assets/late.png', encodePng({ width: 32, height: 32, data: new Uint8Array(4096).fill(255) })]]);
  const site = await website(await packForWebsite(g, pageParts()));
  site.fault = (p) => (p === 'assets/late.png' ? 'missing' : undefined);
  const { page, context, said } = await visit(browser, site.url);
  check('the title does not wait for the picture of a later scene', (await ready(page)) && (await words(page, '#start')).startsWith(WORDS.play));
  await press(page, WORDS.play);
  check('the game begins without it', await playing(page));
  check('a picture that does not come when its scene begins is told', await shows(page, PROBLEM.missing.title), await words(page, '#over'));
  await page.screenshot({ path: `${shots}/later.png` });
  const steps = said.filter((t) => t.includes('marks')).length;
  await press(page, WORDS.again);
  check('"Try again" tells it again as long as nothing has changed', await shows(page, PROBLEM.missing.title));
  site.fault = undefined;
  await press(page, WORDS.again);
  check('and the game goes on when the picture is there', (await playing(page)) && steps === 2, `${steps} scenes began`);
  const { width, height } = page.viewport() as { width: number; height: number };
  // It stands on the middle of the screen.
  const middle = Buffer.from(await page.screenshot({ clip: { x: width / 2 - 2, y: height / 2 - 40, width: 4, height: 4 } }));
  check(
    'and it is seen',
    decodePng(middle).data.every((v) => v === 255),
  );
  await context.close();
}

/** Large surfaces are packed smaller. The game looks as with the exact pictures, and a file that is broken is told. */
async function small(browser: Browser): Promise<void> {
  const { project: text, scripts } = await compileExample('gem-garden');
  const project = JSON.parse(text);
  const side = 512;
  const files = new Map<string, Uint8Array>();
  for (const [n, asset] of project.assets.filter((a: { kind: string }) => a.kind === 'texture').entries()) {
    const data = new Uint8Array(side * side * 4);
    // Like a photograph: soft colours, and a little noise that a PNG cannot pack.
    for (let i = 0, noise = 1; i < side * side; i++) {
      noise = (Math.imul(noise, 1_103_515_245) + 12_345) >>> 0;
      const [x, y, grain] = [i % side, Math.floor(i / side), (noise >>> 20) % 13];
      data.set([20 + (x >> 2) + grain, (n % 2 ? 40 : 200) + grain, 20 + (y >> 2) + grain, n === 0 && (x >> 6) % 2 ? 0 : 255], i * 4);
    }
    asset.source = `assets/surface-${n}.png`;
    files.set(asset.source, encodePng({ width: side, height: side, data }));
  }
  const exact: GameParts = {
    project,
    scripts: scripts.map(({ id, code }) => ({ id, code })),
    files,
    about: { key: 'checksmall1' },
    cover: { width: 64, height: 64, data: new Uint8Array(16_384).fill(255) },
  };
  const chrome = await pictureChrome();
  const packed = await packPictures(files, new Set(files.keys()), chrome.pack).finally(() => chrome.close());
  const names = Object.keys(packed.small);
  check(
    'the surfaces are packed, one of them with what can be seen through',
    names.length === files.size && packed.small['assets/surface-0.png']?.[2] === 1,
    packed.small,
  );
  const looks = async (parts: GameParts, name: string) => {
    const site = await website(await packForWebsite(parts, pageParts()));
    const { page, context, errors } = await visit(browser, site.url);
    if (!(await ready(page))) throw new Error(`${name} did not load`);
    await press(page, WORDS.play);
    if (!(await playing(page))) throw new Error(`${name} did not begin`);
    await sleep(700);
    const shot = Buffer.from(await page.screenshot({ path: `${shots}/small-${name}.png` }));
    await context.close();
    return { shot: decodePng(shot), asked: site.asked, errors };
  };
  const [a, b] = [await looks(exact, 'exact'), await looks({ ...exact, ...packed }, 'packed')];
  const wanted = b.asked.filter((p) => p.includes('/assets/'));
  check('the page asks for the small ones only', wanted.length > 0 && wanted.every((p) => p.endsWith('.webp')) && b.errors.length === 0, [
    ...wanted,
    ...b.errors,
  ]);
  const apart = a.shot.data.reduce((sum, v, i) => sum + Math.abs(v - (b.shot.data[i] as number)), 0) / a.shot.data.length;
  check('and it looks as with the exact ones', apart < 3, `${apart.toFixed(2)} of 255 apart on average`);
  const broken = new Map([...packed.files].map(([path, bytes]) => [path, bytes.map((v, i) => (i > 40 ? 0 : i < 12 ? v ^ 1 : v))]));
  const site = await website(await packForWebsite({ ...exact, ...packed, files: broken }, pageParts()));
  const { page, context } = await visit(browser, site.url);
  check('a small one that is broken is told', await shows(page, PROBLEM.damaged.title), await words(page, '#start'));
  await context.close();
}

/** A game in three languages, one of which has a mistake in it. It says a line, for which two of them have a recording, and a script shows a text. */
async function manyLanguages(): Promise<GameParts> {
  const g = await gameWith(`if (this.n === 5) console.log('found ' + globalThis.__r32.texts.get('found', { n: 3 }));`);
  const project = g.project as unknown as {
    [key: string]: unknown;
    assets: object[];
    scenes: { entities: { id: number; name: string; components: object }[] }[];
  };
  const voices = ['hello-en', 'hello-fr'];
  for (const id of voices) project.assets.push({ id, kind: 'sound', source: `assets/voices/${id}.wav`, seconds: 0.5, group: 'voice' });
  project.scenes[0]?.entities.push({
    id: 900,
    name: 'Talk',
    components: { Transform2D: {}, DialoguePlayer: { dialogue: 'hello', autoplay: true, freeze: false } },
  });
  project.language = 'en';
  project.texts = { found: '{n} coins!' };
  const line = { type: 'say', id: 'hello.1', text: 'Hello.', voice: 'hello-en' };
  project.story = { dialogues: [{ id: 'hello', passages: [{ id: 'start', steps: [line] }] }] };
  project.translations = [
    {
      id: 'fr',
      lines: {
        '@game': { of: 'Coin Run & <friends>', text: 'La course aux pièces' },
        '@game/about': { of: 'Collect every coin.', text: 'Ramasse toutes les pièces.' },
        '@text/found': { of: '{n} coins!', text: '{n} pièces !' },
        'hello.1': { of: 'Hello.', text: 'Bonjour.', voice: 'hello-fr' },
      },
    },
    { id: 'de', lines: { '@game': { of: 'Coin Run & <friends>', text: 'Münzlauf' } } },
  ];
  project.publish = { key: KEY, about: 'Collect every coin.' };
  g.files = new Map(
    voices.map((id, i) => [`assets/voices/${id}.wav`, encodeWav([new Float32Array(16_000).map((_, n) => Math.sin(n / (8 + 8 * i)) / 2)], 32_000)]),
  );
  return g;
}

/** The player gets the game in their language, or in the one that they choose. */
async function languages(browser: Browser): Promise<void> {
  const g = await manyLanguages();
  const site = await website(await packForWebsite(g, pageParts()));
  const speaks = (tags: string[]) => (page: Page) =>
    page.evaluateOnNewDocument((l: string[]) => Object.defineProperty(navigator, 'languages', { get: () => l }), tags);
  const read = (): string[] => [...new Set(site.asked.flatMap((p) => p.match(/texts\/.*|voices\/.*/) ?? []))].sort();
  const { page, said, errors, context } = await visit(browser, site.url, speaks(['oc', 'fr-CA', 'en']));
  const french = (await ready(page)) && (await words(page, '#words'));
  check('a browser in French gets the game in French', String(french).startsWith('La course aux pièces par Somebody Ramasse toutes les pièces. Jouer'), french);
  await page.screenshot({ path: `${shots}/french.png` });
  await press(page, 'Jouer');
  check('a script shows its text in French', await until(() => said.some((s) => s.includes('found 3 pièces !'))), said.slice(-2));
  await until(() => read().some((p) => p.startsWith('voices/')));
  check('only the texts and the voices of this language are read', read().join() === 'texts/fr.json,voices/hello-fr.wav', read());
  await page.keyboard.press('Escape');
  await shows(page, 'Pause');
  await press(page, 'Retour au titre');
  await press(page, 'Retour au titre');
  await ready(page);
  await press(page, 'Français');
  check(
    'the languages are listed under their own names',
    (await words(page, '#over')) === 'Langue English Français Deutsch' &&
      (await page.$$eval('#over button', (l) => l.map((b) => b.lang).join())) === 'en,fr,de',
    await words(page, '#over'),
  );
  await page.screenshot({ path: `${shots}/languages.png` });
  await press(page, 'English');
  check('another one is there without loading the page again', await shows(page, 'Collect every coin.'), await words(page, '#words'));
  await ready(page);
  check('and the page knows it', (await page.title()) === 'Coin Run & <friends>' && (await page.$eval('html', (e) => e.lang)) === 'en');
  await press(page, WORDS.play);
  check('the game is in it too', await until(() => said.some((s) => s.includes('found 3 coins!'))), said.slice(-2));
  await until(() => read().includes('voices/hello-en.wav'));
  check('with its own voice', read().includes('voices/hello-en.wav'), read());
  await page.reload();
  check('the choice stays', (await ready(page)) && (await words(page, '#start')).startsWith(WORDS.play), await words(page, '#start'));
  check('nothing went wrong on the way (languages)', errors.length === 0, errors.slice(0, 3));
  await context.close();

  site.fault = (p) => (p === 'texts/de.json' ? 'page' : undefined);
  const german = await visit(browser, site.url, speaks(['de']));
  check('a language file that is not one is told', await shows(german.page, PROBLEM.damaged.title), await words(german.page, '#start'));
  site.fault = undefined;
  await press(german.page, WORDS.again);
  const says = (await ready(german.page)) && (await words(german.page, '#words'));
  check(
    '"Try again" helps, and what nobody has translated is in the language of the game',
    String(says).startsWith('Münzlauf von Somebody Collect every coin. Spielen'),
    says,
  );
  await german.context.close();

  const file = `${shots}/languages.html`;
  writeFileSync(file, await packAsOneFile(g, pageParts()));
  const one = await visit(browser, `file://${file}`, speaks(['fr']));
  await ready(one.page);
  await press(one.page, 'Jouer');
  check('one file has all its languages in it', await until(() => one.said.some((s) => s.includes('found 3 pièces !'))), one.said.slice(-2));
  await one.context.close();
}

async function slow(browser: Browser, good: Map<string, Uint8Array>): Promise<void> {
  const site = await website(good);
  site.fault = (p) => (p === 'core.wasm' ? 'hang' : undefined);
  const { page, context } = await visit(browser, site.url);
  // The first piece of a file has to arrive before there is a share to tell, and a busy computer needs a while for that.
  await page.waitForFunction(() => /\d+ %/.test(document.querySelector('#start')?.textContent ?? ''), { timeout: 10_000 }).catch(() => undefined);
  check('loading says how far it is', /^Loading \d+ %/.test(await words(page, '#start')), await words(page, '#start'));
  await page.screenshot({ path: `${shots}/loading.png` });
  check('after 15 seconds it says that it is slow', await shows(page, WORDS.slow, 18_000));
  check('and later there is a button to try again', await shows(page, WORDS.again, 10_000));
  await context.close();
}

async function faults(browser: Browser): Promise<void> {
  const page1 = await website(
    await packForWebsite(await gameWith(`if (this.n === 60) { saves.save(); } if (this.n === 90) throw new Error('the bridge is out');`), pageParts()),
  );
  const { page, context } = await visit(browser, page1.url);
  await ready(page);
  await press(page, WORDS.play);
  check(
    'a game that breaks: a sentence, and what broke is folded away',
    (await shows(page, PROBLEM.stopped.title)) && !(await words(page, '#over')).includes('bridge'),
  );
  check(
    'there it says what broke and where',
    await page.$eval('#over pre', (e) => /the bridge is out/.test(e.textContent ?? '') && /more-script/.test(e.textContent ?? '')),
  );
  await page.screenshot({ path: `${shots}/stopped.png` });
  await press(page, WORDS.title);
  check('what it had saved is offered', await shows(page, WORDS.goOn));
  await context.close();
  const hang = await website(await packForWebsite(await gameWith('if (this.n === 30) for (;;);'), pageParts()));
  const second = await visit(browser, hang.url);
  await ready(second.page);
  await press(second.page, WORDS.play);
  check('a game that never answers again is ended', await shows(second.page, PROBLEM.stopped.title, 20_000));
  await second.context.close();
}

/** The game may try what it wants: nothing gets out. `import()` is a part of the language, so only the rules of the page stop it. */
async function outside(browser: Browser): Promise<void> {
  const canary = await createCanary();
  const tries = `if (this.n === 5) { import('${canary.origin}/a.js').catch(() => {}); console.log('fetch ' + typeof fetch + ' ' + typeof XMLHttpRequest + ' ' + typeof WebSocket); }`;
  const parts = await gameWith(tries);
  const site = await website(await packForWebsite(parts, pageParts()));
  const one = `${shots}/outside.html`;
  writeFileSync(one, await packAsOneFile(parts, pageParts()));
  for (const [name, url] of [
    ['website', site.url],
    ['one file', `file://${one}`],
  ] as const) {
    const { page, said, context } = await visit(browser, url);
    await ready(page);
    await press(page, WORDS.play);
    const ran = await until(() => said.some((s) => s.includes('fetch ')));
    await page.evaluate((o) => fetch(`${o}/b`).catch(() => {}), canary.origin);
    await sleep(500);
    check(`${name}: a game that wants to reach another address does not`, ran && canary.hits.length === 0 && canary.connections === 0, canary.hits);
    await context.close();
  }
  await canary.close();
}

async function oneFile(browser: Browser, parts: GameParts, good: Map<string, Uint8Array>): Promise<void> {
  const file = `${shots}/game.html`;
  writeFileSync(file, await packAsOneFile(parts, pageParts()));
  const { page, said, errors, context } = await visit(browser, `file://${file}`);
  check('one file, opened with a double-click: it is ready', await ready(page), errors.slice(0, 2));
  await press(page, WORDS.play);
  check('it plays and saves', (await playing(page)) && (await keptUntil(page)));
  await page.reload();
  await ready(page);
  await press(page, WORDS.goOn);
  await playing(page);
  check('and goes on when it is opened again', await until(() => said.at(-1)?.includes('marks 1') === true), said.at(-1));
  check('nothing went wrong on the way (one file)', errors.length === 0, errors.slice(0, 3));
  await context.close();
  const folder = `${shots}/folder`;
  mkdirSync(folder, { recursive: true });
  for (const name of ['index.html', 'player.js', 'player.css']) writeFileSync(`${folder}/${name}`, good.get(name) ?? '');
  const second = await visit(browser, `file://${folder}/index.html`);
  check('the files for a website, opened from a folder, say what to do', await shows(second.page, PROBLEM.folder.title));
  await second.context.close();
}

/** The menu of the picture tells which graphics card draws, and what can be done about it on this kind of computer. */
async function cards(browser: Browser): Promise<void> {
  const { project, scripts } = await compileExample('gem-garden');
  const site = await website(
    await packForWebsite({ project: JSON.parse(project), scripts, files: new Map(), about: { key: KEY } } as unknown as GameParts, pageParts()),
  );
  // Writes down what the page asks the browser for.
  const listen = `(() => {
    window.asked = [];
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, o) { if (kind === 'webgl2') asked.push(o?.powerPreference ?? 'none'); return real.call(this, kind, o); };
    if (navigator.gpu) { const gpu = navigator.gpu.requestAdapter.bind(navigator.gpu); navigator.gpu.requestAdapter = (o) => { asked.push(o?.powerPreference ?? 'none'); return gpu(o); }; }
  })()`;
  const open = (system: string) =>
    visit(browser, site.url, async (p) => {
      await p.setUserAgent({ userAgent: `Mozilla/5.0 (${system}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36` });
      await p.evaluateOnNewDocument(listen);
    });
  const asked = (page: Page): Promise<string[]> => page.evaluate('asked') as Promise<string[]>;
  const { card } = ENGLISH;

  const windows = await open('Windows NT 10.0; Win64; x64');
  await windows.page.evaluate((k: string) => localStorage.setItem(k, '{"card":"strong"}'), `retro32/${KEY}/wishes`);
  await windows.page.reload();
  await ready(windows.page);
  await press(windows.page, WORDS.picture);
  const said = await words(windows.page, '#over');
  await windows.page.screenshot({ path: `${shots}/card-windows.png` });
  check(
    'on Windows: where Windows is told to use the strong card, and no buttons that would do nothing',
    said.includes(card.windows) && !said.includes(card.strong),
  );
  // The computer of this check has no graphics card, which is one of the things that a player should be told.
  check('and what draws now', said.includes(card.none) || said.includes(card.now.split('{')[0] as string), said);
  check(
    'and the browser is not asked for a card, because there it only complains',
    (await asked(windows.page)).every((a) => a === 'none'),
    await asked(windows.page),
  );
  await windows.context.close();

  const { page, context, errors } = await open('X11; Linux x86_64');
  await ready(page);
  await press(page, WORDS.picture);
  check(
    'elsewhere: the card can be chosen, and nothing is asked for before',
    (await asked(page)).every((a) => a === 'none'),
  );
  await press(page, card.strong);
  await page.screenshot({ path: `${shots}/card-choice.png` });
  const pressed = await page.$$eval('#over [aria-pressed=true]', (all) => all.map((b) => b.textContent));
  check('the choice is shown, with when it counts', pressed.join() === card.strong && (await words(page, '#over')).includes(card.next), pressed);
  await page.reload();
  const again = await ready(page);
  const now = await asked(page);
  check('and the next time the browser is asked for it', again && now.length > 0 && now.every((a) => a === 'high-performance') && errors.length === 0, [
    ...now,
    ...errors,
  ]);
  await context.close();
}

async function phone(browser: Browser, good: Map<string, Uint8Array>): Promise<void> {
  const site = await website(good);
  for (const [name, width, height] of [
    ['upright', 390, 844],
    ['across', 844, 390],
  ] as const) {
    const { page, context } = await visit(browser, site.url, (p) => p.setViewport({ width, height, deviceScaleFactor: 2, isMobile: true, hasTouch: true }));
    await ready(page);
    const small = await page.$$eval('button', (all) =>
      all.filter((b) => b.offsetWidth > 0 && (b.offsetHeight < 48 || b.offsetWidth < 48)).map((b) => b.textContent),
    );
    const fits = await page.evaluate(() => {
      const box = document.querySelector('#start .tools')?.getBoundingClientRect();
      const title = document.querySelector('h1')?.getBoundingClientRect();
      return box !== undefined && title !== undefined && title.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth && title.right <= innerWidth;
    });
    check(`phone, ${name}: everything fits, and every button is large enough for a finger`, fits && small.length === 0, small);
    await page.screenshot({ path: `${shots}/phone-${name}.png` });
    await page.tap('#start .first');
    check(`phone, ${name}: the game begins, with its buttons`, (await playing(page)) && (await page.$('.r32-touch')) !== null);
    await sleep(300);
    const clip = { x: 0, y: 0, width, height: height - 130 };
    const before = await page.screenshot({ encoding: 'base64', clip });
    const [x, y] = [90, height - 90];
    await page.touchscreen.touchStart(x, y);
    await page.touchscreen.touchMove(x + 60, y);
    await sleep(700);
    await page.touchscreen.touchEnd();
    check(`phone, ${name}: a finger moves the player`, before !== (await page.screenshot({ encoding: 'base64', clip })));
    await page.tap('#pause');
    check(`phone, ${name}: and there is a menu`, await shows(page, WORDS.paused, 3000));
    await context.close();
  }
}

/** A shop shows a game in a frame of its page, on another address, and allows it little. */
async function framed(browser: Browser, good: Map<string, Uint8Array>): Promise<void> {
  const game = await website(good);
  const frame = `<!doctype html><link rel="icon" href="data:,"><iframe src="${game.url.replace('127.0.0.1', 'localhost')}" width="640" height="480"></iframe>`;
  const shop = await website(new Map([['index.html', new TextEncoder().encode(frame)]]));
  const { page, errors, context } = await visit(browser, shop.url);
  const inner = await (await page.waitForSelector('iframe'))?.contentFrame();
  const there = await inner?.waitForSelector('#start .first:enabled', { timeout: 15_000 }).catch(() => null);
  await page.screenshot({ path: `${shots}/framed.png` });
  await there?.click();
  const plays = await inner
    ?.waitForFunction((n: string) => (localStorage.getItem(n) ?? '').includes('"saved"'), { timeout: 10_000, polling: 50 }, RECORD_NAME)
    .then(() => true)
    .catch(() => false);
  check('in the frame of a page on another address: it is ready, plays and saves', plays === true && errors.length === 0, {
    plays,
    errors: errors.slice(0, 3),
    missing: [...game.asked, ...shop.asked].filter((p) => !good.has(p.slice(WHERE.length) || 'index.html')),
  });
  await context.close();
}

/** The copy that measures itself: the clock of its minute is made short, and the rest is as it is. */
async function measured(browser: Browser, parts: GameParts): Promise<void> {
  const page = measuring(pageParts());
  const file = `${shots}/measure.html`;
  writeFileSync(file, await packAsOneFile(parts, { ...page, script: page.script.replaceAll('6e4', '3e3').replaceAll('2e4', '1e3') }));
  const v = await visit(browser, `file://${file}`);
  await ready(v.page);
  await press(v.page, WORDS.play);
  await playing(v.page);
  for (let i = 0; i < 8; i++) {
    await v.page.keyboard.press(i % 2 ? 'ArrowLeft' : 'Space', { delay: 60 });
    await sleep(150);
  }
  await shows(v.page, 'Measured.', 15_000);
  const text = await v.page.$eval('#measured pre', (e) => e.textContent ?? '').catch(() => '');
  await v.page.screenshot({ path: `${shots}/measured.png` });
  const [, rate] = /Pictures: ([\d.]+) a second/.exec(text) ?? [];
  const [, delay, count] = /to its picture ([\d.]+) ms.*\((\d+) presses/.exec(text) ?? [];
  const [, loud] = /loudest ([\d.]+)/.exec(text) ?? [];
  check(
    'the measuring copy says how fast it started, drew, answered and sounded',
    Number(rate) > 5 && Number(delay) > 0 && Number(count) >= 6 && Number(loud) > 0,
    text.split('\n').slice(3).join(' | '),
  );
  // The same game in the four looks: the page is loaded again for each.
  let all = text;
  for (let n = 0; n < 4; n++) {
    await Promise.all([v.page.waitForNavigation({ waitUntil: 'load' }), v.page.$$eval('#measured button', (l) => l.at(-1)?.click())]);
    await ready(v.page);
    // The game has saved in the first minute, and offers to go on.
    await v.page.click('#start .first');
    await playing(v.page);
    await v.page.screenshot({ path: `${shots}/measured-look-${n}.png` });
    await shows(v.page, 'Measured.', 15_000);
    all = await v.page.$eval('#measured pre', (e) => e.textContent ?? '');
  }
  const lines = all.split('\n').filter((l) => /^(Modern|PS1|Game Boy).*: Pictures: [\d.]+ a second/.test(l));
  check(
    'and the same game in each look, for a shorter time, in one text with the first',
    all.startsWith(text) && lines.length === 4 && !(await v.page.$$eval('#measured button', (l) => l.map((b) => b.textContent).join())).includes('next look'),
    lines.map((l) => l.replace(/ in \d+ s of play.*; /, ', ')).join(' | '),
  );
  check('nothing went wrong on the way (measuring copy)', v.errors.length === 0, v.errors.slice(0, 3));
  await v.context.close();
}

/** A game that looks around with the mouse: who has the mouse when, what reaches the game, and what the player can set. */
async function mouse(browser: Browser): Promise<void> {
  const parts = await gameWith(
    `this.x = (this.x ?? 0) + input.axis('look').x * 12; this.hits = (this.hits ?? 0) + (input.pressed('hit') ? 1 : 0); ` +
      `const now = Math.round(this.x) + ' ' + this.hits; if (now !== (this.last ?? '0 0')) { this.last = now; console.log('turned ' + now); }`,
  );
  const input = parts.project.settings.input as { actions: object };
  input.actions = { ...input.actions, look: { mouse: true }, hit: { mouse: ['Left', 'WheelDown'] } };
  const { page, said, errors, context } = await visit(browser, (await website(await packForWebsite(parts, pageParts()))).url);
  const has = (): Promise<boolean> =>
    page
      .waitForFunction(() => document.pointerLockElement instanceof HTMLCanvasElement, { timeout: 5000, polling: 50 })
      .then(() => true)
      .catch(() => false);
  const last = (): string => said.filter((s) => s.includes('turned ')).at(-1) ?? '';
  const turned = async (dx: number): Promise<string> => {
    const before = last();
    await page.evaluate((movementX) => document.dispatchEvent(new MouseEvent('mousemove', { movementX, movementY: 0 })), dx);
    await until(() => last() !== before, 2000);
    // What one step cannot carry comes with the next ones.
    await sleep(300);
    return last();
  };
  await ready(page);
  await press(page, WORDS.play);
  await playing(page);
  check('the game has the mouse as soon as it is played, and the press on Play is no press in the game', (await has()) && last() === '', last());
  check('100 pixels to the right turn the view by 11 degrees', (await turned(100)).endsWith('turned 11 0'), last());
  await page.mouse.down();
  await sleep(100);
  await page.mouse.up();
  await sleep(200);
  check('a button of the mouse reaches the game', last().endsWith('turned 11 1'), last());
  await page.evaluate(() => document.exitPointerLock());
  check('when Escape takes the mouse the game waits in its menu', await shows(page, WORDS.goOn));
  await turned(500);
  check('and the mouse turns nothing meanwhile', last().endsWith('turned 11 1'), last());
  await press(page, WORDS.keys);
  await page.$eval('#over .sliders input[type=range]', (e) => {
    (e as HTMLInputElement).value = (e as HTMLInputElement).max;
    e.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.screenshot({ path: `${shots}/mouse.png` });
  await press(page, WORDS.back);
  await press(page, WORDS.goOn);
  check('going on gives it back to the game', (await playing(page)) && (await has()));
  check('and the view turns four times as fast, as the player has set it', (await turned(50)).endsWith('turned 33 1'), last());
  check('nothing went wrong on the way (mouse)', errors.length === 0, errors.slice(0, 3));
  await context.close();
}

/** Nothing that is only for making games may be in what is given to others. */
function contents(good: Map<string, Uint8Array>): void {
  const texts = [...good].filter(([p]) => /\.(html|js|css|json)$/.test(p)).map(([p, b]) => [p, new TextDecoder().decode(b)] as const);
  const bad = texts.flatMap(([p, t]) =>
    ['sourceMappingURL', 'retro32Play', 'hotReload', 'putGame', root].filter((w) => t.includes(w)).map((w) => `${p}: ${w}`),
  );
  check('no source maps, no doors for tests, no commands of the editor', bad.length === 0 && ![...good.keys()].some((p) => p.endsWith('.map')), bad);
  const hosts = texts
    .flatMap(([p, t]) => [...t.matchAll(/(?:https?|wss?):\/\/[\w.-]+/g)].map((m) => `${p}: ${m[0]}`))
    .filter((l) => !l.endsWith('http://www.w3.org'));
  check('no outside address', hosts.length === 0, hosts);
}

const started = Date.now();
const parts = await gameWith(SAVES);
const good = await packForWebsite(parts, pageParts());
contents(good);
const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });
try {
  // What waits for clocks goes on beside what does not.
  const groups: Record<string, () => Promise<unknown>> = {
    plays: () => plays(browser, good),
    clocks: () => Promise.all([slow(browser, good), connection(browser, good), records(browser, good)]),
    faults: () => faults(browser),
    follows: () => follows(browser),
    later: () => later(browser),
    cards: () => cards(browser),
    small: () => small(browser),
    languages: () => languages(browser),
    outside: () => outside(browser),
    'one-file': () => oneFile(browser, parts, good),
    measured: () => measured(browser, parts),
    framed: () => framed(browser, good),
    phone: () => phone(browser, good),
    mouse: () => mouse(browser),
  };
  const only = process.argv[2] === '--only' ? process.argv[3] : undefined;
  for (const [name, group] of Object.entries(groups))
    if (only === undefined || only === name)
      await group().catch((e: unknown) => check('the check itself went through', false, e instanceof Error ? (e.stack ?? e.message).slice(0, 400) : String(e)));
} finally {
  await browser.close();
  for (const s of sites) s.close();
}
console.log(failed === 0 ? `player: all checks passed in ${Math.round((Date.now() - started) / 1000)} s` : `player: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
