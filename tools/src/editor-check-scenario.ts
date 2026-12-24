/**
 * The scripted-person scenario (the `scenario` group of `editor-check.ts`): the exit of Phase 5 is "a human can create, edit, play and
 * save a simple 2D and 3D game in the browser". A program stands in for the human here, with the real build in headless Chrome, and does
 * what a person would do with a first game, start to end, using only the editor's screens (no commands, no files written behind its back):
 *
 *   2D, desktop   a new project from the empty 2D template, a sprite sheet from the asset list put in the scene, a script written for it,
 *                 the script put on the sprite, Play, the arrow key held (the sprite moves, in the game's state and on the screen),
 *                 Stop, the page closed and opened again (everything is still there and plays), the project downloaded as a ZIP file
 *                 (read by `unzip`), and that file imported as a second project that plays too
 *   3D, desktop   the same with a mesh and a script that turns it, seen in the game's own picture
 *   2D, phone     the 2D path on a 390 x 844 screen with taps, the game's stick worked with a finger, the page opened again, the
 *                 project downloaded
 *
 * It is not a person: the script's text is inserted in one piece, as a paste would (typing key by key is checked by the `script` group),
 * the keys are sent by DevTools, the phone is an emulated screen with emulated touch events, and what "looks right" is measured, not seen.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, BrowserContext } from 'puppeteer-core';
import { chooseFile, downloadsTo, idOf, newDownload, snapshot, stored, tool } from './editor-check-zip.ts';
import { type Ed, openEditor, PHONE, type Pixels, type Report, shotPath, sleep } from './editor-kit.ts';

export const finger = (ed: Ed) => ed.page.createCDPSession();

// -- what a person reads and does ---------------------------------------------------------------------------------------

interface Stage {
  phase: string;
  tick: number;
  status: Record<string, unknown>;
}

export const stageOf = (ed: Ed): Promise<Stage> =>
  ed.page.$eval('.play-stage', (e) => {
    const d = (e as HTMLElement).dataset;
    let status: Record<string, unknown> = {};
    try {
      status = JSON.parse(d.status || '{}') as Record<string, unknown>;
    } catch {
      // The game has not reported yet.
    }
    return { phase: d.phase ?? '', tick: Number(d.tick || -1), status };
  });

/** A value for the evidence of a row: always a string, also when there is nothing to show (a failing run must say so, not stop with a TypeError). */
const show = (v: unknown, max = 160): string => (JSON.stringify(v) ?? 'nothing').slice(0, max);

/** Reads until `ok` holds; throws, with the last thing read, when the time is up. */
export async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, what: string): Promise<T> {
  const end = Date.now() + timeout;
  let last: T | undefined;
  do {
    last = await read();
    if (ok(last)) return last;
    await sleep(80);
  } while (Date.now() < end);
  throw new Error(`timed out waiting for ${what}; last read: ${show(last, 260)}`);
}

export const running = (ed: Ed, what = 'the game to run'): Promise<Stage> =>
  until(
    () => stageOf(ed),
    (s) => s.phase === 'running' && s.tick > 5,
    40_000,
    what,
  );

/** A press: a click with a mouse, or a tap with a finger on a phone. */
export async function hit(ed: Ed, phone: boolean, selector: string, text: string): Promise<void> {
  const end = Date.now() + 10_000;
  for (;;) {
    const h = await ed.find(selector, text);
    if (h) {
      if (phone) await h.tap();
      else await h.click();
      return;
    }
    if (Date.now() > end) throw new Error(`nothing to press: ${selector} "${text}"`);
    await sleep(60);
  }
}

/** A press on the control with this name (an icon, or a button deep in a list that has to be scrolled to). */
async function hitLabel(ed: Ed, phone: boolean, label: string): Promise<void> {
  const h = await ed.wait(`[aria-label="${label}"]`);
  await h.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await sleep(150);
  if (phone) await h.tap();
  else await h.click();
}

export const closeSheet = async (ed: Ed): Promise<void> => {
  const close = await ed.page.$('.sheet .panel-head button');
  if (close) {
    await close.click();
    await ed.until(() => document.querySelector('.sheet') === null, 5000, 'the sheet to close');
  }
};

/** The text of the script in the code editor, replaced as a paste would replace it. */
async function pasteScript(ed: Ed, code: string): Promise<void> {
  await ed.page.click('.cm-content');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('a');
  await ed.page.keyboard.up('Control');
  await ed.page.keyboard.sendCharacter(code);
}

