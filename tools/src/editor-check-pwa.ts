/**
 * Checks of the update bar and the install button in a real browser (the `pwa` group of `editor-check.ts`): headless Chrome, the real
 * build. The update checks use a copy of the build served from a temporary folder whose service worker file is changed between visits
 * the way a new build would change it (a new build id, so the browser sees a different worker and installs it): the browser does the
 * rest, with its own update, install, activate and takeover. That is a simulated second build, not a real one (the file names of the
 * copy stay the same). The install checks make the browser's `beforeinstallprompt` event themselves, because a headless browser
 * shows no install offer; the report says so.
 */
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'puppeteer-core';
import { type Ed, openEditor, PHONE, type Report, root, shellDir, shotPath, sleep } from './editor-kit.ts';
import { serveSite } from './site.ts';

const A = 'update and install';

/** What a `beforeinstallprompt` event has that the page uses, made by hand: `prompt()` counted, and the person's answer. */
const OFFER = `(outcome) => {
  const e = new Event('beforeinstallprompt', { cancelable: true });
  globalThis.__prompts = globalThis.__prompts ?? 0;
  e.prompt = () => { globalThis.__prompts++; return Promise.resolve(); };
  e.userChoice = Promise.resolve({ outcome, platform: 'web' });
  dispatchEvent(e);
  return e.defaultPrevented;
}`;

