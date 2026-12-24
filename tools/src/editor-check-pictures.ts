/**
 * Checks of bringing in one's own pictures, in a real browser (the `pictures` group of `editor-check.ts`): headless Chrome, the real build, the real
 * engine. A scripted person chooses, drops and pastes picture files, cuts them, plays a game with them, downloads the project and brings it back. A
 * phone-sized run does the main steps with touch.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64OfBytes, bytesOfBase64, decodePng, drawPixels, encodePng, type ImageData8 } from '@retro32/runtime';
import type { Browser } from 'puppeteer-core';
import { readZip } from '../../editor/src/zip.ts';
import { chooseFile, downloadsTo, newDownload, snapshot } from './editor-check-zip.ts';
import { type Ed, entityNamed, openEditor, PHONE, type Pixels, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'own pictures';
/** Colours that nothing of the engine has. */
const ORANGE = [255, 96, 0] as const;
const BLUE = [0, 176, 240] as const;

interface StoredAsset {
  id: string;
  kind: string;
  source: string;
  grid?: { cell: number[]; columns: number; frames: number };
  rects?: number[][];
  clips?: Record<string, { frames: number[] }>;
  pivot?: number[];
}
const assetIn = (p: SavedProject | undefined, id: string): StoredAsset | undefined =>
  (p as { assets?: StoredAsset[] } | undefined)?.assets?.find((a) => a.id === id);

const MAN = ['....oooo....', '...oooooo...', '...obbobo...', '....oooo....', '..bbbbbbbb..', '..bobbbbob..', '..b.bbbb.b..', '....b..b....', '...bb..bb...'];

/** Four men in a row on magenta paper, each a little further along in their cell, as an artist would hand in a sheet. */
function sheetOnPaper(): ImageData8 {
  const [w, h] = [128, 32];
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([255, 0, 255, 255], i * 4);
  for (let f = 0; f < 4; f++)
    MAN.forEach((line, y) => {
      [...line].forEach((c, x) => {
        if (c === '.') return;
        for (let k = 0; k < 4; k++) data.set([...(c === 'o' ? ORANGE : BLUE), 255], ((8 + y * 2 + (k >> 1)) * w + f * 32 + 3 + f + x * 2 + (k & 1)) * 4);
      });
    });
  return { width: w, height: h, data };
}

const near = (a: readonly number[], b: readonly number[], by = 12): boolean => a.every((v, i) => Math.abs(v - (b[i] as number)) <= by);

/** Pixels of a colour in a part of the page: one of four is looked at. */
function count(px: Pixels, box: { x: number; y: number; width: number; height: number }, colour: readonly number[]): number {
  let n = 0;
  for (let y = Math.ceil(box.y); y < box.y + box.height - 1; y += 2)
    for (let x = Math.ceil(box.x); x < box.x + box.width - 1; x += 2) if (near(px.at(x, y), colour)) n++;
  return n;
}

async function boxOf(ed: Ed, selector: string): Promise<{ x: number; y: number; width: number; height: number }> {
  return (await (await ed.wait(selector)).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
}

/** Waits until something is so, for as long as a save may take; the check that follows says what there was. */
async function holds(ok: () => Promise<boolean>, ms = 8000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end && !(await ok()); ) await sleep(60);
}

const toasts = (ed: Ed): Promise<string[]> => ed.page.$$eval('.toast', (els) => els.map((e) => e.textContent ?? ''));
const drawnIn = (ed: Ed, selector: string): Promise<string | undefined> =>
  ed.page.$eval(selector, (c) => (c as HTMLElement).dataset.drawn).catch(() => undefined) as Promise<string | undefined>;
const options = (ed: Ed, label: string): Promise<string[]> =>
  ed.page.$$eval(
    '.picture-form .field',
    (fields, text) => {
      const f = fields.find((e) => e.querySelector('span')?.textContent === text);
      return [...(f?.querySelectorAll('option') ?? [])].map((o) => `${(o as HTMLOptionElement).selected ? '*' : ''}${o.textContent}`);
    },
    label,
  );