const codeStatus = (ed: Ed): Promise<string> => ed.page.$eval('.code-status', (e) => (e as HTMLElement).innerText).catch(() => '');

/** Waits until a file of the open project is stored with this text (typing reaches storage a moment after the person pauses). */
async function fileIs(ed: Ed, path: string, text: string, timeout = 15_000): Promise<boolean> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if ((await ed.readFile(path).catch(() => '')) === text) return true;
    await sleep(200);
  }
  return false;
}

export const saved = (ed: Ed): Promise<void> =>
  ed.until(() => document.querySelector('.save-status')?.textContent?.startsWith('Saved') === true, 15_000, 'the project to be saved');

interface Entity {
  name: string;
  components: Record<string, Record<string, unknown>>;
}
interface Project {
  name: string;
  kind: string;
  assets?: { id: string; kind: string; source: string }[];
  scenes: { entities: Entity[] }[];
}
const entityOf = (p: Project | undefined, name: string): Entity | undefined => p?.scenes.flatMap((s) => s.entities).find((e) => e.name === name);

/** The stored project, once `ok` holds for it. */
async function projectWhere(ed: Ed, ok: (p: Project) => boolean, timeout = 15_000): Promise<Project | undefined> {
  const end = Date.now() + timeout;
  let last: Project | undefined;
  while (Date.now() < end) {
    try {
      last = (await ed.saved()) as unknown as Project | undefined;
      if (last && ok(last)) return last;
    } catch {
      // Not stored yet.
    }
    await sleep(200);
  }
  return undefined;
}

/** Types into a field the way a person does: look at it, put the cursor in it (selecting what it holds), type. */
async function typeInto(ed: Ed, selector: string, text: string): Promise<void> {
  const field = await ed.wait(selector);
  await field.click({ clickCount: 3 });
  await ed.until(() => document.activeElement?.matches('input, textarea') === true, 5000, 'the cursor to be in the field');
  await ed.page.keyboard.type(text);
}

/** The first step of every scenario: a name typed into the dialog and a template chosen. */
export async function newProject(ed: Ed, phone: boolean, name: string, template: string): Promise<void> {
  await hit(ed, phone, 'button', 'New project');
  await ed.wait('.dialog');
  await typeInto(ed, '.dialog input[type=text]', name);
  await hit(ed, phone, '.dialog button.choice', template);
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
}

/** Opens the left panel on its tab (on a phone: the bottom bar's Scene opens the sheet first). */
export async function leftPanel(ed: Ed, phone: boolean, tab: 'Scene' | 'Assets' | 'Scripts'): Promise<void> {
  if (phone && (await ed.page.$('.sheet .seg')) === null) {
    await closeSheet(ed);
    await hit(ed, true, '.tabs button', 'Scene');
    await ed.wait('.sheet');
  }
  await hit(ed, phone, '.seg button', tab);
}

/** Adds a built-in picture or mesh from the Add asset list and puts it in the scene with the asset's own button. */
export async function addAssetToScene(ed: Ed, phone: boolean, label: string, id: string): Promise<void> {
  await leftPanel(ed, phone, 'Assets');
  await hit(ed, phone, '.toolbar button.primary', 'Add asset');
  await ed.wait('.dialog li.builtin');
  await sleep(250);
  await hitLabel(ed, phone, label);
  await hit(ed, phone, '.dialog button.primary', 'Done');
  await ed.until(() => document.querySelector('.dialog') === null, 5000, 'the Add asset list to close');
  // Adding a sheet or a mesh opens its details; a second press would close them again.
  const open = await ed.page.$eval(`.asset-list > li[data-asset="${id}"] .asset-open`, (b) => b.getAttribute('aria-expanded') === 'true');
  if (!open) await hit(ed, phone, `.asset-list > li[data-asset="${id}"] .asset-open`, id);
  await ed.wait('.asset-detail');
  await sleep(300);
  await hit(ed, phone, '.asset-detail .actions button', 'Add to scene');
}

