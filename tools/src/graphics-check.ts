/**
 * The browser takes the graphics away from a game: `pnpm graphics:check`. It happens in real life when another program needs them, when their driver is
 * started again, and on a phone that wants its memory back. Here a page gives them up itself, or the graphics process of the browser is crashed. The game
 * has to be there again with the same picture, in the step in which it was, and a recorded game has to end as it always does.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import puppeteer, { type Browser, type Page, type ScreenshotClip } from 'puppeteer-core';
import { CHROME_ARGS, chromePath } from './chrome.ts';
import { compareImages, gameOfReplay, type Image, MAX_DIFF_RATIO, testGames } from './golden.ts';
import { type Site, serveSite } from './site.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
let failed = 0;
function check(what: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} (${detail})`);
  if (!ok) failed++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Gives the graphics of the canvas back to the browser, as if it had taken them. */
const LOSE = `(() => {
  const canvas = document.getElementById('view');
  const gl = canvas.getContext('webgl2');
  if (gl) gl.getExtension('WEBGL_lose_context').loseContext();
  else canvas.getContext('webgpu').getConfiguration().device.destroy();
})()`;

/** From now on the browser has no graphics for a new canvas; those that are there stay. \`window.graphicsAgain()\` ends it. */
const NO_MORE = `(() => {
  const real = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function () { return null; };
  window.graphicsAgain = () => { HTMLCanvasElement.prototype.getContext = real; };
})()`;

/** Notes when the canvas is another one. */
const WATCH = `(() => {
  let canvas = document.getElementById('view');
  window.canvases = [];
  new MutationObserver(() => {
    const now = document.getElementById('view');
    if (now !== canvas) window.canvases.push(performance.now());
    canvas = now;
  }).observe(document.getElementById('stage'), { childList: true });
})()`;

interface State {
  tick: number;
  hash: string;
  paused: boolean;
  status: { player?: number[] };
}

interface Rendered {
  width: number;
  height: number;
  rgba: string;
}

async function open(browser: Browser, url: string): Promise<{ page: Page; errors: string[]; warnings: string[] }> {
  const page = await browser.newPage();
  const errors: string[] = [];
  const warnings: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    else if (m.text().startsWith('retro32:')) warnings.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e instanceof Error ? e.message : String(e)));
  await page.setViewport({ width: 800, height: 600 });
  await page.goto(url);
  await page.waitForFunction('window.retro32Ready === true || typeof window.retro32Error === "string"', { timeout: 60_000 });
  const error = (await page.evaluate('window.retro32Error')) as unknown;
  if (typeof error === 'string') throw new Error(error);
  await page.evaluate(WATCH);
  return { page, errors, warnings };
}

const stateOf = async (page: Page): Promise<State> => (await page.evaluate('window.retro32Play.state()')) as State;
const backendOf = async (page: Page): Promise<string> => ((await page.evaluate('window.retro32Play.diagnostics()')) as { backend: string }).backend;
const canvasesOf = async (page: Page): Promise<number> => (await page.evaluate('window.canvases.length')) as number;

/** How many colours the person sees, or sees in one place: a picture that is not there has one or two. */
async function coloursOf(page: Page, clip?: ScreenshotClip): Promise<number> {
  const { data } = PNG.sync.read(Buffer.from(await page.screenshot({ type: 'png', ...(clip ? { clip } : {}) })));
  const seen = new Set<number>();
  for (let i = 0; i < data.length; i += 4) seen.add(data.readUInt32BE(i));
  return seen.size;
}

async function until(what: () => Promise<boolean>, ms = 15_000): Promise<number> {
  const from = Date.now();
  while (Date.now() - from < ms) {
    if (await what()) return Date.now() - from;
    await sleep(15);
  }
  return Number.POSITIVE_INFINITY;
}

