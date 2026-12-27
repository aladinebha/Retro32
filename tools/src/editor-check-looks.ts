/**
 * Checks of how scenes look (the `looks` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A scripted person opens a game with
 * a 2D night and a 3D room, gives the same scene three looks one after another, changes single parts and the palette, and adds a lamp and snow.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'puppeteer-core';
import { chooseFile, rawZip } from './editor-check-zip.ts';
import { type Ed, openEditor, PHONE, type Pixels, type Report, root, type SavedProject, shotPath } from './editor-kit.ts';

const A = 'how scenes look';

type Look = Record<string, unknown>;
type Shown = SavedProject & { settings: { look?: Look } };
type Scene = SavedProject['scenes'][number] & { look?: Look; fade?: unknown };
const partOf = (p: SavedProject | undefined, scene: string): Scene | undefined => p?.scenes.find((s) => s.id === scene);
/** Everything that is not a look. */
const content = (p: SavedProject | undefined): string => JSON.stringify(p, (key, value) => (key === 'look' ? undefined : value));

/** The picture of the scene, without what the editor draws over it, and without its messages. */
async function picture(ed: Ed): Promise<Pixels> {
  await ed.frames(6);
  const only = await ed.page.addStyleTag({ content: '.toasts, .vp * { visibility: hidden } .vp .vp-picture { visibility: visible }' });
  const box = await ed.page.$eval('.vp-area', (e) => {
    const { left, top, width, height } = e.getBoundingClientRect();
    return { x: left, y: top, width, height };
  });
  await ed.frames(2);
  const seen = await ed.pixels({ x: box.x + 4, y: box.y + 4, width: box.width - 8, height: box.height - 8 });
  await only.evaluate((e) => (e as Element).remove());
  return seen;
}

const coloursOf = (p: Pixels): Set<string> => {
  const seen = new Set<string>();
  for (let i = 0; i < p.data.length; i += 4) seen.add(`${p.data[i]},${p.data[i + 1]},${p.data[i + 2]}`);
  return seen;
};
/** The part of the pixels that are clearly different. */
const unlike = (a: Pixels, b: Pixels): number => {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) if ([0, 1, 2].some((k) => Math.abs((a.data[i + k] as number) - (b.data[i + k] as number)) > 6)) n++;
  return n / (a.data.length / 4);
};
/** Where two pictures differ, for the report. */
const whereUnlike = (a: Pixels, b: Pixels): string => {
  let [left, top, right, bottom] = [a.width, a.height, -1, -1];
  for (let i = 0; i < a.data.length; i += 4) {
    if (![0, 1, 2].some((k) => Math.abs((a.data[i + k] as number) - (b.data[i + k] as number)) > 6)) continue;
    const [x, y] = [(i / 4) % a.width, Math.floor(i / 4 / a.width)];
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
  }
  return right < 0 ? '' : ` (from ${left}, ${top} to ${right}, ${bottom} of ${a.width} × ${a.height})`;
};
const percent = (n: number): string => `${(n * 100).toFixed(1)}%`;

async function viewItem(ed: Ed, item: string): Promise<void> {
  if (!(await ed.page.$('.vp-menu'))) await ed.click('.vp-zoom');
  await ed.press('.vp-menu button', item);
  if (await ed.page.$('.vp-menu')) await ed.click('.vp-zoom');
}

/** The greens of the engine's Game Boy look. */
const GREENS = ['16,32,40', '52,100,84', '136,188,108', '226,246,206'];

async function threeLooks(ed: Ed, report: Report, scene: string, what: string): Promise<void> {
  const before = await ed.saved();
  const seen: Record<string, Pixels> = {};
  for (const look of ['modern', 'ps1', 'game-boy']) {
    await ed.page.select('#scene-look', look);
    await ed.savedUntil((p) => partOf(p, scene)?.look?.preset === look);
    seen[look] = await picture(ed);
    await ed.page.screenshot({ path: shotPath(`look-${scene}-${look}.png`) });
  }
  const after = await ed.saved();
  const [modern, ps1, boy] = [seen.modern, seen.ps1, seen['game-boy']] as [Pixels, Pixels, Pixels];
  const greens = [...coloursOf(boy)];
  const apart = [unlike(modern, ps1), unlike(modern, boy), unlike(ps1, boy)];
  report.check(
    A,
    `${what} in three looks: each choice is one press, the three pictures differ, the Game Boy one has its four greens and no other colour, and nothing else of the project has changed`,
    content(before) === content(after) &&
      greens.length <= 4 &&
      greens.every((c) => GREENS.includes(c)) &&
      apart[0] !== 0 &&
      apart.slice(1).every((n) => n > 0.5),
    `different: modern and PS1 ${percent(apart[0] as number)}, modern and Game Boy ${percent(apart[1] as number)}, PS1 and Game Boy ${percent(apart[2] as number)}; colours: modern ${coloursOf(modern).size}, PS1 ${coloursOf(ps1).size}, Game Boy ${greens.length}; the rest of the project is ${content(before) === content(after) ? 'the same' : 'CHANGED'}`,
  );
}