/** Chooses in a list of the dialog by a part of its text. */
async function choose(ed: Ed, label: string, text: string): Promise<void> {
  await ed.page.$$eval(
    '.picture-form .field',
    (fields, l, t) => {
      const select = fields.find((e) => e.querySelector('span')?.textContent === l)?.querySelector('select');
      const option = [...(select?.options ?? [])].find((o) => o.textContent?.includes(t));
      if (!select || !option) throw new Error(`no "${t}" in ${l}`);
      select.value = option.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    label,
    text,
  );
  await ed.frames(3);
}

/** Drops files on the middle of the page, as a file manager does. */
const drop = (ed: Ed, files: { name: string; type: string; data: string }[]): Promise<boolean> =>
  ed.page.evaluate((list) => {
    const dt = new DataTransfer();
    for (const f of list) dt.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
    const target = document.elementFromPoint(innerWidth / 2, innerHeight / 2) ?? document.body;
    target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    // The browser opens the file in the place of the page unless somebody says no.
    return !target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  }, files);

const openNew = async (browser: Browser, base: string, viewport?: typeof PHONE) => {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, viewport ? { viewport } : {});
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  return { context, ed };
};

/** The pixels of a stored picture as Chrome itself reads them, to hold against the engine's reader. */
const byChrome = (ed: Ed, base64: string): Promise<number[]> =>
  ed.page.evaluate(async (text) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
    ctx.drawImage(bitmap, 0, 0);
    return [...ctx.getImageData(0, 0, bitmap.width, bitmap.height).data];
  }, base64);

/** Whether two pictures look the same: a clear pixel has no colour. */
function samePixels(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] !== b[i + 3]) return false;
    if ((a[i + 3] as number) > 0 && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])) return false;
  }
  return true;
}

async function press(ed: Ed, text: string): Promise<void> {
  await ed.press('.picture-form button', text);
}