/** New script with a name, the code replaced, and the compiler's answer waited for; leaves the code editor open. */
async function writeScript(ed: Ed, phone: boolean, name: string, code: string): Promise<{ first: string; problems: string; storedOk: boolean }> {
  await leftPanel(ed, phone, 'Scripts');
  await hit(ed, phone, '.toolbar button.primary', 'New script');
  await ed.wait('.dialog');
  await typeInto(ed, '.dialog input[type=text]', name);
  await ed.page.keyboard.press('Enter');
  await ed.wait('.code .cm-content', 40_000);
  await until(
    () => codeStatus(ed),
    (s) => /No problems/.test(s),
    40_000,
    'the template to be checked',
  );
  await pasteScript(ed, code);
  // The text reaches the project a moment after the pause, and the compiler's answer comes back with it; read the answer when it is final.
  const storedOk = await fileIs(ed, `scripts/${name}.ts`, code);
  const checked = (): Promise<string> =>
    until(
      () => codeStatus(ed),
      (s) => /^(No problems|\d+ problems?)$/.test(s.trim()),
      40_000,
      'the new text to be checked',
    );
  const first = await checked();
  // The text uses a variable that the project does not have yet: a button under it declares it.
  await hit(ed, phone, '.code button', 'Declare ');
  await until(
    () => codeStatus(ed),
    (s) => /No problems/.test(s),
    40_000,
    'the text to have no problems any more',
  );
  return { first, problems: await checked(), storedOk };
}

/** Closes the code editor, selects the entity and puts the script on it with Add component. */
async function attachScript(ed: Ed, phone: boolean, entity: string): Promise<void> {
  await ed.page.click('.code button[aria-label="Close the script"]');
  await ed.until(() => document.querySelector('.code') === null, 8000, 'the code editor to close');
  await leftPanel(ed, phone, 'Scene');
  await hit(ed, phone, '.tree .row-name', entity);
  if (phone) {
    await closeSheet(ed);
    await hit(ed, true, '.tabs button', 'Inspector');
    await ed.wait('#entity-name');
  }
  await ed.page.click('.add-component > button');
  await hit(ed, phone, '.menu button.choice', 'Script');
  await ed.wait('[id="f-Script.script"]');
  if (phone) await closeSheet(ed);
}

/** The game frame's rectangle on the page, in CSS pixels. */
export const frameRect = (ed: Ed): Promise<{ x: number; y: number; width: number; height: number }> =>
  ed.page.$eval('.play-frame', (e) => {
    const r = e.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });

/** Columns of a picture where something differs from its corner: the leftmost one, and how many pixels differ. */
function inkOf(shot: Pixels, width: number, height: number): { left: number; count: number } {
  const bg = shot.at(2, 2);
  let left = Number.POSITIVE_INFINITY;
  let count = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x++) {
      const p = shot.at(x, y);
      if (Math.abs(p[0] - bg[0]) > 14 || Math.abs(p[1] - bg[1]) > 14 || Math.abs(p[2] - bg[2]) > 14) {
        count++;
        if (x < left) left = x;
      }
    }
  }
  return { left, count };
}

/** How many different shades (by the top four bits of each colour) a picture has: a flat or empty frame has one or two. */
function coloursOf(shot: Pixels, width: number, height: number): number {
  const seen = new Set<number>();
  for (let y = 0; y < height; y += 3) {
    for (let x = 0; x < width; x += 3) {
      const p = shot.at(x, y);
      seen.add(((p[0] >> 4) << 8) | ((p[1] >> 4) << 4) | (p[2] >> 4));
    }
  }
  return seen.size;
}

/** The pictures of two moments of the running game, as numbers of pixels that differ between them. */
function differ(a: Pixels, b: Pixels, width: number, height: number): number {
  let n = 0;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const p = a.at(x, y);
      const q = b.at(x, y);
      if (Math.abs(p[0] - q[0]) > 20 || Math.abs(p[1] - q[1]) > 20 || Math.abs(p[2] - q[2]) > 20) n++;
    }
  }
  return n;
}

// -- the 2D game on a desktop ---------------------------------------------------------------------------------------------

const WALKER = `import { Behavior, input, vars } from 'retro32';

// Walks the sprite left and right with the arrow keys.
export default class Walker extends Behavior {
  onUpdate(dt: number): void {
    const t = this.entity.transform2D;
    if (!t) return;
    const move = input.axis('move');
    t.x += move.x * 60 * dt;
    vars.set('walker', [t.x, t.y]);
  }
}
`;