/** A recorded game, once as it is, and once with the graphics lost in the middle. */
async function recorded(browser: Browser, site: Site, backend: string, name: string, last: number): Promise<void> {
  const replay = JSON.parse(readFileSync(`${root}tests/replays/${name}.json`, 'utf8')) as { project: string };
  const { page, errors } = await open(browser, `${site.runtimeOrigin}/run.html?test=1&backend=${backend}`);
  const args = `${JSON.stringify(gameOfReplay(replay.project))}, ${JSON.stringify(replay)}, [${last}]`;
  type Run = { failures: string[]; hashes: { hash: string }[]; captures: Record<string, Rendered> };
  const pictureOf = (r: Run): Image => {
    const c = r.captures[last] as Rendered;
    return { width: c.width, height: c.height, data: new Uint8Array(Buffer.from(c.rgba, 'base64')) };
  };
  const whole = (await page.evaluate(`window.retro32Play.replay(${args})`)) as Run;
  const [broken, tick] = (await page.evaluate(`(async () => {
    const run = window.retro32Play.replay(${args});
    let tick = 0;
    while (tick < 100) {
      await new Promise((ok) => setTimeout(ok));
      const s = await window.retro32Play.state().catch(() => undefined);
      tick = s?.tick < ${last} ? s.tick : 0;
    }
    ${LOSE};
    return [await run, tick];
  })()`)) as [Run, number];
  const diff = compareImages(pictureOf(whole), pictureOf(broken));
  check(
    `${backend}: ${name} ends as it always does when the graphics are lost on the way`,
    broken.failures.length === 0 && broken.hashes.length > 0 && broken.hashes.at(-1)?.hash === whole.hashes.at(-1)?.hash && (await canvasesOf(page)) === 1,
    `lost at step ${tick}, ${broken.hashes.length} state hashes match, final ${broken.hashes.at(-1)?.hash}${broken.failures.length > 0 ? `; ${broken.failures.join('; ')}` : ''}`,
  );
  check(
    `${backend}: the picture of step ${last} is the same one`,
    diff.ratio <= MAX_DIFF_RATIO,
    `${(diff.ratio * 100).toFixed(4)}% of the pixels differ, ${pictureOf(broken).width}x${pictureOf(broken).height}`,
  );
  check(`${backend}: no errors in the page`, errors.length === 0, errors.join('; ') || 'console clean');
  await page.close();
}

/** The graphics process of the browser crashes while somebody plays. Each time in a browser of its own: after a few crashes Chrome does without graphics. */
async function crash(site: Site, backend: string, game: string): Promise<void> {
  const browser = await launch();
  try {
    const { page, errors } = await open(browser, `${site.runtimeOrigin}/run.html?hooks=1&backend=${backend}&game=${game}`);
    await until(async () => (await stateOf(page)).tick > 40);
    const before = await stateOf(page);
    const cdp = await browser.target().createCDPSession();
    const from = Date.now();
    await cdp.send('Browser.crashGpuProcess' as never);
    await until(async () => (await canvasesOf(page)) > 0);
    await until(async () => (await stateOf(page)).tick > before.tick + 30);
    const took = Date.now() - from;
    const after = await stateOf(page);
    check(
      `${backend}: a crash of the browser's graphics does not end ${game}`,
      after.tick > before.tick && errors.length === 0,
      `step ${before.tick}, half a second of play later step ${after.tick}, after ${took} ms; ${errors.join('; ') || 'no errors'}`,
    );
    const colours = await coloursOf(page);
    check(`${backend}: the picture is there again`, colours > 8, `${colours} colours, drawn with ${await backendOf(page)}`);
    const stood = (await stateOf(page)).status.player?.[0] ?? Number.NaN;
    await page.keyboard.down('ArrowRight');
    await sleep(500);
    await page.keyboard.up('ArrowRight');
    const went = (await stateOf(page)).status.player?.[0] ?? Number.NaN;
    check(`${backend}: the keys still reach the game`, went > stood + 0.5, `the player went from ${stood.toFixed(1)} to ${went.toFixed(1)}`);
  } finally {
    await browser.close();
  }
}

/** The mouse and the finger belong to the new canvas. */
async function tapped(browser: Browser, site: Site): Promise<void> {
  const { page } = await open(browser, `${site.runtimeOrigin}/run.html?hooks=1&backend=webgl2&game=tap-and-read`);
  // The status of this game does not say where the hero is, so his feet are looked for where he stands.
  const feet = async (): Promise<number> => await coloursOf(page, { x: 195, y: 435, width: 33, height: 20 });
  await sleep(300);
  await page.evaluate(LOSE);
  await until(async () => (await canvasesOf(page)) === 1);
  await until(async () => (await feet()) > 2);
  const standing = await feet();
  await page.mouse.click(400, 300);
  const took = await until(async () => (await feet()) === 1, 1500);
  check(
    'a tap on the new canvas reaches the game',
    standing > 2 && Number.isFinite(took),
    `the hero stood (${standing} colours), and ${took} ms after the tap he was in the air`,
  );
  await page.close();
}

