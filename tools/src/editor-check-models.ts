/**
 * Checks of figures out of files in a real browser (the `models` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A scripted
 * person drops a glTF file with bones, a picture and movements on the editor, looks at it, makes it the hero and plays; paints its picture anew; and drops
 * the file again after a change. A phone-sized run chooses the file with a button. The files are made here (`importers/src/samples.ts`), as Blender writes them.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64OfBytes, encodePng } from '@retro32/runtime';
import type { Browser } from 'puppeteer-core';
import { figureOf, openGltf } from '../../importers/src/index.ts';
import { changedWalker, crate, largePicture, walker } from '../../importers/src/samples.ts';
import { frameRect, hit, leftPanel, newProject, running, saved } from './editor-check-scenario.ts';
import { chooseFile, downloadsTo, newDownload, snapshot } from './editor-check-zip.ts';
import { componentOf, type Ed, entityNamed, openEditor, PHONE, type Pixels, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

type Dropped = { name: string; data: Uint8Array };
/** Drops files on the middle of the page, as a file manager does. */
const drop = (ed: Ed, files: readonly Dropped[]): Promise<void> =>
  ed.page.evaluate(
    (list) => {
      const dt = new DataTransfer();
      for (const f of list) dt.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name));
      const target = document.elementFromPoint(innerWidth / 2, innerHeight / 2) ?? document.body;
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    files.map((f) => ({ name: f.name, data: base64OfBytes(f.data) })),
  );

/** The skin of the figure: reddish, as nothing else here is. */
const isSkin = (c: readonly number[]): boolean => (c[0] as number) > 60 && (c[0] as number) > 1.6 * (c[1] as number) && (c[0] as number) > 2 * (c[2] as number);
interface Seen {
  n: number;
  /** The box around it, in parts of the picture. */
  box: [number, number, number, number];
}
function skinIn(px: Pixels): Seen {
  let [n, x0, y0, x1, y1] = [0, px.width, px.height, 0, 0];
  for (let y = 0; y < px.height; y += 2)
    for (let x = 0; x < px.width; x += 2) {
      if (!isSkin(px.at(x, y))) continue;
      n++;
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    }
  return { n, box: [x0 / px.width, y0 / px.height, x1 / px.width, y1 / px.height] };
}
const text = (ed: Ed, selector: string): Promise<string> => ed.page.$eval(selector, (e) => (e as HTMLElement).innerText).catch(() => '');
const toasts = (ed: Ed): Promise<string> => ed.page.$$eval('.toast', (els) => els.map((e) => e.textContent ?? '').join(' | '));
/** What the canvas of the dialog shows, as text that is another one for another picture. */
const drawn = (ed: Ed): Promise<string> => ed.page.$eval('.model-preview canvas', (c) => (c as HTMLCanvasElement).toDataURL());
const assetIds = (p: SavedProject | undefined): string[] => ((p as { assets?: { id: string }[] } | undefined)?.assets ?? []).map((a) => a.id);
const clipsOf = (p: SavedProject | undefined, who: string): string[] =>
  Object.keys((componentOf(p, who, 'AnimationPlayer')?.clips as object | undefined) ?? {});