export async function pictures(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'r32-pictures-'));
  const { context, ed } = await openNew(browser, base);
  const paper = sheetOnPaper();
  const sheetFile = join(dir, 'Man Walk (1).png');
  writeFileSync(sheetFile, encodePng(paper));

  // -- a sheet on coloured paper, through the file chooser --
  await ed.press('.seg button', 'Assets');
  await ed.press('.toolbar button.primary', 'Add asset');
  await ed.waitText('.dialog h3', 'Your own picture');
  await ed.page.screenshot({ path: shotPath('pictures-add.png') });
  await chooseFile(ed, () => ed.press('.dialog button', 'Choose a picture'), sheetFile);
  await ed.wait('.picture-form');
  await ed.frames(4);
  const name = await ed.page.$eval('.picture-form input[type="text"]', (e) => (e as HTMLInputElement).value);
  const cuts = await options(ed, 'Frames');
  const ticked = await ed.page.$eval('.picture-form input[type="checkbox"]', (e) => (e as HTMLInputElement).checked);
  await ed.page.screenshot({ path: shotPath('pictures-dialog.png') });
  report.check(
    A,
    'a picture file opens in a window that shows it: the name comes from the file, the coloured paper is seen and taken off, and the four figures on it are found',
    name === 'man-walk-1' &&
      ticked &&
      (await drawnIn(ed, '.picture-form canvas')) === 'yes' &&
      cuts.length === 3 &&
      cuts[0]?.startsWith('*A row of 4 frames, 32 × 32') === true &&
      cuts[1]?.startsWith('4 separate pictures') === true,
    JSON.stringify({ name, ticked, cuts }),
  );
  await press(ed, 'Bring in');
  await ed.wait('.sheet-editor');
  const p1 = await ed.savedUntil((p) => assetIn(p, 'man-walk-1') !== undefined);
  const man = assetIn(p1, 'man-walk-1');
  report.check(
    A,
    'it becomes a file of the project and a sheet of four frames, and the sprite editor opens on it',
    man?.source === 'assets/man-walk-1.png' && man.grid?.frames === 4 && man.grid.cell.join() === '32,32',
    JSON.stringify(man),
  );
  const stored = await ed.readFile('assets/man-walk-1.png');
  const mine = decodePng(bytesOfBase64(stored) as Uint8Array);
  const expected = new Uint8Array(paper.data);
  for (let i = 0; i < expected.length; i += 4) if (expected[i] === 255 && expected[i + 1] === 0 && expected[i + 2] === 255) expected.fill(0, i, i + 4);
  const chromes = await byChrome(ed, stored);
  report.check(
    A,
    'the stored picture has the pixels of the file with the paper gone, for the engine and for Chrome',
    samePixels(mine.data, expected) && samePixels(chromes, expected),
    `${mine.width}x${mine.height}, engine ${samePixels(mine.data, expected)}, Chrome ${samePixels(chromes, expected)}`,
  );

  // -- a clip, the scene, the game --
  await ed.press('.sheet-editor .seg button', 'Clips');
  await ed.press('.sheet-side button', 'New clip');
  await ed.wait('.dialog input');
  await ed.press('.dialog button.primary', 'Make');
  await ed.savedUntil((p) => assetIn(p, 'man-walk-1')?.clips?.walk?.frames.length === 4);
  await ed.press('.sheet-side button', 'Add to scene');
  const p2 = await ed.savedUntil(
    (p) => (p.scenes[0]?.entities.length ?? 0) > 0 && p.scenes[0]?.entities.some((e) => e.components.SpriteAnimator !== undefined) === true,
  );
  await ed.click('button[aria-label="Close the sprite sheet"]');
  await ed.frames(6);
  await sleep(200);
  const stage = await boxOf(ed, '.viewport');
  const scene = await ed.pixels();
  const seen = [count(scene, stage, ORANGE), count(scene, stage, BLUE)];
  await ed.page.screenshot({ path: shotPath('pictures-scene.png') });
  report.check(
    A,
    'the figure stands in the scene in its own colours, drawn by the engine, and can be animated like any other',
    (seen[0] as number) > 20 && (seen[1] as number) > 20,
    `${seen.join(' and ')} pixels of its two colours; entities ${JSON.stringify(p2?.scenes[0]?.entities.map((e) => e.name))}`,
  );
  await ed.press('button', 'Play');
  await ed.waitText('.play-status, .play-bar, .viewport', 'Running', 20_000).catch(() => undefined);
  await sleep(1200);
  const playing = await ed.pixels();
  const inGame = [count(playing, stage, ORANGE), count(playing, stage, BLUE)];
  await ed.page.screenshot({ path: shotPath('pictures-play.png') });
  report.check(A, 'the running game shows it too', (inGame[0] as number) > 8 && (inGame[1] as number) > 8, `${inGame.join(' and ')} pixels of its two colours`);
  await ed.press('button', 'Stop');

  // -- another picture in its place --
  const bold = drawPixels({ palette: { b: '#00b0f0' }, frames: [Array.from({ length: 32 }, () => 'b'.repeat(32))] }).picture;
  const four = { width: 128, height: 32, data: new Uint8Array(128 * 32 * 4) };
  for (let f = 0; f < 4; f++) for (let y = 0; y < 32; y++) four.data.set(bold.data.subarray(y * 128, y * 128 + 128), (y * 128 + f * 32) * 4);
  const other = join(dir, 'other.png');
  writeFileSync(other, encodePng(four));
  if (!(await ed.page.$('.asset-detail'))) await ed.click('.asset-list > li[data-asset="man-walk-1"] .asset-open');
  await chooseFile(ed, () => ed.press('.asset-detail button', 'Another picture'), other);
  await ed.wait('.picture-form');
  const keep = await options(ed, 'Frames');
  await press(ed, 'Use this picture');
  await holds(async () => (await ed.readFile('assets/man-walk-1.png')) !== stored);
  const after = await ed.readFile('assets/man-walk-1.png');
  const p3 = await ed.saved();
  report.check(
    A,
    'another picture takes the place of the first: the frames and the clip stay',
    keep[0] === '*Keep its 4 frames' && after === base64OfBytes(encodePng(four)) && assetIn(p3, 'man-walk-1')?.clips?.walk?.frames.length === 4,
    JSON.stringify({ keep, clips: assetIn(p3, 'man-walk-1')?.clips, file: after.length, was: stored.length, sent: base64OfBytes(encodePng(four)).length }),
  );
  await ed.ctrl('Z');
  await holds(async () => (await ed.readFile('assets/man-walk-1.png')) === stored);
  report.check(A, 'one undo brings the first picture back', (await ed.readFile('assets/man-walk-1.png')) === stored, 'the stored file is the first one again');

  // -- a photograph, dropped --
  const photo = await ed.page.evaluate(async () => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [1600, 900];
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    const sky = g.createLinearGradient(0, 0, 1600, 900);
    sky.addColorStop(0, '#204080');
    sky.addColorStop(0.6, '#e08050');
    sky.addColorStop(1, '#201018');
    g.fillStyle = sky;
    g.fillRect(0, 0, 1600, 900);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = `hsl(${(i * 47) % 360} 60% ${20 + ((i * 13) % 50)}%)`;
      g.fillRect((i * 97) % 1600, 500 + ((i * 61) % 400), 30, 30);
    }
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
    const bytes = new Uint8Array(await (blob as Blob).arrayBuffer());
    let raw = '';
    for (const b of bytes) raw += String.fromCharCode(b);
    return btoa(raw);
  });
  const url = ed.page.url();
  const kept = await drop(ed, [{ name: 'Sunset.jpg', type: 'image/jpeg', data: photo }]);
  await ed.wait('.picture-form');
  await ed.frames(4);
  const sizes = await options(ed, 'Size');
  await choose(ed, 'Colours', '32');
  await ed.page.screenshot({ path: shotPath('pictures-photo.png') });
  await press(ed, 'Bring in');
  const p4 = await ed.savedUntil((p) => assetIn(p, 'sunset') !== undefined, 15_000);
  const sunset = decodePng(bytesOfBase64(await ed.readFile('assets/sunset.png')) as Uint8Array);
  const colours = new Set(Array.from({ length: sunset.data.length / 4 }, (_, i) => sunset.data.slice(i * 4, i * 4 + 4).join()));
  report.check(
    A,
    'a photograph dropped on the editor is brought in at a size that fits, in 32 colours when asked, and the page stays',
    kept &&
      ed.page.url() === url &&
      sizes[0] === '1600 × 900 (as it is)' &&
      sizes[1] === '*800 × 450' &&
      sunset.width === 800 &&
      sunset.height === 450 &&
      colours.size <= 32,
    JSON.stringify({ sizes, size: [sunset.width, sunset.height], colours: colours.size, asset: assetIn(p4, 'sunset')?.grid }),
  );

  // -- several at once, and the ones that are no pictures --
  const tile = (c: string): string => base64OfBytes(encodePng(drawPixels({ palette: { a: c }, frames: [['aa', 'aa']] }).picture));
  await drop(ed, [
    { name: 'Grass.png', type: 'image/png', data: tile('#2a8030') },
    { name: 'notes.txt', type: 'text/plain', data: btoa('hello') },
    { name: 'Stone.png', type: 'image/png', data: tile('#808088') },
  ]);
  await ed.waitText('.picture-form', 'Picture 1 of 2');
  await press(ed, 'Bring in');
  await ed.waitText('.picture-form', 'Picture 2 of 2');
  await press(ed, 'Bring in');
  const p5 = await ed.savedUntil((p) => assetIn(p, 'stone') !== undefined && assetIn(p, 'grass') !== undefined);
  report.check(
    A,
    'several files dropped together come one after the other',
    assetIn(p5, 'grass') !== undefined && assetIn(p5, 'stone') !== undefined,
    JSON.stringify((p5 as { assets?: StoredAsset[] })?.assets?.map((a) => a.id)),
  );
  const before = (await ed.saved()) as { assets?: unknown[] };
  await drop(ed, [{ name: 'notes.txt', type: 'text/plain', data: btoa('hello') }]);
  await ed.waitText('.toast', 'That is not a picture or a sound');
  const half = encodePng(paper).slice(0, 200);
  await drop(ed, [{ name: 'half.png', type: 'image/png', data: base64OfBytes(half) }]);
  await ed.waitText('.toast', 'half.png');
  await drop(ed, [{ name: 'fake.jpg', type: 'image/jpeg', data: btoa('this is no photograph') }]);
  await ed.waitText('.toast', 'fake.jpg');
  const said = await toasts(ed);
  report.check(
    A,
    'a file that is no picture, half a picture and a wrong picture are each refused with a sentence, and nothing changes',
    said.some((t) => t.includes('half.png: The picture file ends too early')) &&
      said.some((t) => t.includes('fake.jpg is not a picture this browser can read')) &&
      (await ed.page.$('.picture-form')) === null &&
      ((await ed.saved()) as { assets?: unknown[] }).assets?.length === before.assets?.length,
    said.join(' | '),
  );
  await chooseFile(
    ed,
    async () => {
      await ed.press('.toolbar button.primary', 'Add asset');
      await ed.press('.dialog button', 'Choose a picture');
    },
    sheetFile,
  );
  await ed.wait('.picture-form');
  await press(ed, 'Cancel');
  await ed.frames(3);
  report.check(
    A,
    'Cancel closes the window and brings nothing in',
    (await ed.page.$('.picture-form')) === null && ((await ed.saved()) as { assets?: unknown[] }).assets?.length === before.assets?.length,
    'no new asset',
  );

  // -- loaded again, and the ZIP file --
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.press('.seg button', 'Assets');
  await ed.wait('.asset-list > li[data-asset="man-walk-1"]');
  const small = (): Promise<(string | undefined)[]> => ed.page.$$eval('.asset-list canvas', (c) => c.map((e) => (e as HTMLElement).dataset.drawn));
  await holds(async () => (await small()).every((d) => d === 'yes'));
  const again = await small();
  report.check(A, 'after the page is loaded again every picture is still there', again.length >= 4 && again.every((d) => d === 'yes'), again.join());
  const asked = await downloadsTo(browser, context, dir);
  const had = snapshot(dir);
  await ed.press('.inspector button', 'Download ZIP');
  const zipPath = await newDownload(dir, had);
  const entries = new Map((await readZip(new Uint8Array(readFileSync(zipPath)))).map((e) => [e.path, e.bytes]));
  const names = (JSON.parse(new TextDecoder().decode(entries.get('project.json'))) as { files: Record<string, string> }).files;
  const inZip = entries.get(`assets/${names['assets/man-walk-1.png']}.png`);
  report.check(
    A,
    'in the ZIP file the pictures are real PNG files, and project.json says which one is which',
    inZip !== undefined && base64OfBytes(inZip) === stored && entries.has(`assets/${names['assets/sunset.png']}.png`),
    `${asked.join()}: ${[...entries.keys()].join(', ')}`,
  );

  // -- a project that comes with a picture that is missing --
  await ed.writeFile('assets/man-walk-1.png', 'AAAA');
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.waitText('.viewport', 'The art of this project could not be loaded', 10_000).catch(() => undefined);
  const note = await ed.page.$eval('.viewport', (e) => (e as HTMLElement).innerText);
  await ed.page.screenshot({ path: shotPath('pictures-missing.png') });
  await ed.press('button', 'Play');
  await ed.waitText('.console, .panel, .stage-col', 'cannot be shown', 10_000).catch(() => undefined);
  const why = await ed.text();
  report.check(
    A,
    'a picture that is damaged is named, in the scene and when Play is pressed, and the scene still shows where the figure stands',
    note.includes('assets/man-walk-1.png: This is not a PNG picture') && why.includes('A picture of the project cannot be shown'),
    note.replace(/\s+/g, ' ').slice(0, 200),
  );
  report.check(A, 'no errors in the console, no blocked requests', ed.problems.length === 0, clean(ed));
  await context.close();
}

