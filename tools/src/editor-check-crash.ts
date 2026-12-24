/**
 * The screen a person gets when the page fails while it is being drawn (the `crash` group of `editor-check.ts`). There is no honest way to make the
 * real editor fail on purpose from the outside, so the check serves a copy of the build in which one place is changed to throw (the row of the
 * entity tree), as the `pwa` group serves a copy with another build id. What it looks at is what the page then does: it used to leave an empty
 * page, and the address of the project brought the empty page back at every reload.
 */
import { cpSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'puppeteer-core';
import { type Ed, openEditor, type Report, root, shellDir, shotPath } from './editor-kit.ts';
import { serveSite } from './site.ts';

const A = 'crash screen';

export async function crash(browser: Browser, report: Report, _clean: (ed: Ed) => string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'r32-crash-'));
  cpSync(shellDir, dir, { recursive: true });
  // The row of the entity tree is drawn from `({ entity, depth, hasChildren }) => ...`; the copy's version of that function throws first.
  // It is in one of the chunks, because the screen of a project is loaded after the library.
  const place = /\(\{entity:[\w$]+,depth:[\w$]+,hasChildren:[\w$]+\}\)=>\{/g;
  const scripts = ['editor.js', ...readdirSync(`${dir}/editor/chunks`).map((name) => `chunks/${name}`)].filter((name) => name.endsWith('.js'));
  const found = scripts
    .map((name) => ({ file: `${dir}/editor/${name}`, js: readFileSync(`${dir}/editor/${name}`, 'utf8') }))
    .flatMap((script) => (script.js.match(place) ?? []).map(() => script));
  const [only] = found;
  if (!only || found.length !== 1)
    throw new Error(
      `expected the entity tree's row function exactly once in the build, found ${found.length}: the build has changed, so this check must be updated`,
    );
  const { file, js } = only;
  writeFileSync(
    file,
    js.replace(place, (m) => `${m}throw new Error("planted failure for the crash screen check");`),
  );

  const site = await serveSite({ shellDir: dir, runtimeDir: `${root}dist/runtime` });
  try {
    const context = await browser.createBrowserContext();
    const ed = await openEditor(context, site.shellOrigin);
    await ed.wait('.library');
    const stored = (): Promise<string[]> =>
      ed.page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const dir = await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects');
        const names: string[] = [];
        for await (const [name] of dir.entries()) names.push(name);
        return names.sort();
      });
    report.check(
      A,
      'the library of the copy is drawn as usual (what is changed is the tree of an open project)',
      (await ed.page.$('.library .cards, .library')) !== null,
      'library shown',
    );

    await ed.press('button', 'New project');
    await ed.wait('.dialog');
    await ed.press('.dialog button.choice', 'Empty 2D game');
    await ed.wait('.crash', 15_000);
    const text = await ed.page.$eval('.crash', (e) => e.textContent ?? '');
    const buttons = await ed.page.$$eval('.crash button', (bs) => bs.map((b) => b.textContent ?? ''));
    const alert = await ed.page.$eval('.crash [role="alert"]', (e) => e.textContent ?? '').catch(() => '');
    await ed.page.screenshot({ path: shotPath('crash-screen.png') });
    report.check(
      A,
      'when drawing fails the page says so in words, shows what failed, and offers the way back, instead of an empty page',
      /could not draw this screen/.test(alert) &&
        /planted failure/.test(text) &&
        buttons.includes('Back to the library') &&
        buttons.includes('Reload the page'),
      `alert: "${alert.slice(0, 60)}"; shows "${text.slice(text.indexOf('Error')).slice(0, 80)}"; buttons: ${buttons.join(' / ')}`,
    );
    const before = await stored();
    report.check(
      A,
      'the project that was being made is kept in the browser: the failure of the screen did not delete it',
      before.length === 1,
      `project folders: ${before.join(', ')}`,
    );

    await ed.press('.crash button', 'Back to the library');
    await ed.wait('.library .cards .card', 10_000);
    const crashed = (await ed.page.$('.crash')) !== null;
    const cards = await ed.page.$$eval('.library .cards .card', (c) => c.length);
    report.check(
      A,
      'Back to the library shows the library, with the project in it, and no crash screen',
      !crashed && cards === 1 && new URL(ed.page.url()).hash === '#/',
      `address ${new URL(ed.page.url()).hash}; ${cards} project card(s); crash screen shown: ${crashed}`,
    );

    // The address of the project, loaded anew, shows the screen again (the copy still fails), and the library is still one step away.
    await ed.page.goto(`${site.shellOrigin}/editor/#/p/${before[0]}`, { waitUntil: 'load' });
    await ed.page.reload({ waitUntil: 'load' });
    await ed.wait('.crash', 15_000);
    const shownAgain = (await ed.page.$eval('.crash [role="alert"]', (e) => e.textContent ?? '').catch(() => '')).includes('could not draw this screen');
    await ed.press('.crash button', 'Back to the library');
    await ed.wait('.library .cards .card', 10_000);
    const cardsAgain = await ed.page.$$eval('.library .cards .card', (c) => c.length);
    report.check(
      A,
      'after the address of the project is loaded anew the failure shows the same screen, and the way back works again',
      shownAgain && cardsAgain === 1 && (await ed.page.$('.crash')) === null,
      `crash screen after the reload: ${shownAgain}; after Back: ${cardsAgain} project card(s), crash screen gone: ${(await ed.page.$('.crash')) === null}`,
    );
    const thrown = ed.problems.filter((p) => !/planted failure/.test(p));
    report.check(
      A,
      'the only thing in the console is the planted failure itself',
      thrown.length === 0,
      thrown.length ? (thrown[0]?.slice(0, 160) ?? '') : 'nothing else',
    );
    await context.close();
  } finally {
    await site.close();
  }
}