export async function models(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'a figure from a file';
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await newProject(ed, false, 'Figures', 'Empty 3D game');

  // -- files that are none -------------------------------------------------------------------------------------------------------
  await drop(ed, [{ name: 'Walker.blend', data: new Uint8Array([1, 2, 3]) }]);
  await ed.waitText('.toast', 'Export, glTF 2.0');
  const foreign = await toasts(ed);
  await drop(ed, [{ name: 'broken.glb', data: walker().glb().slice(0, 400) }]);
  await ed.waitText('.toast', 'broken.glb cannot be brought in');
  report.check(
    A,
    'a file of Blender itself and a damaged one are refused, each with a sentence that says what to do or what is wrong',
    /Walker\.blend can only be read by the program that made it/.test(foreign) && !(await ed.shown('.dialog')),
    `${foreign} | ${await toasts(ed)}`,
  );

  // -- the dialog ----------------------------------------------------------------------------------------------------------------
  const first = walker({ picture: encodePng({ width: 2, height: 2, data: new Uint8Array(16).map((_, i) => [255, 70, 40, 255][i % 4] as number) }) });
  await drop(ed, [{ name: 'Walker Boy.glb', data: first.glb() }]);
  await ed.wait('.model-preview canvas[data-drawn="yes"]');
  const moments = new Set<string>();
  for (let i = 0; i < 6; i++) {
    moments.add(await drawn(ed));
    await sleep(120);
  }
  await ed.press('.model-preview button', 'Hold still');
  await ed.frames(3);
  const still = [await drawn(ed), await drawn(ed)];
  await ed.page.focus('.model-preview canvas');
  await ed.page.keyboard.press('ArrowRight');
  await ed.frames(2);
  const turned = await drawn(ed);
  await ed.press('.model-preview button', 'Move');
  const dialog = await text(ed, '.dialog');
  const name = await ed.page.$eval('.picture-form input[type="text"]', (e) => (e as HTMLInputElement).value);
  await ed.page.screenshot({ path: shotPath('models-dialog.png') });
  report.check(
    A,
    'the figure is shown in a window before it comes in: it walks, it can be held still and turned, and its name, size and movements are read from the file',
    moments.size > 3 && still[0] === still[1] && turned !== still[1] && name === 'walker-boy' && /3 bones · 3 movements · 1\.\d+ m high/.test(dialog),
    `${moments.size} pictures in 6 looks; name ${name}; ${dialog.split('\n').find((l) => l.includes('bones')) ?? dialog}`,
  );

  // -- in the scene ----------------------------------------------------------------------------------------------------------------
  await ed.press('.picture-form button', 'Bring in');
  const made = await ed.savedUntil((p) => entityNamed(p, 'walker-boy') !== undefined);
  const hero = entityNamed(made, 'walker-boy');
  report.check(
    A,
    'it is the hero, in one change: it has its bones, its picture, its movements, a box, a controller, the script that chooses its steps, and a floor to stand on',
    ['Hips', 'Arm', 'Hand', 'Body', 'Floor'].every((n) => entityNamed(made, n) !== undefined) &&
      ['CharacterController3D', 'Collider3D', 'Script', 'AnimationPlayer'].every((c) => hero?.components[c] !== undefined) &&
      clipsOf(made, 'walker-boy').join() === 'walk,idle,wave' &&
      assetIds(made).includes('walker-boy-skin-colours'),
    `${made?.scenes[0]?.entities.map((e) => e.name).join(', ')}; assets ${assetIds(made).join(', ')}; movements ${clipsOf(made, 'walker-boy').join(', ')}`,
  );
  await ed.frames(6);
  await sleep(300);
  const view = await (await ed.wait('.viewport')).boundingBox();
  const inScene = skinIn(await ed.pixels(view ?? undefined));
  await ed.page.screenshot({ path: shotPath('models-scene.png') });
  report.check(
    A,
    'it is seen in the scene, drawn by the engine',
    inScene.n > 150,
    `${inScene.n} of the pixels looked at are its skin, in ${JSON.stringify(inScene.box.map((v) => Number(v.toFixed(2))))}`,
  );

  // -- the game --------------------------------------------------------------------------------------------------------------------
  await ed.press('.topbar button', 'Play');
  await running(ed);
  await ed.page.select('select[aria-label=Speed]', '0.5');
  const look = async (): Promise<Seen> => skinIn(await ed.pixels(await frameRect(ed)));
  const watch = async (n: number): Promise<Seen[]> => {
    const out: Seen[] = [];
    for (let i = 0; i < n; i++) {
      out.push(await look());
      await sleep(60);
    }
    return out;
  };
  /** How much the shape changes: the most and the least of its width against its height. */
  const spread = (s: readonly Seen[]): number => {
    const w = s.map(({ box: [x0, , x1] }) => x1 - x0);
    return Math.max(...w) - Math.min(...w);
  };
  await sleep(600);
  const stands = await watch(8);
  await ed.page.keyboard.down('ArrowRight');
  await sleep(500);
  const walks = await watch(12);
  await ed.page.screenshot({ path: shotPath('models-walk.png') });
  await ed.page.keyboard.up('ArrowRight');
  await ed.press('.topbar button', 'Stop');
  const share = (s: readonly Seen[]): string => s.map((x) => (x.box[2] - x.box[0]).toFixed(3)).join(' ');
  report.check(
    A,
    'in the game it stands, and with an arrow key it walks: its body bends in its steps, much more than while it stands',
    stands.every((s) => s.n > 30) && walks.every((s) => s.n > 30) && spread(walks) > 2 * spread(stands) && spread(walks) > 0.01,
    `width while it stands: ${share(stands)} | while it walks: ${share(walks)}`,
  );
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');

  // -- a change here, and one in the file ----------------------------------------------------------------------------------------------
  await ed.assets();
  await ed.click('.asset-list > li[data-asset="walker-boy-skin-colours"] .asset-open');
  const dir = mkdtempSync(join(tmpdir(), 'r32-models-'));
  const painted = join(dir, 'painted.png');
  writeFileSync(painted, encodePng({ width: 4, height: 4, data: new Uint8Array(64).map((_, i) => [60, 120, 255, 255][i % 4] as number) }));
  await chooseFile(ed, () => ed.press('.asset-detail button', 'Another picture'), painted);
  await ed.wait('.picture-form');
  await ed.press('.picture-form button', 'Use this picture');
  await ed.until(() => document.querySelector('.picture-form') === null, 8000, 'the window to close');
  await saved(ed);
  const mine = await ed.readFile('assets/walker-boy/skin-colours.png');

  await drop(ed, [{ name: 'Walker Boy.glb', data: changedWalker().glb() }]);
  await ed.wait('.model-changes dl');
  const said = await text(ed, '.dialog');
  await ed.page.screenshot({ path: shotPath('models-again.png') });
  report.check(
    A,
    'the same file after a change is known again: the window says beforehand what comes, what is new and what was changed here and stays',
    /Bring in Walker Boy\.glb again/.test(said) &&
      /As in the file now\s+walk, wave/.test(said) &&
      /New\s+Tail mesh, Tail, bow/.test(said) &&
      /It stays[^\n]*\s+skin-colours/.test(said),
    said.replaceAll('\n', ' / '),
  );
  await ed.press('.picture-form button', 'Bring in again');
  const after = await ed.savedUntil((p) => entityNamed(p, 'Tail') !== undefined);
  await saved(ed);
  report.check(
    A,
    'then the figure has its tail and its new movement, and the picture that was painted here is still that one',
    clipsOf(after, 'walker-boy').join() === 'walk,idle,wave,bow' && (await ed.readFile('assets/walker-boy/skin-colours.png')) === mine,
    `movements ${clipsOf(after, 'walker-boy').join(', ')}`,
  );
  await ed.page.focus('.asset-list button');
  await ed.ctrl('z');
  const undone = await ed.savedUntil((p) => entityNamed(p, 'Tail') === undefined);
  report.check(
    A,
    'one undo takes all of that back',
    entityNamed(undone, 'Tail') === undefined && clipsOf(undone, 'walker-boy').length === 3,
    clipsOf(undone, 'walker-boy').join(', '),
  );

  // -- a .gltf file with its numbers beside it --------------------------------------------------------------------------------------------
  const s = walker();
  const bin = s.bin();
  const gltf = new TextEncoder().encode(JSON.stringify({ ...s.json, buffers: [{ byteLength: bin.length, uri: 'second.bin' }] }));
  await drop(ed, [
    { name: 'second.gltf', data: gltf },
    { name: 'second.bin', data: bin },
  ]);
  await ed.wait('.model-preview canvas[data-drawn="yes"]');
  const uses = await ed.page.$$eval('.picture-form select option', (all) =>
    all.filter((o) => (o as HTMLOptionElement).selected).map((o) => o.textContent ?? ''),
  );
  await ed.press('.picture-form button', 'Bring in');
  const two = await ed.savedUntil((p) => entityNamed(p, 'second') !== undefined);
  report.check(
    A,
    'a .gltf file that is dropped with the file beside it comes in as well; the scene has a hero, so it is somebody who stands there',
    entityNamed(two, 'second')?.components.CharacterController3D === undefined &&
      uses.some((u) => u.startsWith('Somebody')) &&
      uses.some((u) => u === 'A new one'),
    uses.join(' | '),
  );

  // -- a sword in the hand, and all of it as a file ------------------------------------------------------------------------------------------
  await drop(ed, [{ name: 'sword.glb', data: crate(0.3).glb() }]);
  await ed.wait('.model-preview canvas[data-drawn="yes"]');
  await ed.page.select('.picture-form select:has(option[value="assets"])', 'assets');
  await ed.press('.picture-form button', 'Bring in');
  await ed.savedUntil((p) => assetIds(p).includes('sword'));
  await ed.place('scene');
  await ed.pickThing('Hand');
  await ed.page.select((await ed.wait('select[aria-label="Hang a model from Hand"]')) && 'select[aria-label="Hang a model from Hand"]', 'sword');
  const armed = await ed.savedUntil((p) => entityNamed(p, 'sword') !== undefined);
  report.check(
    A,
    'a sword from another file is hung from the hand with one choice where the bone is selected',
    entityNamed(armed, 'sword')?.parent === entityNamed(armed, 'Hand')?.id,
    `sword hangs from ${entityNamed(armed, 'sword')?.parent}, the hand is ${entityNamed(armed, 'Hand')?.id}`,
  );
  await ed.pickThing('walker-boy');
  await downloadsTo(browser, context, dir);
  const before = snapshot(dir);
  await ed.press('button', 'Save as a file for Blender');
  const path = await newDownload(dir, before);
  const given = figureOf(openGltf(new Uint8Array(readFileSync(path))));
  report.check(
    A,
    'the figure is saved as a file for Blender, with its bones, its movements, its picture and the sword',
    path.endsWith('walker-boy.glb') &&
      given.things.filter((x) => x.bone).length === 3 &&
      given.clips.map((c) => c.name).join() === 'walk,idle,wave' &&
      given.pictures.length === 1 &&
      given.parts.length === 2,
    `${given.things.map((x) => x.name).join(', ')}; ${given.clips.map((c) => c.name).join(', ')}; ${given.parts.map((x) => x.name).join(', ')}`,
  );
  report.check(
    A,
    'the run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

export async function modelsTouch(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'a figure from a file (phone)';
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { viewport: PHONE });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await newProject(ed, true, 'Figures', 'Empty 3D game');
  const file = join(mkdtempSync(join(tmpdir(), 'r32-models-')), 'walker.glb');
  // With a picture as large as one from Blender: the file has more than two megabytes.
  writeFileSync(file, walker({ picture: largePicture(1200) }).glb());
  await leftPanel(ed, 'Assets');
  await hit(ed, true, '.toolbar button', 'Add asset');
  await chooseFile(ed, () => hit(ed, true, '.dialog button', 'Choose a 3D file'), file);
  await ed.wait('.model-preview canvas[data-drawn="yes"]');
  const wide = await ed.page.evaluate(() => {
    const d = document.querySelector('.dialog') as HTMLElement;
    return { over: d.scrollWidth - d.clientWidth, canvas: Math.round(document.querySelector('.model-preview canvas')?.getBoundingClientRect().width ?? 0) };
  });
  await ed.page.screenshot({ path: shotPath('models-phone.png') });
  await hit(ed, true, '.picture-form button', 'Bring in');
  const made = await ed.savedUntil((p) => entityNamed(p, 'walker') !== undefined);
  report.check(
    A,
    'a file of some megabytes that is chosen with a button is shown in a window that fits the screen, and comes in with a tap',
    wide.over <= 0 && wide.canvas > 200 && entityNamed(made, 'Hand') !== undefined,
    `${JSON.stringify(wide)}; ${made?.scenes[0]?.entities.map((e) => e.name).join(', ')}`,
  );
  report.check(
    A,
    'the run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}