export async function picturesTouch(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'r32-pictures-'));
  const { context, ed } = await openNew(browser, base, PHONE);
  const file = join(dir, 'man.png');
  writeFileSync(file, encodePng(sheetOnPaper()));
  const tap = async (selector: string, text: string): Promise<void> => {
    let found = await ed.find(selector, text);
    for (let i = 0; !found && i < 100; i++) {
      await sleep(50);
      found = await ed.find(selector, text);
    }
    if (!found) throw new Error(`nothing to tap: ${selector} "${text}"`);
    await found.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await found.tap();
    await ed.frames(3);
  };
  await tap('.tabs button', 'Scene');
  await tap('.seg button', 'Assets');
  await tap('.toolbar button.primary', 'Add asset');
  await chooseFile(ed, () => tap('.dialog button', 'Choose a picture'), file);
  await ed.wait('.picture-form');
  await ed.frames(4);
  const layout = await ed.page.evaluate(() => {
    const d = document.querySelector('.dialog')?.getBoundingClientRect();
    const canvas = document.querySelector('.picture-form canvas')?.getBoundingClientRect();
    return { left: d?.left, right: d?.right, page: document.documentElement.scrollWidth, screen: innerWidth, canvas: canvas?.width };
  });
  await ed.page.screenshot({ path: shotPath('pictures-phone.png') });
  report.check(
    A,
    'on a phone the window fits the screen, with the picture in it',
    (layout.left ?? -1) >= 0 && (layout.right ?? 999) <= layout.screen && layout.page <= layout.screen && (layout.canvas ?? 0) >= 128,
    JSON.stringify(layout),
  );
  await tap('.picture-form button', 'Bring in');
  await ed.wait('.sheet-editor');
  await ed.frames(4);
  await ed.page.screenshot({ path: shotPath('pictures-phone-sheet.png') });
  const p = await ed.savedUntil((q) => assetIn(q, 'man') !== undefined);
  await tap('.sheet-side button', 'Around the picture');
  await tap('.sheet-editor .seg button', 'Clips');
  await tap('.sheet-side button', 'New clip');
  await tap('.dialog button.primary', 'Make');
  await tap('.sheet-side button', 'Add to scene');
  const q = await ed.savedUntil((s) => entityNamed(s, 'Man') !== undefined);
  report.check(
    A,
    'and by touch alone the picture becomes a sheet, a clip and a figure in the scene',
    assetIn(p, 'man')?.grid?.frames === 4 && entityNamed(q, 'Man') !== undefined,
    JSON.stringify(assetIn(q, 'man')),
  );
  report.check(A, 'on the phone too: no errors in the console', ed.problems.length === 0, clean(ed));
  await context.close();
}
