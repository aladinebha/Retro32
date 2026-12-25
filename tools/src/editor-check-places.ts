/** The start page, the five places and the palette (the `places` group of `editor-check.ts`). */
import type { Browser } from 'puppeteer-core';
import { type Ed, openEditor, type Report, shotPath, sleep } from './editor-kit.ts';

const A = 'places';

const titles = (ed: Ed): Promise<string[]> => ed.page.$$eval('.card-title', (l) => l.map((e) => e.textContent ?? ''));
const placeOf = (ed: Ed): Promise<string> => ed.page.$eval('.editor', (e) => /at-(\w+)/.exec(e.className)?.[1] ?? '');
const chosen = (ed: Ed): Promise<string[]> => ed.page.$$eval('.tree .selected .name', (l) => l.map((e) => e.textContent ?? ''));

/** Holds Alt and presses a key. */
async function alt(ed: Ed, key: '1' | '2' | '3' | '4'): Promise<void> {
  await ed.page.keyboard.down('Alt');
  await ed.page.keyboard.press(key);
  await ed.page.keyboard.up('Alt');
}

async function openPalette(ed: Ed): Promise<void> {
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('k');
  await ed.page.keyboard.up('Control');
  await ed.wait('.palette input');
}

export async function places(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const game = 'Moon Under the Hill';

  // -- a game is started from the page itself --
  await ed.press('.start', game);
  await ed.wait('.editor .workspace');
  await ed.until(
    () => document.querySelector<HTMLElement>('.vp-area')?.dataset.drawn !== undefined || document.querySelector('.story') !== null,
    30_000,
    'the game',
  );
  const url = ed.page.url();

  // -- the tree --
  await ed.place('scene');
  const tree = await ed.page.$eval('.tree', (e) => ({
    height: e.clientHeight,
    row: (e.querySelector('[role="treeitem"]') as HTMLElement).getBoundingClientRect().height,
  }));
  report.check(
    A,
    'at 1280 x 800 the scene tree has room for at least 20 rows of 30 pixels',
    tree.row === 30 && Math.floor(tree.height / tree.row) >= 20,
    `${tree.height} pixels, rows of ${tree.row}: ${Math.floor(tree.height / tree.row)} rows`,
  );

  // -- the places, by the keyboard and by their buttons --
  const seen: string[] = [];
  for (const key of ['1', '2', '3', '4'] as const) {
    await alt(ed, key);
    await ed.frames(3);
    seen.push(await placeOf(ed));
  }
  const buttons = await ed.page.$$eval('.places [data-place]', (l) => l.map((e) => e.textContent?.trim()));
  report.check(
    A,
    'Alt and 1 to 4 go to Story, Scene, Animate and Code, which are also four buttons at the top',
    seen.join() === 'story,scene,animate,code' && buttons.join() === 'Story,Scene,Animate,Code',
    `by keys: ${seen.join(', ')}; buttons: ${buttons.join(', ')}`,
  );

  // -- everything is found by name --
  const project = await ed.savedUntil((p) => p.scenes.length > 0);
  const more = project as unknown as { assets: { id: string; kind: string }[]; story: { dialogues: { id: string }[] } };
  const scene = project?.scenes.find((s) => s.id === project.entryScene);
  const wanted: [string, string, string][] = [
    ['an action', 'Show or hide the grid', 'Show or hide the grid'],
    ['a scene', scene?.name ?? '', scene?.name ?? ''],
    ['a thing', scene?.entities.at(-1)?.name ?? '', scene?.entities.at(-1)?.name ?? ''],
    ['an asset', more.assets.find((a) => a.kind !== 'script')?.id ?? '', more.assets.find((a) => a.kind !== 'script')?.id ?? ''],
    ['a dialogue', more.story.dialogues[0]?.id ?? '', more.story.dialogues[0]?.id ?? ''],
  ];
  const missed: string[] = [];
  for (const [what, type, name] of wanted) {
    // The tools of the scene are offered where there is a scene.
    await ed.place('scene');
    await openPalette(ed);
    await ed.page.keyboard.type(type);
    await sleep(120);
    const found = await ed.page.$$eval('.palette-row .name', (l) => l.map((e) => e.textContent ?? ''));
    if (name === '' || !found.some((f) => f.includes(name))) missed.push(`${what} "${name}" (found ${found.slice(0, 4).join(', ')})`);
    await ed.page.keyboard.press('Escape');
    await ed.until(() => document.querySelector('.palette') === null, 3000, 'the palette to close');
  }
  report.check(
    A,
    'Ctrl+K opens one field that finds an action, a scene, a thing, an asset and a dialogue by name, and Escape closes it',
    missed.length === 0,
    missed.length === 0 ? wanted.map(([what, , name]) => `${what}: ${name}`).join('; ') : `missed: ${missed.join('; ')}`,
  );
  await ed.place('scene');
  const last = scene?.entities.at(-1)?.name ?? '';
  await openPalette(ed);
  await ed.page.keyboard.type(last);
  await sleep(120);
  // The things of the scene come after the actions: down to the first one that is a thing.
  const at = await ed.page.$$eval('.palette-row', (l, n) => l.findIndex((e) => e.querySelector('.name')?.textContent === n), last);
  for (let i = 0; i < at; i++) await ed.page.keyboard.press('ArrowDown');
  await ed.page.keyboard.press('Enter');
  await ed.frames(4);
  const taken = await ed.page.$eval('#entity-name', (e) => (e as HTMLInputElement).value).catch(() => '');
  report.check(A, 'the arrow keys and Enter take a found thing: it is selected in the scene', taken === last, `asked for "${last}", selected "${taken}"`);

  // -- what a project remembers --
  await ed.place('story');
  await ed.press('.panel.list button', 'island');
  await ed.wait('.story .cm-content', 30_000);
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library');
  await ed.openGame(game);
  await ed.frames(6);
  const back = await placeOf(ed);
  const text = await ed.page.$eval('.story', (e) => (e as HTMLElement).checkVisibility()).catch(() => false);
  await ed.place('scene');
  const still = await chosen(ed);
  await ed.page.goto('about:blank');
  await ed.page.goto(url, { waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.frames(6);
  const reloaded = [await placeOf(ed), ...(await chosen(ed))];
  report.check(
    A,
    'a project opens again in the place it was left in, with the same dialogue open and the same thing selected; also after the page is loaded anew',
    back === 'story' && text && still.join() === last && reloaded.join() === `scene,${last}`,
    `came back to ${back}, the dialogue is open: ${text}, selected: ${still.join()}; after loading the page: ${reloaded.join(', ')}`,
  );

  // -- the start page --
  await sleep(1500);
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library .hero');
  await ed.until(() => document.querySelector('.hero img') !== null, 5000, 'the picture of the game').catch(() => undefined);
  const picture = await ed.page
    .$eval('.hero img', async (e) => {
      const img = e as HTMLImageElement;
      await img.decode();
      const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight);
      const ctx = c.getContext('2d') as OffscreenCanvasRenderingContext2D;
      ctx.drawImage(img, 0, 0);
      const { data } = ctx.getImageData(0, 0, c.width, c.height);
      const colours = new Set<number>();
      for (let i = 0; i < data.length; i += 4 * 97) colours.add(((data[i] as number) << 16) | ((data[i + 1] as number) << 8) | (data[i + 2] as number));
      return { width: c.width, height: c.height, colours: colours.size };
    })
    .catch(() => undefined);
  await ed.page.screenshot({ path: shotPath('hub.png') });
  report.check(
    A,
    'the start page shows a picture of the game, taken from its scene',
    picture !== undefined && picture.width > 200 && picture.colours > 20,
    picture ? `${picture.width} x ${picture.height}, ${picture.colours} colours` : 'no picture',
  );
  await ed.gameMenu(game, 'Rename');
  await ed.type('.dialog input[type=text]', 'My Moon');
  await ed.waitText('.card-title', 'My Moon');
  await ed.gameMenu('My Moon', 'Make a copy');
  await ed.until(() => document.querySelectorAll('.card').length === 2, 10_000, 'the copy');
  const names = await titles(ed);
  await openPalette(ed);
  await ed.page.keyboard.type('moon');
  await sleep(120);
  const games = await ed.page.$$eval('.palette-list [role=group][aria-label="Your games"] .name', (l) => l.map((e) => e.textContent ?? ''));
  await ed.page.keyboard.press('Escape');
  const copyName = names.find((n) => n !== 'My Moon') ?? '';
  await ed.openGame(copyName);
  const inCopy = await ed.page.$eval('.project-name .name', (e) => e.textContent ?? '');
  report.check(
    A,
    'a game is renamed and copied on the start page without opening it, both are found by Ctrl+K there, and the copy opens',
    names.length === 2 && names.includes('My Moon') && games.length === 2 && inCopy === copyName,
    `cards: ${names.join(', ')}; found: ${games.join(', ')}; opened "${inCopy}"`,
  );
  report.check(A, 'the run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}