/** The browser gives no graphics any more: the game waits and says so, and goes on from there when it gets them. */
async function refused(browser: Browser, site: Site): Promise<void> {
  const { page, errors } = await open(browser, `${site.runtimeOrigin}/run.html?hooks=1&backend=webgl2&game=sound-room`);
  const said = async (): Promise<string> =>
    (await page.evaluate(`(() => { const e = document.getElementById('away'); return e.hidden ? '' : e.textContent; })()`)) as string;
  const sound = async (): Promise<string> => ((await page.evaluate('window.retro32Play.sound()')) as { state: string } | undefined)?.state ?? 'none';
  await page.mouse.click(400, 300);
  await until(async () => (await sound()) === 'running');
  const heard = await sound();
  await page.evaluate(`${LOSE}; ${NO_MORE}`);
  await sleep(200);
  const early = await said();
  const at = await stateOf(page);
  const waited = await until(async () => /getting it back/.test(await said()));
  check(
    'a short loss is not worth a word, a longer one is',
    early === '' && waited < 3000,
    `after 0.2 s "${early}", after ${200 + waited} ms "${await said()}"`,
  );
  const quiet = await sound();
  const gave = await until(async () => /Try again/.test(await said()), 20_000);
  const later = await stateOf(page);
  check('the game waits meanwhile, in the same step', later.tick === at.tick && later.hash === at.hash && !later.paused, `step ${at.tick} and ${later.tick}`);
  check('and so do its sounds', heard === 'running' && quiet === 'suspended', `${heard}, then ${quiet}`);
  check('when the browser gives nothing it says what one can do', Number.isFinite(gave), await said());
  await page.evaluate('window.graphicsAgain()');
  await page.click('#away button');
  await until(async () => (await stateOf(page)).tick > at.tick);
  const again = await stateOf(page);
  check('"Try again" goes on from there', again.tick > at.tick && (await said()) === '' && (await canvasesOf(page)) > 1, `step ${at.tick}, then ${again.tick}`);
  await until(async () => (await sound()) === 'running');
  check('with its sounds', (await sound()) === 'running', await sound());
  check('none of it is an error', errors.length === 0, errors.join('; ') || 'console clean');
  await page.close();
}

/** WebGPU that is lost twice within a minute is not asked for a third time. */
async function twice(browser: Browser, site: Site): Promise<void> {
  const { page, warnings } = await open(browser, `${site.runtimeOrigin}/run.html?hooks=1&game=coin-run`);
  const used = [await backendOf(page)];
  for (const n of [1, 2]) {
    await page.evaluate(LOSE);
    await until(async () => (await canvasesOf(page)) === n);
    const { tick } = await stateOf(page);
    await until(async () => (await stateOf(page)).tick > tick + 10);
    used.push(await backendOf(page));
  }
  const colours = await coloursOf(page);
  check(
    'WebGPU that is lost twice in a minute makes place for WebGL2',
    used.join() === 'webgpu,webgpu,webgl2' && colours > 8 && warnings.some((w) => /WebGL2 takes its place/.test(w)),
    `${used.join(', then ')}; ${colours} colours`,
  );
  await page.close();
}

/**
 * Whether all was well with a picture is answered by another process, when the picture is long gone. A game does not wait for that, and it is told all
 * the same: a mistake is not only written down.
 */
async function wrongLater(browser: Browser, site: Site): Promise<void> {
  const { page, errors } = await open(browser, `${site.runtimeOrigin}/run.html?hooks=1&backend=webgpu&game=coin-run`);
  await until(async () => (await stateOf(page)).tick > 20);
  await page.evaluate(`(() => {
    const device = document.getElementById('view').getContext('webgpu').getConfiguration().device;
    const real = device.popErrorScope.bind(device);
    device.popErrorScope = () => {
      delete device.popErrorScope;
      return real().then(() => new Promise((ok) => setTimeout(() => ok({ message: 'made for this check' }), 60)));
    };
  })()`);
  const failure = (): string => errors.find((line) => line.includes('made for this check')) ?? '';
  const took = await until(async () => failure() !== '', 5000);
  const at = await stateOf(page);
  await sleep(300);
  check(
    'webgpu: a mistake that is reported when its picture is gone still ends the game, and is told',
    Number.isFinite(took) && (await stateOf(page)).tick === at.tick,
    `after ${took} ms at step ${at.tick}: "${failure()}"`,
  );
  await page.close();
}

const launch = (): Promise<Browser> =>
  puppeteer.launch({ executablePath: chromePath(), headless: true, args: [...CHROME_ARGS, '--autoplay-policy=user-gesture-required'] });

const site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: `${root}dist/runtime`, games: await testGames() });
const browser = await launch();
try {
  console.log(`browser: ${await browser.version()}`);
  for (const backend of ['webgl2', 'webgpu']) {
    await recorded(browser, site, backend, 'coin-run-clear', 700);
    await recorded(browser, site, backend, 'gem-garden-clear', 690);
  }
  await tapped(browser, site);
  await refused(browser, site);
  await twice(browser, site);
  await wrongLater(browser, site);
  await crash(site, 'webgl2', 'coin-run');
  await crash(site, 'webgpu', 'gem-garden');
} finally {
  await browser.close();
  await site.close();
}
console.log(failed > 0 ? `${failed} check(s) of the graphics failed` : 'all checks of the graphics passed');
if (failed > 0) process.exit(1);