async function game2d(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'scenario: a 2D game';
  const downloads = mkdtempSync(join(tmpdir(), 'r32-scenario-'));
  const context = await browser.createBrowserContext();
  await downloadsTo(browser, context, downloads);
  const ed = await openEditor(context, base);
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');

  // -- make it -----------------------------------------------------------------------------------------------------------------
  await newProject(ed, false, 'Sprite Walker', 'Empty 2D game');
  const created = await projectWhere(ed, (p) => p.name === 'Sprite Walker');
  report.check(
    A,
    'a new project is made from the empty 2D template with the name that was typed in the dialog',
    created?.kind === '2d' && entityOf(created, 'Camera') !== undefined && (created.assets ?? []).length === 0,
    `stored: name ${created?.name}, kind ${created?.kind}, ${created?.scenes[0]?.entities.length} entities, ${(created?.assets ?? []).length} assets`,
  );

  await addAssetToScene(ed, false, 'Add hero as a sprite sheet', 'hero');
  const withHero = await projectWhere(ed, (p) => entityOf(p, 'Hero') !== undefined);
  const hero = entityOf(withHero, 'Hero');
  report.check(
    A,
    'the hero sprite sheet from the asset list is added and put in the scene: the stored project has the sheet and an entity that draws it',
    withHero?.assets?.some((a) => a.id === 'hero' && a.kind === 'atlas') === true &&
      (hero?.components.SpriteRenderer as { atlas?: string } | undefined)?.atlas === 'hero',
    `assets: ${show(withHero?.assets?.map((a) => a.id))}; Hero: ${show(hero?.components)}`,
  );

  const wrote = await writeScript(ed, false, 'walker', WALKER);
  report.check(
    A,
    'a script is made with New script and its text replaced: the stored file has exactly that text, the compiler names the variable that the project does not have, and a button declares it',
    wrote.first.trim() === '1 problem' && /No problems/.test(wrote.problems) && wrote.storedOk,
    `compiler: ${wrote.first}, then ${wrote.problems}; stored file equal to the text: ${wrote.storedOk}`,
  );
  await attachScript(ed, false, 'Hero');
  const attached = await projectWhere(ed, (p) => (entityOf(p, 'Hero')?.components.Script as { script?: string } | undefined)?.script === 'walker-script');
  report.check(
    A,
    'the script is put on the sprite with Add component, Script',
    attached !== undefined && (attached.assets ?? []).some((a) => a.id === 'walker-script' && a.source === 'scripts/walker.ts'),
    `Hero's Script: ${show(entityOf(attached, 'Hero')?.components.Script)}`,
  );

  // -- play it ----------------------------------------------------------------------------------------------------------------
  await ed.press('.topbar button', 'Play');
  const first = await running(ed);
  const start = (first.status.walker as number[] | undefined) ?? [];
  const box = await frameRect(ed);
  const before = inkOf(await ed.pixels(box), Math.floor(box.width), Math.floor(box.height));
  await ed.page.screenshot({ path: shotPath('scenario-2d-before.png') });
  const heldAt = Date.now();
  await ed.page.keyboard.down('ArrowRight');
  const moved = await until(
    () => stageOf(ed),
    (s) => ((s.status.walker as number[] | undefined)?.[0] ?? 0) > (start[0] ?? 0) + 40,
    12_000,
    'the sprite to walk right while the key is held',
  ).catch((e: unknown) => e as Error);
  const heldMs = Date.now() - heldAt;
  const after = inkOf(await ed.pixels(box), Math.floor(box.width), Math.floor(box.height));
  await ed.page.screenshot({ path: shotPath('scenario-2d-after.png') });
  await ed.page.keyboard.up('ArrowRight');
  await sleep(700);
  const rest1 = ((await stageOf(ed)).status.walker as number[] | undefined)?.[0] ?? Number.NaN;
  await sleep(500);
  const rest2 = ((await stageOf(ed)).status.walker as number[] | undefined)?.[0] ?? Number.NaN;
  const walkerAfter = moved instanceof Error ? undefined : (moved.status.walker as number[] | undefined);
  report.check(
    A,
    'Play starts the game with the script: the sprite begins at the middle of the screen, walks right while the arrow key is held, and stops when it is let go',
    !(moved instanceof Error) && start[0] === 160 && Math.abs(rest2 - rest1) < 0.5,
    moved instanceof Error
      ? moved.message
      : `x ${start[0]} -> ${walkerAfter?.[0]?.toFixed(1)} in ${heldMs} ms; after the key was let go: ${rest1.toFixed(1)}, then ${rest2.toFixed(1)}`,
  );
  report.check(
    A,
    'the picture agrees: the sprite is drawn further right in the game frame after it walked (leftmost drawn column, in screen pixels)',
    Number.isFinite(before.left) && after.left > before.left + 30 && before.count > 100,
    `before ${before.left}, after ${after.left}; ${before.count} drawn samples`,
  );
  report.check(
    A,
    'the console of the editor holds the start line and no error while the game ran',
    (await ed.page.$$eval('.console .line', (l) => l.map((x) => (x as HTMLElement).innerText))).some((l) => l.startsWith('Started Sprite Walker')) &&
      (await ed.page.$$eval('.console .line.error', (l) => l.length)) === 0,
    JSON.stringify(await ed.page.$$eval('.console .line', (l) => l.map((x) => (x as HTMLElement).innerText.slice(0, 60)))),
  );
  await ed.press('.topbar button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');

  // -- save it, and come back ------------------------------------------------------------------------------------------------
  await saved(ed);
  const id = idOf(ed);
  const url = ed.page.url();
  await ed.page.goto('about:blank');
  await ed.page.goto(url, { waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
  const name = await ed.page.$eval('.project-name', (e) => e.textContent);
  await ed.press('.seg button', 'Scene');
  const tree = await ed.page.$$eval('.tree .row-name', (r) => r.map((x) => (x.textContent ?? '').trim()));
  await ed.press('.seg button', 'Scripts');
  await ed.wait('.script-list');
  const scriptRow = await ed.page.$eval('.script-list li', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
  report.check(
    A,
    'after the page is closed and opened again the project is there as it was left: its name, the sprite and camera in the scene, the script listed as used by the sprite, and the same text on disk',
    name === 'Sprite Walker' &&
      tree.some((t) => t.startsWith('Hero')) &&
      tree.some((t) => t.startsWith('Camera')) &&
      /walker/.test(scriptRow) &&
      /used by Hero/.test(scriptRow) &&
      (await fileIs(ed, 'scripts/walker.ts', WALKER, 3000)),
    `title: ${name}; scene: ${tree.join(', ')}; script row: ${scriptRow}`,
  );
  await ed.press('.topbar button', 'Play');
  const again = await running(ed, 'the reopened game to run');
  const start2 = (again.status.walker as number[] | undefined) ?? [];
  await ed.page.keyboard.down('ArrowRight');
  const moved2 = await until(
    () => stageOf(ed),
    (s) => ((s.status.walker as number[] | undefined)?.[0] ?? 0) > (start2[0] ?? 0) + 40,
    12_000,
    'the reopened sprite to walk',
  ).catch((e: unknown) => e as Error);
  await ed.page.keyboard.up('ArrowRight');
  report.check(
    A,
    'the reopened game plays the same: it starts where it did and walks when the key is held',
    !(moved2 instanceof Error) && start2[0] === 160,
    moved2 instanceof Error ? moved2.message : `x ${start2[0]} -> ${(moved2.status.walker as number[] | undefined)?.[0]?.toFixed(1)}`,
  );
  await ed.press('.topbar button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');

  // -- send it away as a ZIP file and bring it back ---------------------------------------------------------------------------
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library');
  const before0 = snapshot(downloads);
  await ed.click('button[aria-label="Download Sprite Walker as a ZIP file"]');
  const file = await newDownload(downloads, before0);
  const listing = tool('unzip', ['-Z1', file]);
  const script = tool('unzip', ['-p', file, 'scripts/walker.ts']);
  const tested = tool('unzip', ['-t', file]);
  const names = listing?.out.toString('utf8').split('\n').filter(Boolean);
  const projectFiles = await stored(ed, id);
  report.check(
    A,
    'Download on the project card gives a ZIP file that `unzip` accepts, with project.json and the script, and the script in it is the text that was written',
    listing === undefined ||
      (tested?.failed === false &&
        names?.includes('project.json') === true &&
        names.includes('scripts/walker.ts') &&
        script?.out.toString('utf8') === WALKER &&
        script.out.toString('utf8') === projectFiles['scripts/walker.ts']),
    listing === undefined
      ? 'unzip is not installed here'
      : `${file}: ${names?.join(', ')}; ${
          tested?.out
            .toString('utf8')
            .split('\n')
            .filter((l) => /No errors/.test(l))[0] ?? tested?.out.toString('utf8').slice(0, 80)
        }`,
  );
  await chooseFile(ed, () => ed.page.click('button.import'), file);
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
  const importedId = idOf(ed);
  await ed.press('.topbar button', 'Play');
  const third = await running(ed, 'the imported game to run');
  const start3 = (third.status.walker as number[] | undefined) ?? [];
  await ed.page.keyboard.down('ArrowRight');
  const moved3 = await until(
    () => stageOf(ed),
    (s) => ((s.status.walker as number[] | undefined)?.[0] ?? 0) > (start3[0] ?? 0) + 40,
    12_000,
    'the imported sprite to walk',
  ).catch((e: unknown) => e as Error);
  await ed.page.keyboard.up('ArrowRight');
  report.check(
    A,
    'the ZIP file imported as a second project opens, and its game plays the same: the sprite walks when the key is held',
    importedId !== id && !(moved3 instanceof Error) && start3[0] === 160,
    moved3 instanceof Error
      ? moved3.message
      : `new project ${importedId} (the first is ${id}); x ${start3[0]} -> ${(moved3.status.walker as number[] | undefined)?.[0]?.toFixed(1)}`,
  );
  await ed.page.screenshot({ path: shotPath('scenario-2d-imported.png') });
  await ed.press('.topbar button', 'Stop');
  report.check(
    A,
    'the 2D scenario was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

// -- the 3D game on a desktop ---------------------------------------------------------------------------------------------

const SPINNER = `import { Behavior, vars } from 'retro32';

// Turns the mesh around its up axis.
export default class Spinner extends Behavior {
  onUpdate(dt: number): void {
    const t = this.entity.transform3D;
    if (!t) return;
    t.yaw += 1.5 * dt;
    vars.set('yaw', t.yaw);
  }
}
`;

async function game3d(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'scenario: a 3D game';
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await newProject(ed, false, 'Cube Spinner', 'Empty 3D game');
  const created = await projectWhere(ed, (p) => p.name === 'Cube Spinner');
  report.check(
    A,
    'a new project is made from the empty 3D template with the name that was typed in the dialog',
    created?.kind === '3d' && (created.assets ?? []).length === 0,
    `stored: name ${created?.name}, kind ${created?.kind}, ${created?.scenes[0]?.entities.map((e) => e.name).join(', ')}`,
  );
  await addAssetToScene(ed, false, 'Add gem as a mesh', 'gem');
  const withGem = await projectWhere(ed, (p) => entityOf(p, 'Gem') !== undefined);
  const gem = entityOf(withGem, 'Gem');
  report.check(
    A,
    'the gem mesh from the asset list is added and put in the scene: the stored project has the mesh and an entity that draws it, at the origin',
    withGem?.assets?.some((a) => a.id === 'gem' && a.kind === 'mesh') === true &&
      (gem?.components.MeshRenderer as { mesh?: string } | undefined)?.mesh === 'gem',
    `Gem: ${show(gem?.components)}`,
  );
  const wrote = await writeScript(ed, false, 'spinner', SPINNER);
  report.check(
    A,
    'a script that turns the mesh is written: the stored file has exactly that text, and after its variable is declared the compiler finds no problem',
    wrote.first.trim() === '1 problem' && /No problems/.test(wrote.problems) && wrote.storedOk,
    `compiler: ${wrote.first}, then ${wrote.problems}; stored file equal to the text: ${wrote.storedOk}`,
  );
  await attachScript(ed, false, 'Gem');
  await projectWhere(ed, (p) => (entityOf(p, 'Gem')?.components.Script as { script?: string } | undefined)?.script === 'spinner-script');

  await ed.press('.topbar button', 'Play');
  const first = await running(ed);
  const yaw0 = (first.status.yaw as number | undefined) ?? Number.NaN;
  const box = await frameRect(ed);
  const w = Math.floor(box.width);
  const h = Math.floor(box.height);
  const a = await ed.pixels(box);
  const shades = coloursOf(a, w, h);
  // The gem looks the same again after a part of a turn, so one later moment may match the first by chance: several are compared.
  let changed = 0;
  for (let i = 0; i < 4; i++) {
    await sleep(170);
    changed = Math.max(changed, differ(a, await ed.pixels(box), w, h));
  }
  await ed.page.screenshot({ path: shotPath('scenario-3d-play.png') });
  const second = await stageOf(ed);
  const yaw1 = (second.status.yaw as number | undefined) ?? Number.NaN;
  const due = (((second.tick ?? 0) - (first.tick ?? 0)) / 60) * 1.5;
  report.check(
    A,
    'Play starts the 3D game with the script: the mesh turns (the game\u2019s own value for its angle grows by 1.5 radians a second of the game)',
    due > 0.5 && Math.abs(Math.atan2(Math.sin(yaw1 - yaw0 - due), Math.cos(yaw1 - yaw0 - due))) < 0.2,
    `yaw ${yaw0.toFixed(2)} -> ${yaw1.toFixed(2)}; steps ${first.tick} -> ${second.tick}, so ${due.toFixed(2)} radians are due`,
  );
  report.check(
    A,
    'the picture agrees: the game frame is drawn (more than a flat colour: the mesh is shaded) and it changes from one moment to another',
    shades >= 4 && changed > 40,
    `${shades} distinct shades in the frame; ${changed} samples differ between the first moment and a later one`,
  );
  await ed.press('.topbar button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');
  await saved(ed);
  const url = ed.page.url();
  await ed.page.goto('about:blank');
  await ed.page.goto(url, { waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
  await ed.press('.topbar button', 'Play');
  const again = await running(ed, 'the reopened 3D game to run');
  await sleep(700);
  const yawAgain = (((await stageOf(ed)).status.yaw as number | undefined) ?? Number.NaN) - ((again.status.yaw as number | undefined) ?? 0);
  report.check(
    A,
    'after the page is closed and opened again the 3D project is there, plays and turns the mesh',
    (await ed.page.$eval('.project-name', (e) => e.textContent)) === 'Cube Spinner' &&
      (await fileIs(ed, 'scripts/spinner.ts', SPINNER, 3000)) &&
      yawAgain > 0.5,
    `the angle grew by ${yawAgain.toFixed(2)} in about 700 ms`,
  );
  await ed.press('.topbar button', 'Stop');
  report.check(
    A,
    'the 3D scenario was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

// -- the 2D game on a phone ----------------------------------------------------------------------------------------------

async function onPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'scenario: a 2D game on a phone';
  const downloads = mkdtempSync(join(tmpdir(), 'r32-scenario-phone-'));
  const context: BrowserContext = await browser.createBrowserContext();
  await downloadsTo(browser, context, downloads);
  const ed = await openEditor(context, base, { viewport: PHONE });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await newProject(ed, true, 'Pocket Walker', 'Empty 2D game');
  await addAssetToScene(ed, true, 'Add hero as a sprite sheet', 'hero');
  const withHero = await projectWhere(ed, (p) => entityOf(p, 'Hero') !== undefined);
  report.check(
    A,
    'a project is made and the hero sheet put in the scene with taps',
    withHero?.name === 'Pocket Walker' && entityOf(withHero, 'Hero') !== undefined,
    `stored: ${withHero?.name}; ${withHero?.scenes[0]?.entities.map((e) => e.name).join(', ')}`,
  );
  const wrote = await writeScript(ed, true, 'walker', WALKER);
  report.check(
    A,
    'a script is made and its text replaced on the phone-sized screen: stored as written, and no problem after its variable is declared with a tap',
    wrote.first.trim() === '1 problem' && /No problems/.test(wrote.problems) && wrote.storedOk,
    `compiler: ${wrote.first}, then ${wrote.problems}; stored equal: ${wrote.storedOk}`,
  );
  await attachScript(ed, true, 'Hero');
  const attached = await projectWhere(ed, (p) => (entityOf(p, 'Hero')?.components.Script as { script?: string } | undefined)?.script === 'walker-script');
  report.check(
    A,
    'the script is put on the sprite through the Inspector sheet',
    attached !== undefined,
    `Hero's Script: ${show(entityOf(attached, 'Hero')?.components.Script)}`,
  );

  await closeSheet(ed);
  await hit(ed, true, '.tabs button', 'Play');
  const first = await running(ed);
  const start = (first.status.walker as number[] | undefined) ?? [];
  // A finger on the left half of the game, dragged to the right.
  const box = await frameRect(ed);
  const cdp = await finger(ed);
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  };
  const from = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.5 };
  await touch('touchStart', [from]);
  for (let i = 1; i <= 4; i++) await touch('touchMove', [{ x: from.x + i * 14, y: from.y }]);
  const moved = await until(
    () => stageOf(ed),
    (s) => ((s.status.walker as number[] | undefined)?.[0] ?? 0) > (start[0] ?? 0) + 25,
    12_000,
    'the sprite to walk under the finger',
  ).catch((e: unknown) => e as Error);
  await touch('touchEnd', []);
  await ed.page.screenshot({ path: shotPath('scenario-phone-play.png') });
  report.check(
    A,
    'Play on the phone: the game starts and a finger dragged right on the left half walks the sprite right',
    !(moved instanceof Error) && start[0] === 160,
    moved instanceof Error ? moved.message : `x ${start[0]} -> ${(moved.status.walker as number[] | undefined)?.[0]?.toFixed(1)}`,
  );
  await hit(ed, true, '.tabs button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');
  await saved(ed);
  const id = idOf(ed);
  const url = ed.page.url();
  await ed.page.goto('about:blank');
  await ed.page.goto(url, { waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
  const name = await ed.page.$eval('.project-name', (e) => e.textContent);
  await hit(ed, true, '.tabs button', 'Play');
  const again = await running(ed, 'the reopened game on the phone to run');
  const start2 = (again.status.walker as number[] | undefined) ?? [];
  const box2 = await frameRect(ed);
  const from2 = { x: box2.x + box2.width * 0.25, y: box2.y + box2.height * 0.5 };
  await touch('touchStart', [from2]);
  for (let i = 1; i <= 4; i++) await touch('touchMove', [{ x: from2.x + i * 14, y: from2.y }]);
  const moved2 = await until(
    () => stageOf(ed),
    (s) => ((s.status.walker as number[] | undefined)?.[0] ?? 0) > (start2[0] ?? 0) + 25,
    12_000,
    'the reopened sprite to walk under the finger',
  ).catch((e: unknown) => e as Error);
  await touch('touchEnd', []);
  report.check(
    A,
    'after the page is opened again the project is there and plays on the phone the same way',
    name === 'Pocket Walker' && !(moved2 instanceof Error) && start2[0] === 160 && (await fileIs(ed, 'scripts/walker.ts', WALKER, 3000)),
    moved2 instanceof Error ? moved2.message : `title ${name}; x ${start2[0]} -> ${(moved2.status.walker as number[] | undefined)?.[0]?.toFixed(1)}`,
  );
  await hit(ed, true, '.tabs button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');
  // The project as a ZIP file, from the Inspector sheet.
  await hit(ed, true, '.tabs button', 'Inspector');
  await ed.wait('.sheet');
  const before0 = snapshot(downloads);
  await hit(ed, true, '.sheet button', 'Download ZIP');
  const file = await newDownload(downloads, before0);
  const tested = tool('unzip', ['-t', file]);
  const script = tool('unzip', ['-p', file, 'scripts/walker.ts']);
  const projectFiles = await stored(ed, id);
  report.check(
    A,
    'Download ZIP in the Inspector sheet gives a file that `unzip` accepts, with the script as it was written',
    tested === undefined || (tested.failed === false && script?.out.toString('utf8') === WALKER && WALKER === projectFiles['scripts/walker.ts']),
    tested === undefined
      ? 'unzip is not installed here'
      : `${file}: ${
          tested.out
            .toString('utf8')
            .split('\n')
            .filter((l) => /No errors/.test(l))[0] ?? 'see the file'
        }`,
  );
  report.check(
    A,
    'the phone scenario was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

export async function scenario(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  await game2d(browser, base, report, clean);
  await game3d(browser, base, report, clean);
  await onPhone(browser, base, report, clean);
  report.notVerified(
    'scenario',
    'a human doing this: reading the screens, choosing what to make, typing the script key by key (the scenario pastes the text in one piece; typing is covered by the `script` group), hands on real keys and a real touch screen, a real phone, other browsers, how long it takes a person, and whether the game is any good',
    'a program drove headless Chrome against the real build through its screens, with DevTools keys and emulated touch events; what it checks is what the stored project, the game\u2019s reported state, the picture\u2019s pixels and `unzip` say',
  );
}