/** The buttons that are too small for a finger, or on a wide screen for a mouse, or not inside the page. */
const smallOnes = (ed: Ed, selector: string): Promise<string[]> =>
  ed.page.$$eval(selector, (l) => {
    const least = innerWidth < 900 ? 43.5 : 29.5;
    return l
      .filter((b) => (b as HTMLElement).offsetParent !== null)
      .map((b) => ({ n: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 24), r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.width < least || r.height < least || r.left < -0.5 || r.right > document.documentElement.clientWidth + 0.5)
      .map(({ n, r }) => `${n} ${r.width.toFixed(0)}x${r.height.toFixed(0)} at ${r.left.toFixed(0)},${r.top.toFixed(0)}`);
  });

// -- the install button -------------------------------------------------------------------------------------------

async function installButton(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { before: `globalThis.__real = 0; addEventListener('beforeinstallprompt', () => { globalThis.__real++; });` });
  await ed.wait('.library');
  await sleep(600);
  const real = await ed.page.evaluate('globalThis.__real');
  const none = (await ed.page.$('.install')) === null;
  report.check(A, 'the library has no Install button until the browser offers to install the editor', none, `real offers seen in headless Chrome: ${real}`);

  const prevented = await ed.page.evaluate(`(${OFFER})('accepted')`);
  const button = await ed.wait('.install');
  const name = await button.evaluate((b) => b.getAttribute('aria-label'));
  report.check(
    A,
    'an offer from the browser (made by the check) puts Install app in the top bar, and the page holds back the browser\u2019s own bar until the button is pressed',
    prevented === true && name === 'Install the editor as an app',
    `defaultPrevented: ${prevented}; the button's name: ${name}`,
  );
  await button.click();
  await ed.until(() => document.querySelector('.install') === null, 5000, 'the button to go after it was used');
  const prompts = await ed.page.evaluate('globalThis.__prompts');
  await ed.waitText('.toast', 'installing');
  const toast = await ed.page.$eval('.toast', (e) => (e as HTMLElement).innerText);
  report.check(
    A,
    'pressing Install app shows the browser\u2019s own question once, says that it is installing when the answer is yes, and the button goes (the offer can be used once)',
    prompts === 1 && /installing the editor/.test(toast),
    `prompt() calls: ${prompts}; message: ${toast}`,
  );

  await ed.page.evaluate(`(${OFFER})('dismissed')`);
  await ed.wait('.install');
  const back = true;
  await ed.page.evaluate("dispatchEvent(new Event('appinstalled'))");
  await ed.until(() => document.querySelector('.install') === null, 5000, 'the button to go when the app is installed');
  report.check(
    A,
    'a new offer brings the button back, and the browser\u2019s "app installed" message takes it away',
    back,
    'button present after the second offer; gone after appinstalled',
  );
  report.check(
    A,
    'the install run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();

  // On a phone: icon only, beside the others, every one at least 44 pixels, nothing outside the screen.
  const phoneContext = await browser.createBrowserContext();
  const phone = await openEditor(phoneContext, base, { viewport: PHONE });
  await phone.wait('.library');
  await phone.page.evaluate(`(${OFFER})('accepted')`);
  await phone.wait('.install');
  const small = await smallOnes(phone, '.hub-bar button');
  const sideways = await phone.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  const labelHidden = await phone.page.$eval('.install .label', (e) => {
    const r = e.getBoundingClientRect();
    return r.width <= 1 && r.height <= 1;
  });
  const buttons = await phone.page.$$eval('.hub-bar button', (b) => b.map((x) => (x.getAttribute('aria-label') ?? x.textContent ?? '').trim().slice(0, 30)));
  await phone.page.screenshot({ path: shotPath('install-phone.png') });
  report.check(
    A,
    'phone size: Install, Find, Open a file and New project fit the top bar of a 390 px screen, each at least 44 CSS pixels, with Install as an icon, and nothing scrolls sideways',
    small.length === 0 && !sideways && labelHidden && buttons.length === 4,
    `buttons: ${buttons.join(' | ')}; too small or outside: ${small.join('; ') || 'none'}; sideways scroll: ${sideways}; label hidden: ${labelHidden}`,
  );
  report.check(A, 'the phone run was clean', phone.problems.length === 0, clean(phone));
  await phoneContext.close();
}

// -- the update bar ------------------------------------------------------------------------------------------------

const idPattern = /\$\{\w+\}([0-9a-f]{12})`/g;

/** The build id inside the copy's service worker file. */
function buildOf(dir: string): string {
  const found = new Set([...readFileSync(`${dir}/editor/sw.js`, 'utf8').matchAll(idPattern)].map((m) => m[1]));
  if (found.size !== 1) throw new Error(`expected one build id in the copy of sw.js, found: ${[...found].join(', ') || 'none'}`);
  return [...found][0] as string;
}

/** "Deploys" a new build: the worker file gets another build id, so the browser sees a different worker and its cache has another name. */
function deploy(dir: string, next: string): void {
  const old = buildOf(dir);
  const path = `${dir}/editor/sw.js`;
  writeFileSync(path, readFileSync(path, 'utf8').split(old).join(next));
  if (buildOf(dir) !== next) throw new Error('the copy of sw.js did not take the new build id');
}

const cacheNames = (ed: Ed): Promise<string[]> => ed.page.evaluate(async () => (await caches.keys()).filter((n) => n.startsWith('retro32-editor-')).sort());

/** What a page does when it comes back on screen: the editor looks for a newer worker. */
const comeBack = (ed: Ed): Promise<unknown> => ed.page.evaluate("document.dispatchEvent(new Event('visibilitychange'))");

async function updateBar(browser: Browser, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'r32-pwa-'));
  cpSync(shellDir, dir, { recursive: true });
  const site = await serveSite({ shellDir: dir, runtimeDir: `${root}dist/runtime` });
  try {
    const first = buildOf(dir);
    // -- the library ----------------------------------------------------------------------------------------------
    const context = await browser.createBrowserContext();
    const ed = await openEditor(context, site.shellOrigin);
    await ed.wait('.library');
    await ed.until(() => navigator.serviceWorker.controller !== null, 20_000, 'the first worker to take over the page');
    await sleep(1500);
    const quiet = (await ed.page.$('.update-bar')) === null;
    const names1 = await cacheNames(ed);
    report.check(
      A,
      'a first visit shows no update bar: the first worker taking over the page is not news',
      quiet && names1.join() === `retro32-editor-${first}`,
      `caches after the first visit: ${names1.join(', ')}`,
    );

    deploy(dir, 'bbbbbbbbbbbb');
    await comeBack(ed);
    await ed.wait('.update-bar');
    const text = await ed.page.$eval('.update-bar', (e) => (e as HTMLElement).innerText);
    // The page hears about the takeover before the new worker's activation has deleted the old cache, so wait for that too.
    await ed.until(
      async () => (await caches.keys()).filter((n) => n.startsWith('retro32-editor-')).join() === 'retro32-editor-bbbbbbbbbbbb',
      15_000,
      "the old build's cache to be deleted",
    );
    const names2 = await cacheNames(ed);
    const barSmall = await smallOnes(ed, '.update-bar button');
    report.check(
      A,
      'a new build on the server (simulated by changing the build id in the copy of the worker file) is found when the page comes back on screen: the browser installs it, it takes over, and a bar says a new version is ready',
      /A new version of the editor is ready/.test(text) && names2.join() === 'retro32-editor-bbbbbbbbbbbb' && barSmall.length === 0,
      `bar: "${text.replace(/\s+/g, ' ').trim()}"; caches now: ${names2.join(', ')} (the old build's cache was deleted by the new worker); buttons too small: ${barSmall.join('; ') || 'none'}`,
    );

    // The page that is open keeps working with the bar up.
    await ed.press('button', 'New project');
    await ed.wait('.dialog');
    const dialog = await ed.page.$$eval('.dialog button.choice', (b) => b.length);
    await ed.page.keyboard.press('Escape');
    await ed.until(() => document.querySelector('.dialog') === null, 5000, 'the dialog to close');
    report.check(
      A,
      'the page that is open keeps working while the bar is up (New project opens its dialog with its templates)',
      dialog > 0,
      `${dialog} choices in the dialog`,
    );

    await ed.press('.update-bar button', 'Later');
    await ed.until(() => document.querySelector('.update-bar') === null, 5000, 'the bar to go');
    // A second look inside the rate limit does not find the next build.
    deploy(dir, 'cccccccccccc');
    await comeBack(ed);
    await sleep(2500);
    const names3 = await cacheNames(ed);
    report.check(
      A,
      'Later puts the bar away, and a second look within five minutes is not made (the next build is not installed yet)',
      (await ed.page.$('.update-bar')) === null && names3.join() === 'retro32-editor-bbbbbbbbbbbb',
      `caches: ${names3.join(', ')}`,
    );
    report.check(
      A,
      'the library run was clean: no console errors or warnings, no failed requests, no policy violations',
      ed.problems.length === 0 && (await ed.violations()).length === 0,
      clean(ed),
    );
    await context.close();

    // -- inside a project: Reload saves first --------------------------------------------------------------------------
    const inside = await browser.createBrowserContext();
    const pe = await openEditor(inside, site.shellOrigin);
    await pe.wait('.library');
    await pe.until(() => navigator.serviceWorker.controller !== null, 20_000, 'the worker to take over the page');
    await pe.press('button', 'New project');
    await pe.wait('.dialog');
    await pe.press('.dialog button.choice', 'Coin Run');
    await pe.wait('.editor .workspace');
    await pe.page.waitForSelector('.vp-area[data-drawn]', { timeout: 20_000 });
    deploy(dir, 'dddddddddddd');
    await comeBack(pe);
    await pe.wait('.editor > .update-bar');
    const placed = await pe.page.evaluate(() => {
      const bar = document.querySelector('.editor > .update-bar')?.getBoundingClientRect();
      const work = document.querySelector('.workspace')?.getBoundingClientRect();
      return bar && work ? { barBottom: bar.bottom, workTop: work.top } : undefined;
    });
    await pe.page.screenshot({ path: shotPath('update-bar-editor.png') });
    await pe.type('#project-name-field', 'Saved Before Reload');
    const unsaved = await pe.page.$eval('.save-status', (e) => (e as HTMLElement).innerText);
    const navigation = pe.page.waitForNavigation({ waitUntil: 'load', timeout: 30_000 });
    await pe.press('.update-bar button', 'Reload');
    await navigation;
    await pe.wait('.editor .workspace');
    await pe.until(() => document.querySelector('.project-name')?.textContent === 'Saved Before Reload', 10_000, 'the saved name to show after the reload');
    const stored = JSON.parse(await pe.readFile('project.json')) as { name?: string };
    const names4 = await cacheNames(pe);
    const barAfter = await pe.page.$('.update-bar');
    report.check(
      A,
      'inside a project the bar sits above the workspace, and Reload saves a change that was still waiting (the name typed a moment before) and then loads the new version with the project open',
      placed !== undefined &&
        placed.barBottom <= placed.workTop + 0.5 &&
        /Unsaved changes/.test(unsaved) &&
        stored.name === 'Saved Before Reload' &&
        barAfter === null &&
        names4.join() === 'retro32-editor-dddddddddddd',
      `status just before pressing Reload: "${unsaved}"; the stored name after the reload: "${stored.name}"; the bar after: ${barAfter ? 'still there' : 'gone'}; caches: ${names4.join(', ')}`,
    );
    report.check(A, 'the run inside a project was clean', pe.problems.length === 0 && (await pe.violations()).length === 0, clean(pe));
    await inside.close();

    // -- a phone -------------------------------------------------------------------------------------------------
    const phoneContext = await browser.createBrowserContext();
    const phone = await openEditor(phoneContext, site.shellOrigin, { viewport: PHONE });
    await phone.wait('.library');
    await phone.until(() => navigator.serviceWorker.controller !== null, 20_000, 'the worker to take over the page');
    deploy(dir, 'eeeeeeeeeeee');
    await comeBack(phone);
    await phone.wait('.update-bar');
    const small = await smallOnes(phone, '.update-bar button, .topbar button');
    const sideways = await phone.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    await phone.page.screenshot({ path: shotPath('update-bar-phone.png') });
    report.check(
      A,
      'phone size: the update bar fits a 390 px screen with Reload and Later at least 44 CSS pixels each way, and nothing scrolls sideways',
      small.length === 0 && !sideways,
      `too small or outside: ${small.join('; ') || 'none'}; sideways scroll: ${sideways}`,
    );
    report.check(A, 'the phone run was clean', phone.problems.length === 0, clean(phone));
    await phoneContext.close();
  } finally {
    await site.close().catch(() => undefined);
  }
  report.notVerified(
    A,
    'a real second build (different file names for the changed files), an installed app updating on a phone, another open tab of the same app, the browser\u2019s own install question, the editor\u2019s Install button on iPhone (Safari has no such event)',
    'the second build is a copy of the build with another build id in the service worker file; the install offer is an event made by the check',
  );
}

export async function pwa(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  await installButton(browser, base, report, clean);
  await updateBar(browser, report, clean);
}