export async function looks(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const file = (path: string) => ({ name: path, data: readFileSync(`${root}tests/games/atmosphere/${path}`), deflate: true });
  const path = join(mkdtempSync(join(tmpdir(), 'r32-looks-')), 'atmosphere.zip');
  writeFileSync(path, rawZip([file('project.json'), file('scripts/clock.ts')]));
  await chooseFile(ed, () => ed.press('button', 'Open a file'), path);
  await ed.wait('.editor .workspace');

  // -- a 2D night -----------------------------------------------------------------------------------------------------
  await ed.press('.vp-dim button', '2D');
  await ed.wait('.vp-area[data-look="on"]');
  await ed.savedUntil(() => true);
  const night = await picture(ed);
  await viewItem(ed, 'Game look');
  await ed.wait('.vp-area[data-look="off"]');
  const bare = await picture(ed);
  await viewItem(ed, 'Game look');
  await ed.wait('.vp-area[data-look="on"]');
  const again = await picture(ed);
  report.check(
    A,
    'the 2D view shows the night of the scene and the light of its lamps, and Game look in the menu of the view takes them away and brings them back',
    unlike(night, bare) > 0.5 && unlike(night, again) === 0,
    `without the look ${percent(unlike(night, bare))} of the picture is different; with it again ${percent(unlike(night, again))}${whereUnlike(night, again)}`,
  );
  await threeLooks(ed, report, 'yard', 'a 2D scene');

  // -- single parts -----------------------------------------------------------------------------------------------------
  await ed.press('#p-scene-body button.link', 'Every part of it');
  await ed.wait('#scene-look-parts');
  const flat = await ed.page.$$eval('#scene-look-parts label', (l) => l.map((e) => e.textContent ?? ''));
  await ed.type('[id="f-scene-look.grain"]', '0.4');
  await ed.savedUntil((p) => partOf(p, 'yard')?.look?.grain === 0.4);
  await ed.page.select('[id="f-scene-look.palette"]', 'own');
  await ed.wait('.swatches input');
  await ed.press('.palette-input button', 'One less');
  const parts = await ed.savedUntil((p) => ((partOf(p, 'yard')?.look?.palette as { colors?: unknown[] } | undefined)?.colors?.length ?? 0) === 3);
  const three = coloursOf(await picture(ed));
  report.check(
    A,
    'every part can be set alone, over the preset: grain, and a palette of one’s own from which one colour is taken away',
    JSON.stringify(partOf(parts, 'yard')?.look) ===
      JSON.stringify({ preset: 'game-boy', palette: { colors: ['#102028', '#346454', '#88bc6c'], dither: 0.5 }, grain: 0.4 }) && three.size === 3,
    `stored: ${JSON.stringify(partOf(parts, 'yard')?.look)}; ${three.size} colours in the picture; ${flat.length} fields`,
  );
  await ed.type('[id="f-scene-fade.color-hex"]', '#203040');
  const faded = await ed.savedUntil((p) => partOf(p, 'yard')?.fade !== undefined);
  report.check(
    A,
    'a colour for the fade is enough for a fade, which gets a length; the picture of the editor is not faded',
    JSON.stringify(partOf(faded, 'yard')?.fade) === '{"seconds":1,"color":"#203040"}' && coloursOf(await picture(ed)).size === 3,
    `stored: ${JSON.stringify(partOf(faded, 'yard')?.fade)}`,
  );
  await ed.page.select('#scene-look', '');
  await ed.page.select('#game-look', 'ps1');
  const game = await ed.savedUntil((p) => (p as Shown).settings.look?.preset === 'ps1' && partOf(p, 'yard')?.look === undefined);
  report.check(
    A,
    'the whole game has a look too, and a scene can go back to it',
    game !== undefined,
    `the game: ${JSON.stringify((game as Shown | undefined)?.settings.look)}`,
  );

  // -- the 3D room --------------------------------------------------------------------------------------------------------
  await ed.page.select('select[aria-label="Scene"]', 'room');
  await ed.press('.vp-dim button', '3D');
  await ed.wait('.vp-area[data-picture]');
  await threeLooks(ed, report, 'room', 'a 3D scene');
  await ed.page.select('#scene-look', 'modern');
  await ed.savedUntil((p) => partOf(p, 'room')?.look?.preset === 'modern');
  await ed.frames(6);
  const fine = await ed.page.$eval('.vp-area', (e) => (e as HTMLElement).dataset.picture);
  await ed.page.select('#scene-look', 'ps1');
  await ed.savedUntil((p) => partOf(p, 'room')?.look?.preset === 'ps1');
  await ed.frames(6);
  const coarse = await ed.page.$eval('.vp-area', (e) => (e as HTMLElement).dataset.picture);
  const [wide, narrow] = [fine, coarse].map((s) => Number((s ?? '0').split('x')[0])) as [number, number];
  report.check(A, 'the modern look is drawn as fine as the view is, the PS1 look in large pixels', wide >= narrow * 2 && narrow > 0, `${fine} and ${coarse}`);

  // -- lamps and particles ------------------------------------------------------------------------------------------------
  await ed.addThing('Lamp in 3D');
  const lit = await ed.savedUntil((p) => partOf(p, 'room')?.entities.some((e) => e.name === 'Lamp 2') === true);
  await ed.waitText('.comp-title', 'Light');
  const fields = await ed.page.$$eval('#c-Light-body label', (l) => l.map((e) => e.textContent ?? ''));
  await ed.page.screenshot({ path: shotPath('look-lamp.png') });
  report.check(
    A,
    'a lamp is added like anything else, and has the fields of a lamp and not those of a sun',
    lit !== undefined && fields.includes('Range') && fields.includes('Cone') && !fields.includes('Ambient'),
    fields.join(', '),
  );
  await ed.addThing('Snow in 3D');
  const snows = await ed.savedUntil((p) => partOf(p, 'room')?.entities.some((e) => 'ParticleEmitter' in e.components && e.name === 'Snow') === true);
  const snow = await ed.page.$$eval('#c-ParticleEmitter-body label', (l) => l.map((e) => e.textContent ?? ''));
  await ed.page.screenshot({ path: shotPath('look-snow.png') });
  report.check(A, 'and so are particles', snows !== undefined && snow.includes('How many a second'), snow.join(', '));
  report.check(A, 'nothing went wrong on the page, and the browser refused nothing', ed.problems.length === 0, clean(ed));
  await context.close();

  await onPhone(browser, base, report, clean, path);
}

async function onPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string, path: string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { viewport: PHONE });
  await ed.wait('.library');
  await chooseFile(ed, () => ed.press('button', 'Open a file'), path);
  await ed.wait('.editor .workspace');
  await ed.side();
  await ed.wait('#scene-look');
  await ed.page.select('#scene-look', 'game-boy');
  const saved = await ed.savedUntil((p) => partOf(p, 'yard')?.look?.preset === 'game-boy');
  await ed.press('#p-scene-body button.link', 'Every part of it');
  await ed.page.select('[id="f-scene-look.palette"]', 'own');
  await ed.wait('.swatches input');
  const small = await ed.page.$$eval('#p-scene-body select, #p-scene-body .link, .swatches input, .palette-input button', (l) =>
    l
      .map((e) => ({ name: e.id || e.textContent, r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.height < 44 || r.width < 44)
      .map(({ name, r }) => `${name} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  const over = await ed.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await ed.page.screenshot({ path: shotPath('look-phone.png') });
  report.check(
    A,
    'on a phone the look is chosen in the inspector, everything there can be pressed with a finger (44 x 44), and nothing sticks out',
    saved !== undefined && small.length === 0 && over <= 0,
    `too small: ${small.join(', ') || 'none'}; ${over} px too wide`,
  );
  report.check(A, 'nothing went wrong on the phone either', ed.problems.length === 0, clean(ed));
  await context.close();
}
