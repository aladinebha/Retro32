/**
 * Checks of the editor in a real browser: headless Chrome, the real build in `demo/dist/editor/`, served by the real
 * two-origin site.
 *
 *   pnpm editor:check [--only <group>] [--game <title, for the group "templates">] [--dist <copy of demo/dist>]
 *
 * Groups (each row is printed as `| area | check | result | evidence |` and written to dist/editor-report.md; the exit
 * code is 1 if a row fails):
 *
 *   shell     the page loads with a clean console and no policy violation, headers, manifest, installability, service
 *             worker control, files kept for offline use, the page opening with the server gone
 *   storage   the project library in OPFS, in IndexedDB (OPFS taken away), and in memory (both taken away); the
 *             storage contract run against the real OPFS and IndexedDB; a save that fails
 *   flow      creating from each template, copying a sample, opening by address, deleting, the back button
 *   edit      a scripted person edits a 2D game: the scene tree and the inspector (project, entity and component
 *             fields), adding, duplicating, deleting and moving entities, undo and redo by button and keyboard, a refused
 *             value, a question to approve, autosave and reload
 *   viewport  the 2D viewport: the engine's own picture, selecting, moving, rotating and scaling with a mouse (one
 *             command per drag, exact values, snapping, Escape), the keyboard, panning and zooming, collision shapes,
 *             the HUD, a view for each scene, a browser without WebGL2, and a finger (tap, drag, pinch)
 *   viewport3d  the 3D viewport on Gem Garden: the engine's own picture, the picture and the overlay agreeing to the pixel, selecting
 *             (front-most, then the one below, floor, sky), moving along an axis and over the ground (exact values with snapping,
 *             one change, one undo), turning and scaling, the arrow keys, Escape, turning, sliding and zooming the view, the game
 *             camera, a following camera's handles, a light's handle, collision shapes, a 2D + 3D game's switch, a browser without
 *             WebGL2, and a finger (tap, drag, pinch)
 *   characters  the character editor: a ready-made person (the view, dragging an arm, a number, the arrow keys, keys on the timeline, playing,
 *             a movement of its own, mirroring, colours, shapes), a character built and animated by hand and then seen in the running
 *             game, and a finger on a phone held upright and on its side
 *   films     the Cinematic Studio: a cinematic made in 2D and one in 3D, watched and played in the game, one of two minutes, and a phone
 *   directed  the cinematics of the two games that are offered with one, made again in the studio with the mouse and the keyboard alone, and watched
 *   assets    the asset browser: what the engine offers with a picture of each, adding, the frames of a sprite sheet (and a grid
 *             that does not fit refused), changing the source, rename (one change, everywhere), remove (refused while used),
 *             Add to scene and Use on the selected entity in a 2D and a 3D game, scripts as assets, and the same on a
 *             phone-sized screen with taps
 *   sounds    sounds: listened to, changed, brought in, given to the scene, an entity and a dialogue, and heard in the game
 *   gallery   the games in the New project dialog: their pictures, and where the first steps of each copy lead, on both screen sizes
 *   models    figures out of glTF files: dropped, looked at, played, and brought in again after a change here and in the file
 *   figures   the exit of Phase 6 in 2D: a drawn sheet becomes a hero that is played, without a script, with keys and with fingers
 *   templates every template of the New project dialog: started, played with the mouse, and played with a finger on a phone-sized screen
 *   saves     a game that saves: a save point from the list of things, going on from it, forgetting it, and a story on a phone
 *   map       the map of a story: chapters, quests and endings made, what an ending lacks, "Test from here", 300 parts, and a phone
 *   languages the languages of a game: translated by hand and with a table, recordings, played in French, 5,000 lines, and a phone
 *   publish   the Publish window: the engine plays the game, the ZIP file runs from a folder of another website on a phone, one file, a cover, an empty game
 *   zip       ZIP export and import: real downloads read by other tools, the file chooser, hostile archives, the round trip
 *   pwa       the update bar (a simulated second build, the browser's own update and takeover) and the install button
 *   sweep     the phone sweep: every screen of the editor at 390 x 844 and 360 x 640, every control measured (44 pixels, inside the
 *             screen, reachable, named)
 *   scenario  the scripted person: makes a 2D game and a 3D game from the templates (an asset, a script, play, save, reopen, ZIP out and
 *             back in), and the 2D path again on a phone-sized screen with taps and a finger
 *   crash     the page when drawing fails: a copy of the build that throws in the entity tree, and what the person sees (words and a way back,
 *             not an empty page)
 *   places    the start page (pictures, search, rename, copy), the five places and what a project remembers, and the palette that finds everything
 *   several   several things at once: chosen, moved, copied, pasted, grouped and made a prefab, which is opened and changed
 *   keys      every place on a wide screen: the size and the contrast of its controls, and the way to each of them with the keyboard alone
 *   phone     controls are at least 44 CSS pixels at phone sizes, and the editor fits the screen
 *   play      the Play button: the project is compiled in the page and played in a frame on the other origin; keyboard,
 *             pause, step and speed; a change made while it runs is played after Restart; a game edited in the editor
 *             and won with the keyboard; a script with a type error and one that throws, each with file, line and
 *             column; a hostile game page is removed; the same on a phone-sized screen
 *   script    the script editor: the list of scripts, a new script from a name, the code editor loaded when first used,
 *             typing with the keyboard (one stored change for a burst of typing), problems drawn in the text and listed,
 *             suggestions from the script API, leaving the text with the keyboard, undo by the project's own button,
 *             attaching a script to an entity and playing it, a console line that opens the script at its line, deleting
 *             a script that is used and one that is not; the same on a phone-sized screen with the extra keys
 *
 * What this is: a program pressing buttons in Chrome. It is not a person, a phone, or another browser; the report says
 * what stays unchecked. Env: CHROME_PATH as for the other browser tools.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { build } from 'esbuild';
import type { Browser, BrowserContext } from 'puppeteer-core';
import { frameRect } from '../../editor/src/geometry2d.ts';
import { scriptTemplate } from '../../editor/src/script-model.ts';
import { fitCrisp, gridStepFor, toScreen, toWorld } from '../../editor/src/view2d.ts';
import { viewport3d, viewport3dTouch } from './editor-check-3d.ts';
import { assets } from './editor-check-assets.ts';
import { characterByHand, characters, charactersTouch, heroAtOnce } from './editor-check-characters.ts';
import { crash } from './editor-check-crash.ts';
import { directed } from './editor-check-directed.ts';
import { figures } from './editor-check-figures.ts';
import { films } from './editor-check-films.ts';
import { gallery } from './editor-check-gallery.ts';
import { keys } from './editor-check-keys.ts';
import { languages, languagesLarge, languagesOnPhone } from './editor-check-languages.ts';
import { looks } from './editor-check-looks.ts';
import { map, mapLarge, mapOfTheMoon, mapOnPhone } from './editor-check-map.ts';
import { models, modelsTouch } from './editor-check-models.ts';
import { pictures, picturesTouch } from './editor-check-pictures.ts';
import { places } from './editor-check-places.ts';
import { publishing } from './editor-check-publish.ts';
import { pwa } from './editor-check-pwa.ts';
import { saves } from './editor-check-saves.ts';
import { scenario } from './editor-check-scenario.ts';
import { several } from './editor-check-several.ts';
import { sounds, soundsTouch } from './editor-check-sounds.ts';
import { sprites, spritesTouch } from './editor-check-sprites.ts';
import { story, storyOnPhone } from './editor-check-story.ts';
import { sweep } from './editor-check-sweep.ts';
import { templates } from './editor-check-templates.ts';
import { tapped, texts } from './editor-check-texts.ts';
import { tiles, tilesTouch } from './editor-check-tiles.ts';
import { zip } from './editor-check-zip.ts';
import {
  componentOf,
  distArg,
  Ed,
  entityNamed,
  launch,
  openEditor,
  opened,
  PHONE,
  type Pixels,
  Report,
  root,
  SMALL_PHONE,
  shellDir,
  shotPath,
  sleep,
} from './editor-kit.ts';
import { serveSite } from './site.ts';

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
const report = new Report();
const editorDir = `${shellDir}/editor`;
if (!existsSync(`${editorDir}/index.html`)) throw new Error(`${editorDir} is missing; run \`pnpm build\` first`);

const WITHOUT_OPFS = 'delete StorageManager.prototype.getDirectory;';
const WITHOUT_STORAGE = `${WITHOUT_OPFS} Object.defineProperty(globalThis, 'indexedDB', { value: undefined, configurable: true });`;

/** Every file of the build below `dir`, relative, without source maps. */
function builtFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((n) => (statSync(`${dir}/${n}`).isDirectory() ? builtFiles(`${dir}/${n}`, `${prefix}${n}/`) : [`${prefix}${n}`]))
    .filter((p) => !p.endsWith('.map'));
}

async function fresh(browser: Browser): Promise<BrowserContext> {
  return browser.createBrowserContext();
}

/** True when a dialog is open, it can be reached, and every control outside it (but the messages) is inert: no focus, no clicks. */
const pageBehindIsOutOfReach = (ed: Ed): Promise<boolean> =>
  ed.page.evaluate(() => {
    const dialog = document.querySelector('.dialog');
    if (!dialog || dialog.closest('[inert]')) return false;
    const rest = [...document.querySelectorAll('button, a[href], input, select, textarea, [tabindex]')].filter((c) => !c.closest('.dialog, .toasts'));
    return rest.length > 0 && rest.every((c) => c.closest('[inert]') !== null);
  });

const clean = (ed: Ed): string =>
  ed.problems.length === 0 ? 'no console errors, warnings, failed requests or error responses' : ed.problems.join(' / ').slice(0, 300);

// -- shell ------------------------------------------------------------------------------------------------

async function shell(browser: Browser, base: string, restart: () => Promise<void>, stop: () => Promise<void>): Promise<void> {
  const A = 'shell';
  const context = await fresh(browser);
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const csp = await ed.violations();
  report.check(
    A,
    'the editor page loads, shows the library, and the console stays clean',
    ed.problems.length === 0 && csp.length === 0,
    `${clean(ed)}; policy violations: ${csp.length}`,
  );

  const res = await ed.page.goto(`${base}/editor/`, { waitUntil: 'load' });
  const h = res?.headers() ?? {};
  report.check(
    A,
    'the page is served with the shell policy: no eval, no inline script, no framing, nothing but this origin',
    /script-src 'self' 'wasm-unsafe-eval'/.test(h['content-security-policy'] ?? '') &&
      !/unsafe-eval/.test((h['content-security-policy'] ?? '').replace("'wasm-unsafe-eval'", '')) &&
      /frame-ancestors 'none'/.test(h['content-security-policy'] ?? '') &&
      h['x-content-type-options'] === 'nosniff',
    `content-security-policy: ${h['content-security-policy']}`,
  );

  const types = await ed.page.evaluate(async () =>
    Promise.all(
      ['manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'editor.js', 'editor.css', 'sw.js', 'retro32_ffi.wasm'].map(
        async (p) => `${p}: ${(await fetch(p)).headers.get('content-type')}`,
      ),
    ),
  );
  report.check(
    A,
    'files are served with the types the browser needs (manifest, SVG and PNG icons, script, style, worker, wasm)',
    types.join(' ').includes('manifest.webmanifest: application/manifest+json') &&
      types.join(' ').includes('icon.svg: image/svg+xml') &&
      types.join(' ').includes('icon-192.png: image/png') &&
      types.join(' ').includes('editor.js: text/javascript') &&
      types.join(' ').includes('retro32_ffi.wasm: application/wasm'),
    types.join('; '),
  );

  const client = await ed.page.createCDPSession();
  const manifest = await client.send('Page.getAppManifest');
  const data = JSON.parse(manifest.data ?? '{}') as {
    name?: string;
    short_name?: string;
    start_url?: string;
    scope?: string;
    display?: string;
    icons?: { src: string; sizes: string; purpose?: string }[];
  };
  const icons = data.icons ?? [];
  const startUrl = new URL(data.start_url ?? '', manifest.url).pathname;
  report.check(
    A,
    'Chrome parses the manifest without errors and it names the app, starts at /editor/, runs standalone and has 192 and 512 icons and a maskable one',
    manifest.errors.length === 0 &&
      data.name === 'retro32 editor' &&
      startUrl === '/editor/' &&
      data.display === 'standalone' &&
      icons.some((i) => i.sizes === '192x192') &&
      icons.some((i) => i.sizes === '512x512' && (i.purpose ?? 'any') === 'any') &&
      icons.some((i) => i.purpose === 'maskable'),
    `${manifest.url}; errors: ${manifest.errors.map((e) => e.message).join('; ') || 'none'}; start ${startUrl}; ${icons.length} icons`,
  );

  const dims = await ed.page.evaluate(async (list: { src: string; sizes: string }[]) => {
    const out: string[] = [];
    for (const i of list) {
      if (i.sizes === 'any') continue;
      const r = await fetch(new URL(i.src, document.querySelector<HTMLLinkElement>('link[rel=manifest]')?.href).href);
      const bmp = await createImageBitmap(await r.blob());
      out.push(`${i.src}: ${bmp.width}x${bmp.height} (declared ${i.sizes})`);
      if (`${bmp.width}x${bmp.height}` !== i.sizes) out.push('MISMATCH');
    }
    return out;
  }, icons);
  report.check(A, 'every PNG icon has the size the manifest declares', dims.length > 0 && !dims.includes('MISMATCH'), dims.join('; '));

  // Chrome never offers to install an app from a private (incognito) window, so this one page is opened in the default profile.
  const plain = await browser.newPage();
  await plain.goto(`${base}/editor/`, { waitUntil: 'load' });
  const plainClient = await plain.createCDPSession();
  const installability = await plainClient.send('Page.getInstallabilityErrors');
  await plain.close();
  report.check(
    A,
    'Chrome finds no installability errors (it could offer to install the editor as an app)',
    installability.installabilityErrors.length === 0,
    installability.installabilityErrors.length === 0
      ? 'none reported'
      : installability.installabilityErrors.map((e) => `${e.errorId} ${JSON.stringify(e.errorArguments)}`).join('; '),
  );

  const reg = await ed.page.evaluate(async () => {
    const r = await navigator.serviceWorker.ready;
    // `ready` resolves when the worker is active, which can be a moment before its state reads "activated".
    for (let i = 0; i < 50 && r.active?.state !== 'activated'; i++) await new Promise((done) => setTimeout(done, 100));
    return { scope: r.scope, state: r.active?.state, script: r.active?.scriptURL };
  });
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.library');
  const controlled = await ed.page.evaluate(() => navigator.serviceWorker.controller !== null);
  report.check(
    A,
    'the service worker is active for /editor/ and controls the page after a reload',
    reg.scope === `${base}/editor/` && reg.state === 'activated' && controlled,
    `scope ${reg.scope}; ${reg.script}; state ${reg.state}; controls the page: ${controlled}`,
  );

  const expected = builtFiles(editorDir).filter((p) => p !== 'sw.js');
  const cached = await ed.page.evaluate(async () => {
    const names = (await caches.keys()).filter((n) => n.startsWith('retro32-editor-'));
    const urls = names.length === 1 ? (await (await caches.open(names[0] as string)).keys()).map((r) => new URL(r.url).pathname) : [];
    return { names, urls };
  });
  const missing = expected.filter((p) => !cached.urls.includes(`/editor/${p}`));
  report.check(
    A,
    'exactly one cache of the editor exists and it holds every file of the build',
    cached.names.length === 1 && missing.length === 0,
    `${cached.names.join(',')}: ${cached.urls.length} entries; missing: ${missing.join(', ') || 'none'}`,
  );

  // Offline means the server is gone, so the service worker's own requests fail too (an emulated offline mode of the page would not reach them).
  await stop();
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.library');
  const offlineText = await ed.text();
  report.check(
    A,
    'with the server stopped the editor still opens from the stored files',
    /New project/.test(offlineText),
    `the page shows: ${offlineText.slice(0, 80).replaceAll('\n', ' ')}`,
  );
  await restart();
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.library');
  report.check(A, 'and opens again, from the network, when the server is back', true, 'reloaded');
  await context.close();
}

// -- storage ----------------------------------------------------------------------------------------------

async function createEmpty(ed: Ed, name: string, template: string): Promise<void> {
  await ed.press('button', 'New project');
  await ed.wait('.dialog input[type=text]');
  await ed.page.$eval(
    '.dialog input[type=text]',
    (e, v) => {
      (e as HTMLInputElement).value = v;
      e.dispatchEvent(new Event('input', { bubbles: true }));
    },
    name,
  );
  await ed.press('.dialog button.choice', template);
}

async function storage(browser: Browser, base: string): Promise<void> {
  const A = 'storage';

  // OPFS, the first choice.
  const ctx1 = await fresh(browser);
  const ed = await openEditor(ctx1, base);
  await ed.wait('.library');
  await createEmpty(ed, 'Stored in OPFS', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  await ed.waitText('.save-status', 'Saved');
  const id = new URL(ed.page.url()).hash.replace('#/p/', '');
  const opfs = await ed.page.evaluate(async (pid: string) => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects')).getDirectoryHandle(pid);
    const names: string[] = [];
    for await (const [n] of dir.entries()) names.push(n);
    const project = JSON.parse(await (await (await dir.getFileHandle('project.json')).getFile()).text());
    const meta = JSON.parse(await (await (await dir.getFileHandle('meta.json')).getFile()).text());
    return { names: names.sort(), project: { id: project.id, name: project.name, kind: project.kind, scenes: project.scenes }, meta };
  }, id);
  report.check(
    A,
    'a created project is in the browser private file system (read back with the raw OPFS API, not through the editor)',
    opfs.names.join() === 'mark,meta.json,project.json,scenes' &&
      opfs.project.scenes.join() === 'main' &&
      opfs.project.name === 'Stored in OPFS' &&
      opfs.project.kind === '2d' &&
      opfs.meta.name === 'Stored in OPFS' &&
      opfs.meta.bytes > 100,
    `retro32-editor/projects/${id}: ${opfs.names.join(', ')}; ${JSON.stringify(opfs.project)}`,
  );
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  report.check(
    A,
    'after a reload the address opens the same project, with its entity',
    (await ed.find('.tree .row-name', 'Camera')) !== undefined,
    `url ${ed.page.url()}`,
  );
  await ed.press('button', ''); // the back button is the first one in the top bar
  await ed.wait('.library');
  report.check(
    A,
    'back to the library lists it, with its kind and size',
    (await ed.find('.card', 'Stored in OPFS')) !== undefined && (await ed.find('.card .badge', '2D')) !== undefined,
    (await ed.text()).replaceAll('\n', ' ').slice(0, 120),
  );
  report.check(A, 'the OPFS run was clean', ed.problems.length === 0, clean(ed));

  // A save that fails shows its reason, leaves nothing behind in the library, and works when the browser lets it.
  await ed.page.evaluate(() => {
    const g = globalThis as unknown as { __fail: boolean };
    g.__fail = true;
    const orig = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (...a) {
      return g.__fail ? Promise.reject(new DOMException('There is no space left on this device', 'QuotaExceededError')) : orig.apply(this, a);
    };
  });
  const before = (await ed.page.$$('.card')).length;
  await createEmpty(ed, 'Cannot be written', 'Empty 2D game');
  await ed.wait('.bar.error');
  const failText = await ed.text();
  report.check(
    A,
    'when the browser refuses the write, the person is told why and no half-made project is left in the library',
    /no space left/.test(failText) && (await ed.page.$$('.card')).length === before && ed.page.url().endsWith('#/'),
    `${failText.match(/[^\n]*no space left[^\n]*/)?.[0] ?? failText.slice(0, 150)}; projects before ${before}, after ${(await ed.page.$$('.card')).length}`,
  );
  await ed.page.evaluate(() => {
    (globalThis as unknown as { __fail: boolean }).__fail = false;
  });
  ed.problems.length = 0;
  await ctx1.close();

  // IndexedDB, when the private file system is not there.
  const ctx2 = await fresh(browser);
  const idb = await openEditor(ctx2, base, { before: WITHOUT_OPFS });
  await idb.wait('.library');
  await createEmpty(idb, 'Stored in IndexedDB', 'Empty 3D game');
  await idb.wait('.editor .workspace');
  await idb.waitText('.save-status', 'Saved');
  const idbId = new URL(idb.page.url()).hash.replace('#/p/', '');
  const raw = await idb.page.evaluate(async (pid: string) => {
    const db = await new Promise<IDBDatabase>((ok, fail) => {
      const r = indexedDB.open('retro32-editor');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
    const get = <T>(store: string, key: IDBValidKey): Promise<T> =>
      new Promise((ok, fail) => {
        const r = db.transaction(store).objectStore(store).get(key);
        r.onsuccess = () => ok(r.result as T);
        r.onerror = () => fail(r.error);
      });
    const entry = await get<{ name: string; kind: string; bytes: number }>('projects', pid);
    const file = new TextDecoder().decode(await get<Uint8Array>('files', [pid, 'project.json']));
    db.close();
    return { entry, project: JSON.parse(file) as { name: string; kind: string } };
  }, idbId);
  report.check(
    A,
    'without OPFS the project is kept in IndexedDB (read back with the raw IndexedDB API)',
    raw.entry.name === 'Stored in IndexedDB' && raw.entry.kind === '3d' && raw.project.name === 'Stored in IndexedDB' && raw.entry.bytes > 100,
    JSON.stringify({ entry: raw.entry, project: raw.project }),
  );
  await idb.page.reload({ waitUntil: 'load' });
  await idb.wait('.editor .workspace');
  report.check(
    A,
    'and it is found again after a reload, with its 3D entities (camera and sun)',
    (await idb.find('.tree .row-name', 'Camera')) !== undefined && (await idb.find('.tree .row-name', 'Sun')) !== undefined,
    `url ${idb.page.url()}`,
  );
  await idb.press('button', '');
  await idb.wait('.library');
  report.check(A, 'the library says that IndexedDB is in use', /IndexedDB/.test(await idb.text()), 'note shown');
  report.check(A, 'the IndexedDB run was clean', idb.problems.length === 0, clean(idb));
  await ctx2.close();

  // Memory, when there is neither.
  const ctx3 = await fresh(browser);
  const mem = await openEditor(ctx3, base, { before: WITHOUT_STORAGE });
  await mem.wait('.library');
  const warn = await mem.text();
  await createEmpty(mem, 'Only in memory', 'Empty 2D game');
  await mem.wait('.editor .workspace');
  await mem.waitText('.save-status', 'Saved');
  report.check(
    A,
    'with no storage at all the editor still works, and warns that projects are lost when the page closes',
    /lost when you close this page/.test(warn) && (await mem.find('.tree .row-name', 'Camera')) !== undefined,
    warn.replaceAll('\n', ' ').slice(0, 200),
  );
  report.check(A, 'the in-memory run was clean', mem.problems.length === 0, clean(mem));
  await ctx3.close();

  // Two tabs on one storage: a project that another tab deleted is not quietly brought back, neither by opening its address nor by this tab's autosave.
  const folderOf = (page: Ed, pid: string): Promise<string[] | undefined> =>
    page.page.evaluate(async (id: string) => {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await (await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects')).getDirectoryHandle(id);
        const names: string[] = [];
        for await (const [n] of dir.entries()) names.push(n);
        return names.sort();
      } catch {
        return undefined;
      }
    }, pid);
  const ctx5 = await fresh(browser);
  const tabA = await openEditor(ctx5, base);
  await tabA.wait('.library');
  await createEmpty(tabA, 'Two tabs', 'Empty 2D game');
  await tabA.wait('.editor .workspace');
  await tabA.waitText('.save-status', 'Saved');
  const twoId = new URL(tabA.page.url()).hash.replace('#/p/', '');
  const tabB = await openEditor(ctx5, base);
  await tabB.wait('.library');
  await tabB.waitText('.card', 'Two tabs');
  await tabB.gameMenu('Two tabs', 'Delete');
  await tabB.wait('.dialog[role=alertdialog]');
  await tabB.press('.dialog button.danger', 'Delete');
  await tabB.until(() => !document.body.innerText.includes('Two tabs'), 5000, 'the card to go');
  const goneAfterDelete = await folderOf(tabB, twoId);
  // A third tab follows an old address to the deleted project.
  const tabC = await openEditor(ctx5, base, { path: `/editor/#/p/${twoId}` });
  await tabC.wait('.library');
  await tabC.until(() => !document.body.innerText.includes('Opening'), 5000, 'the address to be looked up').catch(() => undefined);
  const opened = (await tabC.text()).replace(/\s+/g, ' ');
  const afterOpening = await folderOf(tabC, twoId);
  report.check(
    A,
    'another tab deleted the project: opening its old address says it is not in this browser, and the read leaves no empty folder behind',
    goneAfterDelete === undefined && /not in this browser/.test(opened) && afterOpening === undefined,
    `after the delete: ${JSON.stringify(goneAfterDelete)}; the page: "${opened.slice(0, 80)}"; after opening the address: ${JSON.stringify(afterOpening)}`,
  );
  await tabC.page.close();

  // The first tab still has the project open, and edits it.
  await tabA.page.bringToFront();
  await tabA.pickThing('Camera');
  await tabA.type('#entity-name', 'Camera of tab A');
  await tabA.waitText('.bar.warn', 'put the project back', 8000).catch(() => undefined);
  const bar = ((await (await tabA.find('.bar.warn', ''))?.evaluate((e) => (e as HTMLElement).innerText)) ?? '').replace(/\s+/g, ' ');
  const status = (await tabA.page.$eval('.save-status', (e) => e.textContent ?? '')).trim();
  const afterAutosave = await folderOf(tabA, twoId);
  report.check(
    A,
    "this tab's autosave does not put the deleted project back: a bar asks first (in the command layer's words), nothing is written, and the status does not say Saved",
    /put the project back in this browser's storage: it was removed from there/.test(bar) && afterAutosave === undefined && !/^Saved/.test(status),
    `bar: "${bar.slice(0, 190)}"; status: "${status}"; folder: ${JSON.stringify(afterAutosave)}`,
  );
  await tabA.press('.bar.warn button', 'Not now');
  await tabA.until(() => document.querySelector('.bar.warn') === null, 3000, 'the question to go');
  await sleep(1300);
  const afterNo = await folderOf(tabA, twoId);
  const statusNo = (await tabA.page.$eval('.save-status', (e) => e.textContent ?? '')).trim();
  report.check(
    A,
    '"Not now" keeps it out: still nothing in storage after the next autosave moment, and the bar says the work is not saved',
    afterNo === undefined && /^Not saved|^Unsaved/.test(statusNo),
    `folder: ${JSON.stringify(afterNo)}; status: "${statusNo}"`,
  );
  await tabA.pickThing('Camera');
  await tabA.type('#entity-name', 'Camera, again');
  await tabA.waitText('.bar.warn', 'put the project back', 8000);
  await tabA.press('.bar.warn button', 'Save anyway');
  await tabA.waitText('.save-status', 'Saved');
  const back = await tabA.savedUntil((p) => entityNamed(p, 'Camera, again') !== undefined, 3000);
  await tabB.page.bringToFront();
  await tabB.page.reload({ waitUntil: 'load' });
  await tabB.wait('.library');
  const listed = (await tabB.text()).includes('Two tabs');
  report.check(
    A,
    '"Save anyway" brings the project back, with the new edit, and the library lists it again',
    entityNamed(back, 'Camera, again') !== undefined && listed,
    `stored entity: ${entityNamed(back, 'Camera, again') ? 'Camera, again' : 'missing'}; the library lists it: ${listed}`,
  );
  report.check(A, 'the two-tabs run was clean', tabA.problems.length === 0 && tabB.problems.length === 0, `${clean(tabA)} / ${clean(tabB)}`);
  await ctx5.close();

  // The storage contract on the real OPFS and IndexedDB.
  const bundle = await build({
    stdin: {
      contents: `import { runStorageContract } from './contract.ts'; import { openOpfs } from './opfs.ts'; import { openIdb } from './idb.ts';
        globalThis.runContract = (kind) => runStorageContract(kind === 'opfs' ? openOpfs : openIdb);`,
      resolveDir: `${root}editor/src/storage`,
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    write: false,
    logLevel: 'error',
  });
  const script = bundle.outputFiles[0]?.text ?? '';
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': req.url === '/c.js' ? 'text/javascript' : 'text/html' });
    res.end(req.url === '/c.js' ? script : '<!doctype html><title>contract</title><script src="/c.js"></script>');
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const ctx4 = await fresh(browser);
  const page = await ctx4.newPage();
  await page.goto(`${origin}/`);
  for (const kind of ['opfs', 'idb'] as const) {
    const results = (await page.evaluate(
      (k) => (globalThis as unknown as { runContract(k: string): Promise<{ name: string; ok: boolean; detail: string }[]> }).runContract(k),
      kind,
    )) as { name: string; ok: boolean; detail: string }[];
    for (const r of results) report.check(A, `${kind === 'opfs' ? 'OPFS' : 'IndexedDB'}: ${r.name}`, r.ok, r.detail.slice(0, 160));
  }
  // OPFS text that is not valid UTF-8 is refused instead of being loaded changed.
  const refused = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle('invalid-utf8-probe', { create: true })).getDirectoryHandle('p', { create: true });
    const w = await (await dir.getFileHandle('project.json', { create: true })).createWritable();
    await w.write(new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d]));
    await w.close();
    const bytes = await (await (await dir.getFileHandle('project.json')).getFile()).arrayBuffer();
    try {
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      return 'decoded';
    } catch {
      return 'refused';
    } finally {
      await root.removeEntry('invalid-utf8-probe', { recursive: true });
    }
  });
  report.check(
    A,
    'the decoder the OPFS backend uses refuses bytes that are not UTF-8 (the page cannot silently change a file it did not write)',
    refused === 'refused',
    refused,
  );
  await ctx4.close();
  await new Promise((ok) => server.close(ok));
}

// -- flow -------------------------------------------------------------------------------------------------

async function flow(browser: Browser, base: string): Promise<void> {
  const A = 'flow';
  const context = await fresh(browser);
  const ed = await openEditor(context, base);
  await ed.wait('.library');

  for (const [template, kind, entities] of [
    ['Empty 2D game', '2d', ['Camera']],
    ['Empty 3D game', '3d', ['Camera', 'Sun']],
    ['Empty 2D + 3D game', 'hybrid', ['Camera', 'Sun', 'Hud']],
  ] as const) {
    await createEmpty(ed, `T ${kind}`, template);
    await ed.wait('.editor .workspace');
    const names = await ed.page.$$eval('.tree .row-name .name', (l) => l.map((e) => e.textContent ?? ''));
    const k = await ed.page.evaluate(() => document.querySelector('.facts dd')?.textContent);
    report.check(
      A,
      `"${template}" creates a ${kind} project that opens with its starting entities`,
      entities.every((n) => names.includes(n)) && k === { '2d': '2D', '3d': '3D', hybrid: '2D + 3D' }[kind],
      `entities: ${names.join(', ')}; kind shown: ${k}`,
    );
    await ed.press('button', '');
    await ed.wait('.library');
  }

  for (const sample of ['Coin Run', 'Star Catcher', 'Gem Garden', 'Crystal Rush']) {
    await ed.press('button', 'New project');
    await ed.wait('.dialog');
    await ed.press('.dialog button.choice', sample);
    await ed.wait('.editor .workspace');
    const count = (await ed.treeSize()).all;
    const issues = await ed.find('.bar.warn', 'problem');
    const files = await ed.page.evaluate(() =>
      [...document.querySelectorAll('.facts dt')].map((d) => `${d.textContent} ${d.nextElementSibling?.textContent}`).join(', '),
    );
    report.check(
      A,
      `the sample "${sample}" is copied, opens with no problems and has its entities and files`,
      count >= 3 && !issues,
      `${count} entities in the outline; ${files}`,
    );
    await ed.press('button', '');
    await ed.wait('.library');
  }
  const cards = await ed.page.$$eval('.card-title', (c) => c.map((e) => e.textContent));
  report.check(A, 'the library lists all seven projects, newest first', cards.length === 7 && cards[0] === 'Crystal Rush', cards.join(', '));

  // Opening by address, and an unknown address.
  await ed.openGame('Coin Run');
  await ed.wait('.editor .workspace');
  const url = ed.page.url();
  const p2 = await context.newPage();
  const ed2 = new Ed(p2);
  await p2.goto(url, { waitUntil: 'load' });
  await ed2.wait('.editor .workspace');
  report.check(
    A,
    'a project address opened directly (a bookmark, or a second tab) shows that project',
    (await ed2.find('.project-name', 'Coin Run')) !== undefined,
    url,
  );
  await p2.close();
  // An address that names no project: the open project stays open and the person is told (a toast), and from the library the library stays.
  await ed.page.evaluate(() => {
    location.hash = '#/p/p-0000000000';
  });
  await ed.wait('.toast.error');
  const staysOpen = (await ed.find('.project-name', 'Coin Run')) !== undefined && ed.page.url() === url;
  const toastText = await ed.page.$eval('.toast.error', (e) => e.textContent ?? '');
  await ed.press('button', '');
  await ed.wait('.library');
  await ed.page.evaluate(() => {
    location.hash = '#/p/p-0000000000';
  });
  await ed.wait('.bar.error');
  report.check(
    A,
    'an address that names no project says so; the open project stays open, and from the library the library stays',
    /not in this browser/.test(toastText) && staysOpen && /not in this browser/.test(await ed.text()) && ed.page.url().endsWith('#/'),
    `${toastText.slice(0, 80)}; stayed on ${url.slice(-14)}: ${staysOpen}; now ${ed.page.url().slice(-6)}`,
  );
  await ed.page.$eval('.bar.error button', (b) => (b as HTMLElement).click());

  // The browser's back button leaves the project.
  await ed.openGame('Star Catcher');
  await ed.wait('.editor .workspace');
  await ed.page.goBack();
  await ed.wait('.library');
  report.check(A, "the browser's back button returns from a project to the library", ed.page.url().endsWith('#/'), ed.page.url());

  // Deleting asks first.
  // (The library is on screen the moment the address changes, with its buttons greyed out while the project is saved and the list is read; a
  // person waits for them, and so does the check: a click on a greyed-out button does nothing.)
  const n = (await ed.page.$$('.card')).length;
  await ed.gameMenu('Star Catcher', 'Delete');
  await ed.wait('.dialog[role=alertdialog]');
  await ed.until(() => document.activeElement?.textContent === 'Cancel', 3000, 'the focus on Cancel').catch(() => undefined);
  const focused = await ed.page.evaluate(() => document.activeElement?.textContent);
  await ed.press('.dialog button', 'Cancel');
  const afterCancel = (await ed.page.$$('.card')).length;
  await ed.gameMenu('Star Catcher', 'Delete');
  await ed.press('.dialog button.danger', 'Delete');
  await ed.until(() => document.querySelectorAll('.card').length === 6, 5000, 'the card to go');
  report.check(
    A,
    'deleting asks first (the safe button has the focus), Cancel keeps the project and Delete removes it',
    focused === 'Cancel' && afterCancel === n && !(await ed.find('.card', 'Star Catcher')),
    `focus on "${focused}"; ${n} → ${afterCancel} → ${(await ed.page.$$('.card')).length}`,
  );
  // A dialog holds the keyboard: Tab goes round inside it (also after a click on the backdrop took the focus away), the page behind is out of reach,
  // and when it closes the focus goes back to the button that opened it.
  await ed.press('button', 'New project');
  await ed.wait('.dialog[role=dialog]');
  const inDialog = (): Promise<boolean> => ed.page.evaluate(() => document.activeElement?.closest('.dialog') != null);
  const outside: string[] = [];
  const visited = new Set<string>();
  for (const [key, shift] of [
    ['Tab', false],
    ['Tab', true],
  ] as const) {
    for (let i = 0; i < 16; i++) {
      if (shift) await ed.page.keyboard.down('Shift');
      await ed.page.keyboard.press(key);
      if (shift) await ed.page.keyboard.up('Shift');
      if (!(await inDialog())) outside.push(`${shift ? 'Shift+' : ''}Tab ${i + 1}`);
      visited.add(await ed.page.evaluate(() => `${document.activeElement?.tagName}:${(document.activeElement?.textContent ?? '').slice(0, 12)}`));
    }
  }
  await ed.page.mouse.click(4, 4);
  const lostByClick = !(await inDialog());
  await ed.page.keyboard.press('Tab');
  const backIn = await inDialog();
  const behindNew = await pageBehindIsOutOfReach(ed);
  await ed.page.keyboard.press('Escape');
  await ed.until(() => document.querySelector('.dialog') === null, 3000, 'the dialog to close');
  const afterClose = await ed.page.evaluate(() => ({
    inert: document.querySelectorAll('[inert]').length,
    focus: (document.activeElement?.textContent ?? '').trim().slice(0, 20),
  }));
  report.check(
    A,
    'a dialog holds the keyboard: 32 presses of Tab and Shift+Tab never leave it, a click on the backdrop and then Tab comes back into it, the page behind is out of reach, and closing it gives the focus back to the button that opened it',
    outside.length === 0 && visited.size >= 5 && lostByClick && backIn && behindNew && afterClose.inert === 0 && afterClose.focus === 'New project',
    `left the dialog at: ${outside.join(', ') || 'never'}; ${visited.size} different controls reached; focus lost by the click: ${lostByClick}, back by Tab: ${backIn}; page behind inert: ${behindNew}; after Escape: ${afterClose.inert} inert, focus on "${afterClose.focus}"`,
  );
  report.check(A, 'the flow run was clean', ed.problems.length === 0, clean(ed));
  await context.close();
}

// -- edit -------------------------------------------------------------------------------------------------

async function edit(browser: Browser, base: string): Promise<void> {
  const A = 'edit';
  const context = await fresh(browser);
  const ed = await openEditor(context, base);
  // A page that is closing while it has unsaved work asks the person; this program says "leave" (it waits for the save first, and checks it).
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await createEmpty(ed, 'Edit 2D', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  await ed.waitText('.save-status', 'Saved');
  const names = (): Promise<string[]> => ed.page.$$eval('.tree .row-name .name', (l) => l.map((e) => e.textContent ?? ''));
  const selectedName = (): Promise<string> =>
    ed.page.evaluate(() => document.querySelector('.tree [role=treeitem][aria-selected=true] .name')?.textContent ?? '');
  const field = (id: string): string => `[id="${id}"]`;
  const fieldValue = (selector: string): Promise<string> => ed.page.$eval(selector, (e) => (e as HTMLInputElement).value);
  const toastText = (): Promise<string> => ed.page.$$eval('.toast', (l) => l.map((e) => e.textContent ?? '').join(' | '));

  // The project, with nothing selected.
  await ed.type('#project-name-field', 'Edited Game');
  let saved = await ed.savedUntil((p) => p.name === 'Edited Game');
  report.check(
    A,
    'with nothing selected the inspector edits the project: a new name is shown on top and is stored',
    saved?.name === 'Edited Game' && (await ed.find('.project-name', 'Edited Game')) !== undefined,
    `stored name: ${saved?.name}`,
  );

  // A colour is typed as #rrggbb or #rrggbbaa. The field refuses anything else itself, in its own words and before the command layer is asked
  // (the command layer would refuse it too, so the words are what shows that the field did).
  const clear = (p: unknown): unknown => (p as { scenes?: { environment?: { clearColor?: unknown } }[] } | undefined)?.scenes?.[0]?.environment?.clearColor;
  const clearField = '[id="f-environment.clearColor-hex"]';
  const clearBefore = clear(saved);
  await ed.type(clearField, 'zzz');
  await ed.waitText('.toast', 'is not allowed here', 5000).catch(() => undefined);
  const refusedWords = await toastText();
  await sleep(1300);
  const clearAfterRefusal = clear(await ed.saved());
  await ed.type(clearField, '#FF8800');
  const coloured = await ed.savedUntil((p) => clear(p) === '#ff8800');
  report.check(
    A,
    'a colour field refuses "zzz" in its own words (a colour looks like #rrggbb or #rrggbbaa) with nothing stored, and takes "#FF8800" and stores it as "#ff8800"',
    /"zzz" is not allowed here \(a colour looks like #rrggbb or #rrggbbaa\)/.test(refusedWords) &&
      clearAfterRefusal === clearBefore &&
      clear(coloured) === '#ff8800',
    `message: "${refusedWords.slice(0, 110)}"; the clear colour was ${JSON.stringify(clearBefore)}, after "zzz" ${JSON.stringify(clearAfterRefusal)}, after "#FF8800" ${JSON.stringify(clear(coloured))}`,
  );
  await ed.page.evaluate(() => {
    for (const b of document.querySelectorAll<HTMLButtonElement>('.toast button[aria-label="Dismiss"]')) b.click();
  });

  // Adding an entity.
  await ed.click('button[aria-label="Add a thing"]');
  await ed.wait('.palette-row');
  const presetNames = await ed.page.$$eval('.palette-row .name', (l) => l.map((e) => e.textContent ?? ''));
  await ed.press('.palette-row', 'Empty 2D entity');
  await ed.waitText('.tree .row-name', 'Entity');
  report.check(
    A,
    'Add offers what fits a 2D project (no meshes, no sun) and a new entity appears selected, with its Transform2D in the inspector',
    presetNames.join() ===
      'Hero seen from the side,Hero seen from above,Sprite,Tile map,Background layer,Text,Dialogue screen,Dialogue box,Empty 2D entity,Solid block,Trigger zone,Save point,Lamp,Fire,Smoke,Sparks,Magic,Dust,Snow,Rain,Leaves' &&
      (await selectedName()) === 'Entity' &&
      (await ed.find('.comp-title', 'Transform2D')) !== undefined,
    `menu: ${presetNames.join(', ')}; selected: ${await selectedName()}`,
  );

  // Rename it.
  await ed.type('#entity-name', 'Hero');
  saved = await ed.savedUntil((p) => entityNamed(p, 'Hero') !== undefined);
  report.check(
    A,
    'renaming in the inspector renames it in the tree and in the stored project',
    (await names()).includes('Hero') && entityNamed(saved, 'Hero') !== undefined,
    `tree: ${(await names()).join(', ')}`,
  );

  // Fields: numbers, an angle shown in degrees, and a value put back to its default.
  const x = 'input[aria-label="Position x"]';
  const startX = await fieldValue(x);
  await ed.type(x, '64');
  await ed.type('input[aria-label="Position y"]', '100.5');
  saved = await ed.savedUntil((p) => JSON.stringify(componentOf(p, 'Hero', 'Transform2D')?.position) === '[64,100.5]');
  report.check(
    A,
    'typing numbers into the Position fields changes the entity (two edits, stored as [64, 100.5])',
    JSON.stringify(componentOf(saved, 'Hero', 'Transform2D')?.position) === '[64,100.5]',
    `stored: ${JSON.stringify(componentOf(saved, 'Hero', 'Transform2D'))}; the field showed ${startX} before`,
  );
  await ed.type(field('f-Transform2D.rotation'), '90');
  saved = await ed.savedUntil((p) => typeof componentOf(p, 'Hero', 'Transform2D')?.rotation === 'number');
  const rot = componentOf(saved, 'Hero', 'Transform2D')?.rotation;
  report.check(
    A,
    'an angle is typed in degrees and stored in radians (90 becomes about 1.5708)',
    typeof rot === 'number' && Math.abs(rot - Math.PI / 2) < 1e-5,
    `stored rotation: ${rot}`,
  );
  await ed.type('input[aria-label="Scale x"]', '2');
  await ed.press('button[aria-label^="Reset Scale"]', '');
  saved = await ed.savedUntil((p) => componentOf(p, 'Hero', 'Transform2D')?.scale === undefined);
  report.check(
    A,
    'the reset button puts a value back to its default (the stored value is removed, not set to a copy of the default)',
    componentOf(saved, 'Hero', 'Transform2D')?.scale === undefined && JSON.stringify(componentOf(saved, 'Hero', 'Transform2D')?.position) === '[64,100.5]',
    `stored: ${JSON.stringify(componentOf(saved, 'Hero', 'Transform2D'))}`,
  );

  // A value the project does not allow is refused, with the reason, and nothing changes.
  await ed.page.click('.add-component > button');
  await ed.press('.menu button.choice', 'Collider2D');
  await ed.wait(field('f-Collider2D.shape'));
  const size = field('f-Collider2D.size');
  const sizeBefore = await fieldValue(size);
  await ed.type(size, '0');
  await ed.wait('.toast.error');
  const refusal = await toastText();
  await sleep(200);
  report.check(
    A,
    'a size below the least the project allows is refused with the reason, the field shows the old value again, and nothing is stored',
    /at least 0\.01/.test(refusal) && (await fieldValue(size)) === sizeBefore,
    `message: ${refusal.slice(0, 80)}; field "${await fieldValue(size)}" (was "${sizeBefore}")`,
  );

  // A component with a shape that changes what fields exist.
  await ed.page.select(field('f-Collider2D.shape'), 'circle');
  saved = await ed.savedUntil((p) => componentOf(p, 'Hero', 'Collider2D')?.shape === 'circle');
  const circle = componentOf(saved, 'Hero', 'Collider2D');
  report.check(
    A,
    'choosing a circle shape trades size for radius in one change, and the form shows Radius instead of Size',
    circle?.shape === 'circle' &&
      typeof circle.radius === 'number' &&
      circle.size === undefined &&
      (await ed.page.$(field('f-Collider2D.radius'))) !== null &&
      (await ed.page.$(size)) === null,
    `stored: ${JSON.stringify(circle)}`,
  );
  await ed.page.click(field('f-Collider2D.trigger'));
  saved = await ed.savedUntil((p) => componentOf(p, 'Hero', 'Collider2D')?.trigger === true);
  report.check(
    A,
    'a switch turns a flag on (Trigger) and the stored component has it',
    componentOf(saved, 'Hero', 'Collider2D')?.trigger === true &&
      (await ed.page.$eval(field('f-Collider2D.trigger'), (e) => e.getAttribute('aria-checked'))) === 'true',
    `stored: ${JSON.stringify(componentOf(saved, 'Hero', 'Collider2D'))}`,
  );

  // Tags (a list of words) and a colour-free component.
  await ed.page.click('.add-component > button');
  await ed.press('.menu button.choice', 'Tags');
  await ed.type(field('f-Tags'), 'player');
  await ed.type(field('f-Tags'), 'hero');
  saved = await ed.savedUntil((p) => JSON.stringify(componentOf(p, 'Hero', 'Tags') ?? entityNamed(p, 'Hero')?.components.Tags) === '["player","hero"]');
  report.check(
    A,
    'Add component → Tags, then typing two words stores the list ["player", "hero"]',
    JSON.stringify(entityNamed(saved, 'Hero')?.components.Tags) === '["player","hero"]',
    `stored: ${JSON.stringify(entityNamed(saved, 'Hero')?.components.Tags)}`,
  );
  const addable = await (async () => {
    await ed.page.click('.add-component > button');
    const l = await ed.page.$$eval('.add-component .menu button.choice strong', (e) => e.map((x) => x.textContent ?? ''));
    await ed.page.click('.add-component > button');
    return l;
  })();
  report.check(
    A,
    'the Add component list holds what a 2D entity can still take, a lamp and particles too, and never a 3D component or one it has',
    !addable.some((n) => /3D|Mesh/.test(n)) &&
      !addable.includes('Transform2D') &&
      !addable.includes('Collider2D') &&
      ['SpriteRenderer', 'Light', 'ParticleEmitter'].every((n) => addable.includes(n)),
    addable.join(', '),
  );

  // Undo and redo, by button and by keyboard; the field shows what the project says after each.
  const undoButton = 'button[aria-label^="Undo"]';
  await ed.press(undoButton, '');
  saved = await ed.savedUntil((p) => JSON.stringify(entityNamed(p, 'Hero')?.components.Tags) === '["player"]');
  const oneTag = JSON.stringify(entityNamed(saved, 'Hero')?.components.Tags);
  await ed.press(undoButton, '');
  await ed.press(undoButton, '');
  saved = await ed.savedUntil((p) => entityNamed(p, 'Hero')?.components.Tags === undefined);
  report.check(
    A,
    'the Undo button takes back one change at a time: the second tag, the first tag, then the Tags component itself',
    oneTag === '["player"]' && entityNamed(saved, 'Hero')?.components.Tags === undefined && componentOf(saved, 'Hero', 'Collider2D')?.trigger === true,
    `after one Undo: ${oneTag}; after three: ${JSON.stringify(entityNamed(saved, 'Hero')?.components.Tags)}`,
  );
  await ed.page.click('.save-status');
  await ed.ctrl('z');
  await ed.ctrl('z');
  saved = await ed.savedUntil((p) => componentOf(p, 'Hero', 'Collider2D')?.shape === 'rect');
  report.check(
    A,
    'Ctrl+Z undoes by keyboard (the trigger switch, then the circle shape) and the form shows the project again',
    componentOf(saved, 'Hero', 'Collider2D')?.shape === 'rect' &&
      componentOf(saved, 'Hero', 'Collider2D')?.trigger === undefined &&
      (await ed.page.$(size)) !== null,
    `stored: ${JSON.stringify(componentOf(saved, 'Hero', 'Collider2D'))}`,
  );
  await ed.ctrl('z', true);
  await ed.ctrl('y');
  saved = await ed.savedUntil((p) => componentOf(p, 'Hero', 'Collider2D')?.trigger === true);
  report.check(
    A,
    'Ctrl+Shift+Z and Ctrl+Y redo (the circle, then the trigger)',
    componentOf(saved, 'Hero', 'Collider2D')?.shape === 'circle' && componentOf(saved, 'Hero', 'Collider2D')?.trigger === true,
    `stored: ${JSON.stringify(componentOf(saved, 'Hero', 'Collider2D'))}`,
  );
  // Inside a text field Ctrl+Z belongs to the field and must not undo the project.
  const depthBefore = await ed.page.$eval(undoButton, (b) => b.getAttribute('aria-label'));
  await ed.page.click('#entity-name');
  await ed.ctrl('z');
  const depthAfter = await ed.page.$eval(undoButton, (b) => b.getAttribute('aria-label'));
  report.check(A, 'Ctrl+Z in a text field is left to the field and does not undo the project', depthBefore === depthAfter, `${depthBefore} → ${depthAfter}`);
  await ed.page.click('.save-status');

  await ed.page.click('.save-status');

  // Duplicate, move under a parent, fold, delete, and undo the delete from the message.
  await ed.thingMenu('Duplicate');
  await ed.waitText('.tree .row-name', 'Hero copy');
  report.check(
    A,
    'Duplicate makes "Hero copy", selected, with the same components',
    (await selectedName()) === 'Hero copy',
    `tree: ${(await names()).join(', ')}`,
  );
  await ed.page.select(
    '#entity-parent',
    (await ed.page.$$eval('#entity-parent option', (o) => o.find((x) => /^Hero \(/.test(x.textContent ?? ''))?.getAttribute('value') ?? '')) as string,
  );
  await ed.until(() => document.querySelector('.tree .fold') !== null, 5000, 'the fold button');
  const nested = await ed.page.evaluate(() =>
    [...document.querySelectorAll('.tree [role=treeitem]')].map((e) => `${e.getAttribute('aria-level')}:${e.querySelector('.name')?.textContent}`),
  );
  report.check(A, 'choosing a parent in the inspector nests the entity in the tree one level down', nested.includes('2:Hero copy'), nested.join(', '));
  await ed.page.click('.tree .fold');
  await sleep(100);
  const folded = await names();
  await ed.page.click('.tree .fold');
  await sleep(100);
  report.check(
    A,
    'the fold button hides and shows what is below an entity',
    !folded.includes('Hero copy') && (await names()).includes('Hero copy'),
    `folded: ${folded.join(', ')}`,
  );
  await ed.pickThing('Hero copy');
  await ed.thingMenu('Delete');
  await ed.waitText('.toast', 'Deleted Hero copy');
  const gone = !(await names()).includes('Hero copy');
  await ed.press('.toast button', 'Undo');
  await ed.waitText('.tree .row-name', 'Hero copy');
  report.check(
    A,
    'Delete removes the entity at once and says so with an Undo button that brings it back',
    gone && (await names()).includes('Hero copy'),
    `after delete: ${gone ? 'gone' : 'still there'}; after Undo: ${(await names()).join(', ')}`,
  );

  // Keyboard in the tree.
  await ed.pickThing('Camera');
  await ed.page.keyboard.press('ArrowDown');
  const afterDown = await selectedName();
  await ed.page.keyboard.press('End');
  const afterEnd = await selectedName();
  await ed.page.keyboard.press('Home');
  const afterHome = await selectedName();
  await ed.page.keyboard.press('ArrowDown');
  await ed.page.keyboard.press('Delete');
  await ed.until(() => !document.body.innerText.includes('Hero copy') || true, 500).catch(() => undefined);
  await sleep(150);
  report.check(
    A,
    'the tree answers the arrow keys, Home and End, and Delete removes the selected entity',
    afterDown === 'Hero' && afterEnd === 'Hero copy' && afterHome === 'Camera' && !(await names()).includes('Hero'),
    `Down: ${afterDown}; End: ${afterEnd}; Home: ${afterHome}; tree now: ${(await names()).join(', ')}`,
  );
  await ed.ctrl('z');
  await ed.waitText('.tree .row-name', 'Hero');

  // A second scene, and the question the command layer asks before one is deleted.
  await ed.page.click('button[aria-label="Scene options"]');
  await ed.press('.menu button', 'New scene');
  await ed.wait('.dialog input[type=text]');
  await ed.until(() => document.activeElement?.closest('.dialog') !== null, 3000, 'the focus in the dialog');
  await ed.page.keyboard.type('Level B');
  await ed.page.keyboard.press('Enter');
  await ed.until(
    () => document.querySelector<HTMLSelectElement>('select[aria-label=Scene]')?.selectedOptions[0]?.textContent?.startsWith('Level B') === true,
    5000,
    'the new scene',
  );
  await ed.addThing('Solid block');
  await ed.waitText('.tree .row-name', 'Block');
  await ed.page.click('button[aria-label="Scene options"]');
  await ed.press('.menu button', 'Delete this scene');
  await ed.wait('.dialog[role=alertdialog]');
  const question = await ed.page.$eval('.dialog[role=alertdialog] p', (e) => e.textContent ?? '');
  // The focus is set as the dialog is drawn; the wait only covers the browser's own timing, and what is read afterwards is what the person has.
  await ed.until(() => document.activeElement?.textContent === 'Cancel', 3000, 'the focus on Cancel').catch(() => undefined);
  const focused = await ed.page.evaluate(() => document.activeElement?.textContent);
  const behind = await pageBehindIsOutOfReach(ed);
  await ed.press('.dialog button', 'Cancel');
  await sleep(150);
  const stillThere = (await ed.page.$$eval('select[aria-label=Scene] option', (o) => o.map((x) => x.textContent ?? ''))).some((t) => t.startsWith('Level B'));
  await ed.page.click('button[aria-label="Scene options"]');
  await ed.press('.menu button', 'Delete this scene');
  await ed.wait('.dialog[role=alertdialog]');
  await ed.press('.dialog button.danger', 'Go ahead');
  await ed.waitText('.toast', 'Scene deleted');
  const afterDelete = (await ed.page.$$eval('select[aria-label=Scene] option', (o) => o.map((x) => x.textContent ?? ''))).join();
  report.check(
    A,
    'deleting a scene asks first, in the command layer’s words, with Cancel focused and the page behind out of reach; Cancel keeps it and "Go ahead" deletes it, and the editor shows the other scene',
    /delete scene/i.test(question) && focused === 'Cancel' && behind && stillThere && !/Level B/.test(afterDelete) && (await names()).includes('Hero'),
    `question: "${question}"; focus: ${focused}; page behind inert: ${behind}; scenes afterwards: ${afterDelete}`,
  );

  // Saving: Ctrl+S does not wait for the autosave, and a reload shows the same project.
  await ed.pickThing('Hero');
  await ed.type('#entity-name', 'Hero Prime');
  const waiting = (await ed.page.$eval('.save-status', (e) => e.textContent ?? '')).trim();
  await ed.page.click('.save-status');
  const t0 = Date.now();
  await ed.ctrl('s');
  saved = await ed.savedUntil((p) => entityNamed(p, 'Hero Prime') !== undefined, 700);
  report.check(
    A,
    'Ctrl+S saves at once (the stored project has the change well before the one second autosave would run)',
    entityNamed(saved, 'Hero Prime') !== undefined && Date.now() - t0 < 900,
    `${Date.now() - t0} ms`,
  );
  await ed.waitText('.save-status', 'Saved');
  const doneStatus = (await ed.page.$eval('.save-status', (e) => e.textContent ?? '')).trim();
  report.check(
    A,
    'the bar tells the truth about saving: right after a change it says "Unsaved changes" (not "Saved"), and once the change is stored it says "Saved" with the time',
    waiting === 'Unsaved changes' && /^Saved \d/.test(doneStatus),
    `after the rename: "${waiting}"; after Ctrl+S: "${doneStatus}"`,
  );
  const before = JSON.stringify(await ed.saved());
  const treeBefore = (await names()).join();
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.waitText('.tree .row-name', 'Hero Prime');
  report.check(
    A,
    'after a reload the project is as it was: the same tree, and the stored project is unchanged by opening it',
    (await names()).join() === treeBefore && JSON.stringify(await ed.saved()) === before && (await ed.find('.project-name', 'Edited Game')) !== undefined,
    `tree: ${(await names()).join(', ')}`,
  );
  const csp = await ed.violations();
  report.check(
    A,
    'the edit run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && csp.length === 0,
    `${clean(ed)}; policy violations: ${csp.length}`,
  );
  await context.close();
}

// -- phone ------------------------------------------------------------------------------------------------

async function phone(browser: Browser, base: string): Promise<void> {
  const A = 'phone';
  for (const [label, viewport] of [
    ['390x844', PHONE],
    ['360x640', SMALL_PHONE],
  ] as const) {
    const context = await fresh(browser);
    const ed = await openEditor(context, base, { viewport });
    await ed.wait('.library');
    const small = async (): Promise<string[]> =>
      ed.page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [role=button]')]
          .filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed')
          .map((e) => ({ e, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && r.height > 0 && (r.width < 43.5 || r.height < 43.5))
          .map(
            ({ e, r }) =>
              `${e.tagName.toLowerCase()}${e.className ? `.${e.className}` : ''} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 20)}" ${r.width.toFixed(0)}x${r.height.toFixed(0)}`,
          ),
      );
    const tooSmall: string[] = [];
    tooSmall.push(...(await small()));
    await ed.press('button', 'New project');
    await ed.wait('.dialog');
    tooSmall.push(...(await small()));
    await ed.press('.dialog button.choice', 'Coin Run');
    await ed.wait('.editor .workspace');
    await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 20_000 });
    tooSmall.push(...(await small()));
    // The viewport's tool strip and its View menu.
    await ed.page.click('.vp-zoom');
    tooSmall.push(...(await small()));
    const stripFits = await ed.page.evaluate(() =>
      [...document.querySelectorAll('.vp-bar button, .vp-menu button')].every((b) => {
        // A menu that is longer than the room under it scrolls.
        b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect();
        return r.left >= -0.5 && r.right <= document.documentElement.clientWidth + 0.5 && r.bottom <= innerHeight;
      }),
    );
    await ed.page.click('.vp-zoom');
    report.check(A, `${label}: the viewport's tool strip and its View menu fit inside the screen`, stripFits, `fits: ${stripFits}`);
    await ed.list();
    await ed.wait('.sheet');
    tooSmall.push(...(await small()));
    // The menus of the scene panel, then the inspector with nothing selected (the project, the scene, the game settings).
    await ed.click('button[aria-label="Add a thing"]');
    await ed.wait('.palette');
    tooSmall.push(...(await small()));
    await ed.click('.palette .key');
    await ed.page.click('button[aria-label="Scene options"]');
    tooSmall.push(...(await small()));
    await ed.page.click('button[aria-label="Scene options"]');
    await (await ed.wait('.sheet .panel-head button[aria-label^="Close"]')).click();
    await ed.side();
    await ed.wait('.comp');
    tooSmall.push(...(await small()));
    // An entity with many components (the player), its inspector and the list of what can be added.
    await (await ed.wait('.sheet .panel-head button[aria-label^="Close"]')).click();
    await ed.list();
    await ed.pickThing('Player');
    await (await ed.wait('.sheet .panel-head button[aria-label^="Close"]')).click();
    await ed.side();
    await ed.wait('#entity-name');
    tooSmall.push(...(await small()));
    await ed.page.click('.add-component > button');
    tooSmall.push(...(await small()));
    const overflow = await ed.page.evaluate(() => ({ w: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    const sheet = await ed.page.evaluate(() => {
      const r = document.querySelector('.sheet')?.getBoundingClientRect();
      return r ? { top: r.top, bottom: r.bottom, h: innerHeight } : undefined;
    });
    report.check(
      A,
      `${label}: every button, field, switch and link is at least 44 x 44 CSS pixels (library, dialog, editor, the scene and inspector sheets with their menus)`,
      tooSmall.length === 0,
      tooSmall.join('; ') || 'none smaller',
    );
    report.check(
      A,
      `${label}: the page does not scroll sideways, and the sheet leaves part of the viewport visible`,
      overflow.w <= overflow.c && sheet !== undefined && sheet.top > 100 && sheet.bottom <= sheet.h,
      `scrollWidth ${overflow.w}, clientWidth ${overflow.c}; sheet ${JSON.stringify(sheet)}`,
    );
    report.check(A, `${label}: the run was clean`, ed.problems.length === 0, clean(ed));
    await context.close();
  }
}

// -- viewport ---------------------------------------------------------------------------------------------

const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;
/** The colour of what is chosen (`INK.ice`). */
const ACCENT = [143, 184, 255];

/** The parity (even or odd) of the places where colours change along the rows and columns of a box: a picture drawn at a whole zoom changes only at the edges of its blocks. */
function changeParities(shot: Pixels, x0: number, y0: number, w: number, h: number): { edges: number; parities: number } {
  const seen = new Set<number>();
  let edges = 0;
  for (let j = 0; j < h; j++) {
    for (let i = 1; i < w; i++) {
      const a = shot.at(x0 + i - 1, y0 + j);
      const b = shot.at(x0 + i, y0 + j);
      if (a.some((v, k) => Math.abs(v - (b[k] as number)) > 6)) {
        edges++;
        seen.add(i % 2);
      }
    }
  }
  for (let i = 0; i < w; i++) {
    for (let j = 1; j < h; j++) {
      const a = shot.at(x0 + i, y0 + j - 1);
      const b = shot.at(x0 + i, y0 + j);
      if (a.some((v, k) => Math.abs(v - (b[k] as number)) > 6)) {
        edges++;
        seen.add(2 + (j % 2));
      }
    }
  }
  return { edges, parities: seen.size };
}

async function viewport(browser: Browser, base: string): Promise<void> {
  const A = 'viewport';
  const context = await fresh(browser);
  const ed = await openEditor(context, base);
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Coin Run');
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 20_000 });
  await ed.frames(3);
  const { mouse, keyboard } = ed.page;

  const selected = (): Promise<string> => ed.page.evaluate(() => document.querySelector('.tree [role=treeitem][aria-selected=true] .name')?.textContent ?? '');
  /** The same, once there is one: the tree shows it a moment after the press (or nothing, after three seconds). */
  const nowSelected = async (): Promise<string> => {
    for (const end = Date.now() + 3000; Date.now() < end; await sleep(30)) if (await selected()) break;
    return selected();
  };
  const field = (label: string): Promise<number> => ed.page.$eval(`input[aria-label="${label}"]`, (e) => Number((e as HTMLInputElement).value));
  const position = async (): Promise<[number, number]> => [await field('Position x'), await field('Position y')];
  const undoLabel = (): Promise<string> => ed.page.$eval('button[aria-label^="Undo"]', (e) => e.getAttribute('aria-label') ?? '');
  const gesture = (): Promise<string> => ed.page.$eval('.vp-area', (e) => (e as HTMLElement).dataset.gesture ?? '');
  /** The entity's position as the inspector shows it once it is `x`, `y` (or after three seconds, whatever it shows then). */
  const positionIs = async (x: number, y: number): Promise<[number, number]> => {
    const end = Date.now() + 3000;
    let p = await position();
    while ((p[0] !== x || p[1] !== y) && Date.now() < end) {
      await sleep(40);
      p = await position();
    }
    return p;
  };
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }, o: { button?: 'left' | 'middle'; keep?: boolean } = {}): Promise<void> => {
    const b = o.button ? { button: o.button } : {};
    await mouse.move(from.x, from.y);
    await mouse.down(b);
    await mouse.move(from.x + (to.x - from.x) * 0.25, from.y + (to.y - from.y) * 0.25);
    await mouse.move(to.x, to.y, { steps: 6 });
    if (o.keep) return;
    await mouse.up(b);
    await ed.frames(2);
  };
  const clickOn = async (wx: number, wy: number): Promise<void> => {
    const p = await ed.vpPoint(wx, wy);
    await mouse.click(p.x, p.y);
    await ed.frames(2);
  };
  const press = async (label: string): Promise<void> => {
    await ed.page.click(`button[aria-label="${label}"]`);
    await ed.frames(2);
  };
  const undo = async (): Promise<void> => {
    await ed.page.click('button[aria-label^="Undo"]');
    await ed.frames(2);
  };
  /** Puts the keyboard in the viewport, as a click on it does for a person. */
  const focusView = (): Promise<void> => ed.page.focus('.vp-area');

  // -- the picture ----------------------------------------------------------------------------------------
  let g = await ed.vp();
  const frame = { cx: 160, cy: 112, zoom: 1, vw: 320, vh: 224 };
  const want = fitCrisp(frameRect(frame), { width: g.width, height: g.height });
  report.check(
    A,
    "the viewport opens on the game's own view: the game's picture as large as fits, at a whole zoom, with the first picture drawn",
    near(g.cx, want.cx) && near(g.cy, want.cy) && near(g.zoom, want.zoom) && Number.isInteger(g.zoom) && (await ed.drawn()) >= 1,
    `view ${g.cx},${g.cy} at ${g.zoom}x in ${g.width}x${g.height}; expected ${want.cx},${want.cy} at ${want.zoom}x; ${await ed.drawn()} picture(s) drawn`,
  );

  const lineAt = (): Promise<number[][]> => ed.overlayAt([[(192 - g.cx) * g.zoom + g.width / 2, g.height / 3]]);
  const gridOn = (await lineAt())[0]?.[3] ?? 0;
  await press('Grid');
  const gridOff = (await lineAt())[0]?.[3] ?? 0;
  report.check(
    A,
    'the Grid button shows and hides the grid (a grid line at x = 192 is on the overlay, then not)',
    gridOn > 10 && gridOff === 0,
    `alpha of the line pixel: ${gridOn} on, ${gridOff} off`,
  );

  g = await ed.vp();
  const shot = await ed.pixels({ x: g.left, y: g.top, width: g.width, height: g.height });
  const px = (wx: number, wy: number): [number, number] => [(wx - g.cx) * g.zoom + g.width / 2, (wy - g.cy) * g.zoom + g.height / 2];
  const SKY = [0x5c, 0x94, 0xfc];
  const inside = shot.at(...px(205, 45));
  const outside = shot.at(...px(205, -20));
  const dimmed = [49, 77, 133];
  const [bx, by] = px(32, 160);
  const [ex, ey] = px(200, 50);
  const [hx, hy] = px(8, 6);
  const playerPixels = shot.countOther(bx, by, 32 * g.zoom, 32 * g.zoom, SKY);
  const emptyPixels = shot.countOther(ex, ey, 30 * g.zoom, 30 * g.zoom, SKY);
  const hudPixels = shot.countOther(hx, hy, 16 * g.zoom, 16 * g.zoom, SKY);
  report.check(
    A,
    "the picture is the engine's own: the sky inside the game view is the scene's clear colour, outside it is the same colour dimmed, and sprites are drawn (the player, the HUD coin) where empty sky has none",
    inside.every((v, k) => Math.abs(v - (SKY[k] as number)) <= 2) &&
      outside.every((v, k) => Math.abs(v - (dimmed[k] as number)) <= 4) &&
      playerPixels > 100 &&
      hudPixels > 40 &&
      emptyPixels === 0,
    `sky inside ${inside}, outside ${outside}; player box ${playerPixels} px of sprite, HUD coin box ${hudPixels}, empty sky box ${emptyPixels}`,
  );
  const parity = changeParities(shot, Math.round(bx), Math.round(by), 32 * g.zoom, 32 * g.zoom);
  report.check(
    A,
    `at ${g.zoom}x the pixels of the game are whole blocks (every colour change in the player's box is on the same grid of ${g.zoom} device pixels)`,
    g.zoom >= 2 ? parity.edges > 30 && parity.parities <= 2 : parity.edges > 30,
    `${parity.edges} colour changes, ${parity.parities} distinct alignments (2 means one for rows, one for columns)`,
  );

  // -- selecting ------------------------------------------------------------------------------------------
  await clickOn(144, 176);
  const first = await nowSelected();
  g = await ed.vp();
  const topEdge = (144 - g.cx) * g.zoom + g.width / 2;
  const topEdgeY = (168 - g.cy) * g.zoom + g.height / 2;
  const samples = await ed.overlayAt([
    [topEdge, topEdgeY - 1],
    [topEdge, topEdgeY],
    [topEdge, topEdgeY + 1],
  ]);
  const best = samples.reduce((a, b) => ((b[3] as number) > (a[3] as number) ? b : a)) as number[];
  report.check(
    A,
    'a click on a coin selects it (the tree and the inspector show it), and its outline is drawn in the accent colour on the overlay',
    first === 'Coin 1' && best[3] !== undefined && best[3] >= 120 && ACCENT.every((v, k) => Math.abs((best[k] as number) - v) <= 3),
    `selected: ${first}; outline pixel rgba(${best.join(',')})`,
  );
  await clickOn(144, 176);
  const passed = await selected();
  await clickOn(205, 45);
  const none = await selected();
  report.check(
    A,
    'clicking the selected entity again passes the selection to the one below it, and a click on empty sky selects nothing',
    passed !== 'Coin 1' && passed !== '' && none === '',
    `after the second click: "${passed}"; after clicking the sky: "${none}"`,
  );
  await clickOn(144, 176);

  // -- moving ---------------------------------------------------------------------------------------------
  const start = await position();
  const labelBefore = await undoLabel();
  g = await ed.vp();
  const from = await ed.vpPoint(144, 176);
  await drag(from, { x: from.x + 40 * g.zoom, y: from.y + 24 * g.zoom }, { keep: true });
  const midway = await position();
  const labelMid = await undoLabel();
  const mid = await gesture();
  await mouse.up();
  await ed.frames(2);
  const moved = await positionIs(start[0] + 40, start[1] + 24);
  const labelAfter = await undoLabel();
  await undo();
  const restored = await positionIs(start[0], start[1]);
  report.check(
    A,
    'dragging a coin moves it by exactly the distance dragged; nothing is sent while the pointer is down, and one Undo puts it back',
    mid === 'drag' &&
      midway.join() === start.join() &&
      labelMid === labelBefore &&
      moved.join() === [start[0] + 40, start[1] + 24].join() &&
      /Transform2D/.test(labelAfter) &&
      restored.join() === start.join(),
    `from ${start} by (40, 24): ${moved}; while dragging the inspector still said ${midway} (gesture ${mid}); one Undo: ${restored}; undo label: ${labelAfter}`,
  );

  // The arrows of the Move tool keep one direction.
  const o = await ed.vpPoint(...start);
  await drag({ x: o.x + 64, y: o.y }, { x: o.x + 64 + 20 * g.zoom, y: o.y + 30 * g.zoom });
  const axis = await positionIs(start[0] + 20, start[1]);
  report.check(
    A,
    "the Move tool's x arrow moves along x only, however the pointer wanders",
    axis.join() === [start[0] + 20, start[1]].join(),
    `from ${start}: ${axis} (dragged 20 units right and 30 down)`,
  );
  await undo();
  await positionIs(start[0], start[1]);

  // Snapping: on, to the grid; Shift turns it off for one drag.
  await press('Snap to the grid');
  g = await ed.vp();
  const step = gridStepFor(g.zoom);
  const snapTo = (v: number): number => Math.round(v / step) * step;
  const p1 = await ed.vpPoint(...start);
  await drag(p1, { x: p1.x + 13 * g.zoom, y: p1.y + 9 * g.zoom });
  const snapped = await positionIs(snapTo(start[0] + 13), snapTo(start[1] + 9));
  await undo();
  await positionIs(start[0], start[1]);
  await keyboard.down('Shift');
  await drag(p1, { x: p1.x + 13 * g.zoom, y: p1.y + 9 * g.zoom });
  await keyboard.up('Shift');
  const free = await positionIs(start[0] + 13, start[1] + 9);
  await undo();
  await press('Snap to the grid');
  report.check(
    A,
    `with Snap on a drag lands on the grid (steps of ${step}); holding Shift makes that one drag free`,
    snapped.join() === [snapTo(start[0] + 13), snapTo(start[1] + 9)].join() && free.join() === [start[0] + 13, start[1] + 9].join(),
    `13 and 9 units dragged from ${start}: snapped ${snapped}, with Shift ${free}`,
  );

  // -- rotating and scaling ---------------------------------------------------------------------------------
  await press('Rotate');
  const r0 = await ed.vpPoint(...start);
  await drag({ x: r0.x + 72, y: r0.y }, { x: r0.x, y: r0.y + 72 });
  const turned = await ed.page.$eval('[id="f-Transform2D.rotation"]', (e) => Number((e as HTMLInputElement).value));
  const savedTurn = await ed.savedUntil((p) => typeof componentOf(p, 'Coin 1', 'Transform2D')?.rotation === 'number');
  const rot = componentOf(savedTurn, 'Coin 1', 'Transform2D')?.rotation;
  report.check(
    A,
    'the Rotate tool turns by the angle the pointer moves around the entity: from the right to straight below is a quarter turn clockwise (90 in the field, 1.5708 stored)',
    Math.abs(turned - 90) < 0.01 && typeof rot === 'number' && Math.abs(rot - Math.PI / 2) < 1e-4,
    `the field says ${turned}; stored rotation ${rot}`,
  );
  await undo();
  await clickOn(272, 128);
  await press('Scale');
  const second = await nowSelected();
  const [sx0, sy0] = await position();
  const s0 = await ed.vpPoint(sx0, sy0);
  await drag({ x: s0.x + 36, y: s0.y }, { x: s0.x + 72, y: s0.y });
  const scaled = [await field('Scale x'), await field('Scale y')];
  report.check(
    A,
    "the Scale tool's east handle, pulled to twice its distance from the middle, doubles the width and leaves the height (stored as [2, 1])",
    second === 'Coin 2' && scaled.join() === '2,1',
    `selected ${second}; scale fields: ${scaled}`,
  );
  await undo();
  await press('Move');

  // Escape.
  const e0 = await position();
  const labelE = await undoLabel();
  const ep = await ed.vpPoint(...e0);
  await drag(ep, { x: ep.x + 50, y: ep.y + 30 }, { keep: true });
  const during = await gesture();
  await keyboard.press('Escape');
  await mouse.up();
  await ed.frames(2);
  const after = await position();
  report.check(
    A,
    'Escape in the middle of a drag cancels it: the entity is where it was and nothing is added to the undo list',
    during === 'drag' && after.join() === e0.join() && (await undoLabel()) === labelE && (await gesture()) === 'none',
    `gesture ${during} then ${await gesture()}; position ${after} (was ${e0}); undo label unchanged: ${(await undoLabel()) === labelE}`,
  );

  // A press on something that is not selected picks it up with a mouse: select and move in one go.
  await clickOn(205, 45);
  const c2 = await ed.vpPoint(272, 128);
  await drag(c2, { x: c2.x + 16 * g.zoom, y: c2.y });
  const grabbed = await selected();
  const gp = await positionIs(272 + 16, 128);
  report.check(
    A,
    'with a mouse, pressing on an entity that is not selected and dragging selects it and moves it in one gesture',
    grabbed === 'Coin 2' && gp.join() === '288,128',
    `selected ${grabbed}, now at ${gp}`,
  );
  await undo();
  await positionIs(272, 128);

  // -- the keyboard -----------------------------------------------------------------------------------------
  await clickOn(144, 176);
  const k0 = await position();
  const kLabel = await undoLabel();
  await keyboard.down('ArrowRight');
  await keyboard.down('ArrowRight');
  await keyboard.down('ArrowRight');
  await keyboard.up('ArrowRight');
  const nudged = await positionIs(k0[0] + 3, k0[1]);
  await undo();
  const backK = await positionIs(k0[0], k0[1]);
  await focusView();
  await keyboard.down('Shift');
  await keyboard.press('ArrowDown');
  await keyboard.up('Shift');
  const big = await positionIs(k0[0], k0[1] + 10);
  await undo();
  report.check(
    A,
    'the arrow keys move the selected entity: a key held down is one change (three steps right, one Undo), Shift moves ten at a time',
    nudged.join() === [k0[0] + 3, k0[1]].join() && backK.join() === k0.join() && big.join() === [k0[0], k0[1] + 10].join() && (await undoLabel()) === kLabel,
    `from ${k0}: three held steps ${nudged}, after one Undo ${backK}, Shift+Down ${big}`,
  );

  // -- looking around ---------------------------------------------------------------------------------------
  await press('Hand');
  g = await ed.vp();
  await drag({ x: g.left + 200, y: g.top + 300 }, { x: g.left + 260, y: g.top + 260 });
  let g2 = await ed.vp();
  const pannedHand = near(g2.cx, g.cx - 60 / g.zoom) && near(g2.cy, g.cy + 40 / g.zoom) && near(g2.zoom, g.zoom);
  await press('Move');
  g = g2;
  await drag({ x: g.left + 300, y: g.top + 300 }, { x: g.left + 280, y: g.top + 330 }, { button: 'middle' });
  g2 = await ed.vp();
  const pannedMiddle = near(g2.cx, g.cx + 20 / g.zoom) && near(g2.cy, g.cy - 30 / g.zoom);
  g = g2;
  await keyboard.down('Space');
  await drag({ x: g.left + 300, y: g.top + 300 }, { x: g.left + 330, y: g.top + 310 });
  await keyboard.up('Space');
  g2 = await ed.vp();
  const pannedSpace = near(g2.cx, g.cx - 30 / g.zoom) && near(g2.cy, g.cy - 10 / g.zoom);
  report.check(
    A,
    'the view is panned by exactly the distance dragged with the Hand tool, with the middle button, and with Space held (the picture follows the pointer)',
    pannedHand && pannedMiddle && pannedSpace,
    `hand ${pannedHand}, middle button ${pannedMiddle}, space ${pannedSpace}; now ${g2.cx.toFixed(3)},${g2.cy.toFixed(3)}`,
  );

  g = await ed.vp();
  // Whole numbers: the browser gives a wheel event whole-pixel coordinates.
  const at = { x: Math.round(g.left + g.width * 0.7), y: Math.round(g.top + g.height * 0.4) };
  const under = await ed.vpWorld(at.x, at.y);
  await mouse.move(at.x, at.y);
  await mouse.wheel({ deltaY: -120 });
  await ed.frames(2);
  g2 = await ed.vp();
  const still = await ed.vpWorld(at.x, at.y);
  report.check(
    A,
    'the mouse wheel zooms about the pointer: the point under it stays under it, and one notch scales the zoom by e^(120 x 0.0015)',
    near(under.x, still.x, 1e-6) && near(under.y, still.y, 1e-6) && near(g2.zoom / g.zoom, Math.exp(0.18), 1e-9),
    `world point under the pointer: ${under.x.toFixed(4)},${under.y.toFixed(4)} before, ${still.x.toFixed(4)},${still.y.toFixed(4)} after; zoom ${g.zoom} to ${g2.zoom}`,
  );

  // Zoom keys and the view menu.
  await focusView();
  await keyboard.press('0');
  await ed.frames(2);
  const real = (await ed.vp()).zoom;
  await keyboard.press('Equal');
  await ed.frames(2);
  const plus = (await ed.vp()).zoom;
  await keyboard.press('Home');
  await ed.frames(2);
  g = await ed.vp();
  const home = fitCrisp(frameRect(frame), { width: g.width, height: g.height });
  const gameView = near(g.cx, home.cx) && near(g.cy, home.cy) && near(g.zoom, home.zoom);
  await keyboard.press('End');
  await ed.frames(2);
  g2 = await ed.vp();
  const left = g2.cx - g2.width / 2 / g2.zoom;
  const right = g2.cx + g2.width / 2 / g2.zoom;
  await clickOn(g2.cx, g2.cy);
  await ed.page.click('.vp-zoom');
  await ed.press('.vp-menu button', 'Real size');
  // The button's text follows the view a frame or two later; wait for it rather than for a fixed number of frames.
  await ed.until(() => (document.querySelector('.vp-zoom')?.textContent ?? '').includes('100%'), 3000, 'the zoom button to read 100%').catch(() => undefined);
  const label = await ed.page.$eval('.vp-zoom', (e) => e.textContent ?? '');
  report.check(
    A,
    'the zoom keys and the View menu: 0 is real size, + steps up (to 2), Home shows the game view, End fits the whole level, and "Real size" in the menu reads 100%',
    real === 1 && plus === 2 && gameView && left <= 0 && right >= 1280 && g2.zoom < 1 && label.includes('100%'),
    `0: ${real}x; +: ${plus}x; Home view ok: ${gameView}; End shows x from ${left.toFixed(0)} to ${right.toFixed(0)} at ${g2.zoom.toFixed(3)}x; menu button: "${label}"`,
  );

  // Frame the selection.
  await focusView();
  await keyboard.press('Home');
  await ed.frames(2);
  // The sky first: a second click on the coin at the same place would go to the hill behind it.
  await clickOn(215, 60);
  await clickOn(144, 176);
  // As a person does: F comes after the selection can be seen.
  await ed.until(() => document.querySelector('#entity-name') !== null, 5000, 'the selection to show in the Inspector').catch(() => undefined);
  await keyboard.press('f');
  await ed.frames(2);
  g = await ed.vp();
  report.check(
    A,
    'F frames the selected entity: its centre in the middle of the view, close up (at most 8x)',
    near(g.cx, 144, 1e-6) && near(g.cy, 176, 1e-6) && g.zoom === 8,
    `view ${g.cx},${g.cy} at ${g.zoom}x`,
  );
  await keyboard.press('Home');
  await ed.frames(2);

  // Something far away is found by its name.
  const farthest = await ed.saved().then((p) => {
    const placed = (p?.scenes[0]?.entities ?? []).flatMap((e) =>
      e.components.Transform2D && e.components.SpriteRenderer
        ? [{ id: e.id, name: e.name, at: (e.components.Transform2D as { position: [number, number] }).position }]
        : [],
    );
    return placed.sort((a, b) => b.at[0] - a.at[0])[0];
  });
  if (!farthest) throw new Error('the level has no sprites');
  await ed.findInTree(farthest.id);
  await ed.frames(3);
  const found = await ed.vp();
  report.check(
    A,
    'a double click on a name in the scene tree selects the entity and brings it into the middle of the view, with as much around it as the game shows at once',
    (await selected()) === farthest.name && near(found.cx, farthest.at[0], 40) && near(found.cy, farthest.at[1], 40) && near(found.zoom, home.zoom),
    `"${farthest.name}" at ${farthest.at}: view ${found.cx},${found.cy} at ${found.zoom}x`,
  );
  await focusView();
  await keyboard.press('Home');
  await ed.frames(2);

  // Collision shapes.
  g = await ed.vp();
  await ed.page.click('.vp-zoom');
  await ed.press('.vp-menu button', 'collision shapes');
  await ed.frames(2);
  const edgePoints: [number, number][] = [];
  for (let wx = 4; wx < 300; wx += 4) edgePoints.push([(wx - g.cx) * g.zoom + g.width / 2, (192 - g.cy) * g.zoom + g.height / 2]);
  const row: number[][] = [];
  for (const dy of [-1, 0, 1]) row.push(...(await ed.overlayAt(edgePoints.map(([x, y]) => [x, y + dy] as [number, number]))));
  const green = row.filter((p) => (p[3] as number) > 100 && Math.abs((p[1] as number) - 191) < 8 && (p[0] as number) < 140).length;
  report.check(
    A,
    '"Show collision shapes" draws the ground collider (a dashed green line along y = 192)',
    green > 20,
    `${green} green pixels along the top edge of the ground collider`,
  );
  await ed.page.click('.vp-zoom');
  await ed.press('.vp-menu button', 'collision shapes');
  await ed.frames(2);

  // The HUD: drawn in the game's own picture, moved in picture pixels.
  await clickOn(16, 14);
  const hudName = await nowSelected();
  const h0 = await position();
  const hp = await ed.vpPoint(16, 14);
  g = await ed.vp();
  await drag(hp, { x: hp.x + 20 * g.zoom, y: hp.y + 10 * g.zoom });
  const hm = await positionIs(h0[0] + 20, h0[1] + 10);
  report.check(
    A,
    'an entity of the HUD (drawn on the game picture, not in the world) is selected where it is drawn and moves in the picture pixels the project uses',
    hudName === 'HUD coin icon' && hm.join() === [h0[0] + 20, h0[1] + 10].join(),
    `selected "${hudName}" at ${h0}; after dragging 20 right and 10 down: ${hm}`,
  );
  await undo();
  await positionIs(h0[0], h0[1]);

  // Everything above is stored: reload and read the project back.
  await clickOn(205, 45);
  await ed.until(() => document.querySelector('.save-status')?.textContent?.startsWith('Saved') === true, 8000, 'the save');
  const stored = await ed.saved();
  report.check(
    A,
    'after all that dragging, undoing and redoing the stored project is the sample again, with a valid Coin 1 at (144, 176) and no stray transform keys',
    JSON.stringify(componentOf(stored, 'Coin 1', 'Transform2D')) === '{"position":[144,176]}' &&
      JSON.stringify(componentOf(stored, 'Coin 2', 'Transform2D')) === '{"position":[272,128]}',
    `Coin 1: ${JSON.stringify(componentOf(stored, 'Coin 1', 'Transform2D'))}; Coin 2: ${JSON.stringify(componentOf(stored, 'Coin 2', 'Transform2D'))}`,
  );

  // A view for each scene.
  await ed.page.click('button[aria-label="Scene options"]');
  await ed.press('.menu button', 'New scene');
  await ed.wait('.dialog input[type=text]');
  await ed.until(() => document.activeElement?.closest('.dialog') !== null, 3000, 'the focus in the dialog');
  await ed.page.keyboard.type('Level B');
  await ed.page.keyboard.press('Enter');
  await ed.until(
    () => document.querySelector<HTMLSelectElement>('select[aria-label=Scene]')?.selectedOptions[0]?.textContent?.startsWith('Level B') === true,
    5000,
    'the new scene',
  );
  await ed.frames(3);
  const b0 = await ed.vp();
  await focusView();
  await keyboard.press('Equal');
  await keyboard.press('Equal');
  await ed.frames(2);
  const b1 = await ed.vp();
  await ed.page.select('select[aria-label=Scene]', await ed.page.$eval('select[aria-label=Scene] option', (o) => (o as HTMLOptionElement).value));
  await ed.frames(3);
  const a1 = await ed.vp();
  await ed.page.select('select[aria-label=Scene]', await ed.page.$$eval('select[aria-label=Scene] option', (o) => (o[1] as HTMLOptionElement).value));
  await ed.frames(3);
  const b2 = await ed.vp();
  report.check(
    A,
    'each scene keeps its own view: a second scene starts on its own game view, and going back to the first and again to the second finds each view as it was left',
    b1.zoom > b0.zoom && near(a1.zoom, want.zoom) && near(a1.cx, want.cx) && near(b2.zoom, b1.zoom) && near(b2.cx, b1.cx) && near(b2.cy, b1.cy),
    `scene B: ${b0.zoom}x then ${b1.zoom}x, back at ${b2.zoom}x; scene 1 came back at ${a1.zoom}x (${a1.cx},${a1.cy})`,
  );
  const seen = await ed.vp();
  const lost = await ed.loseGraphics({ x: seen.left, y: seen.top, width: seen.width, height: seen.height });
  report.check(
    A,
    'when the browser takes the graphics away the scene view says so, and the same picture comes back by itself',
    /getting it back/.test(lost.said) && lost.back && lost.other === 0,
    `it said "${lost.said}"; back: ${lost.back}; ${lost.other} pixels are others`,
  );
  report.check(
    A,
    'the desktop run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();

  // -- no WebGL2 ------------------------------------------------------------------------------------------------
  {
    const ctx2 = await fresh(browser);
    const e2 = await openEditor(ctx2, base, {
      before: `const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/.test(String(type)) ? null : get.call(this, type, ...rest); };`,
    });
    await e2.wait('.library');
    await e2.press('button', 'New project');
    await e2.wait('.dialog');
    await e2.press('.dialog button.choice', 'Coin Run');
    await e2.wait('.editor .workspace');
    await e2.wait('.vp-note');
    await e2.frames(3);
    const note = await e2.page.$eval('.vp-note', (n) => n.textContent ?? '');
    await e2.page.waitForFunction(() => document.querySelector('.vp-loading') === null, { timeout: 8000 });
    const p = await e2.vpPoint(144, 176);
    await e2.page.mouse.click(p.x, p.y);
    await e2.page.waitForFunction(() => document.querySelector('.tree [role=treeitem][aria-selected=true]') !== null, { timeout: 3000 }).catch(() => {});
    const pick = await e2.page.evaluate(() => document.querySelector('.tree [role=treeitem][aria-selected=true] .name')?.textContent ?? '');
    const blank = await e2.pixels((({ left, top, width, height }) => ({ x: left, y: top, width, height }))(await e2.vp()));
    report.check(
      A,
      'in a browser without WebGL2 the viewport says so and still works on outlines: the coin can still be selected by clicking it',
      /cannot be drawn/.test(note) && pick === 'Coin 1',
      `note: "${note.slice(0, 120)}"; clicking the coin selected "${pick}"; ${blank.countOther(0, 0, 4, 4, [11, 11, 20], 40)} of 16 corner pixels differ from the background`,
    );
    report.check(A, 'that run was clean too (a missing feature is told to the person, not thrown at the console)', e2.problems.length === 0, clean(e2));
    await ctx2.close();
  }
  await viewportTouch(browser, base);
}

/** The 2D viewport under a finger: a phone-sized screen with touch, driven with real touch events (the browser's own, through its debugging protocol). */
async function viewportTouch(browser: Browser, base: string): Promise<void> {
  const A = 'viewport (touch)';
  const context = await fresh(browser);
  const ed = await openEditor(context, base, { viewport: PHONE });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Coin Run');
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 20_000 });
  await ed.frames(3);
  const cdp = await ed.page.createCDPSession();
  const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  };
  const tap = async (p: { x: number; y: number }): Promise<void> => {
    await touch('touchStart', [p]);
    await touch('touchEnd', []);
    await ed.frames(2);
  };
  const lerp = (a: { x: number; y: number }, b: { x: number; y: number }, t: number): { x: number; y: number } => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  const finger = async (a: { x: number; y: number }, b: { x: number; y: number }): Promise<void> => {
    await touch('touchStart', [a]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [lerp(a, b, i / 6)]);
    await touch('touchEnd', []);
    await ed.frames(2);
  };
  const marked = (): Promise<boolean> => ed.page.$('.strip .dot').then((d) => d !== null);
  const openInspector = async (): Promise<void> => {
    await ed.side();
    await ed.wait('.sheet #entity-name');
  };
  const closeSheet = async (): Promise<void> => {
    await (await ed.wait('.sheet .panel-head button[aria-label^="Close"]')).click();
    await ed.frames(2);
  };

  // Grid and Snap are in the View menu here, so that the tools stay in one row.
  await ed.page.click('.vp-zoom');
  await ed.wait('.vp-menu');
  const strip = await ed.page.$$eval('.vp-bar button', (l) =>
    l
      .filter((b) => b.checkVisibility())
      .map((b) => ({ name: b.getAttribute('aria-label') ?? b.textContent ?? '', w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height })),
  );
  await ed.page.keyboard.press('Escape');
  await ed.page.waitForFunction(() => !document.querySelector('.vp-menu'));
  const tooSmall = strip.filter(({ w, h }) => w < 43.5 || h < 43.5).map(({ name, w, h }) => `${name} ${w.toFixed(0)}x${h.toFixed(0)}`);
  const missing = ['Show the grid', 'Snap to the grid', 'Paint tiles', 'Zoom in'].filter((want) => !strip.some(({ name }) => name.includes(want)));
  report.check(
    A,
    'every button of the viewport tool strip and its View menu is at least 44 x 44 CSS pixels on a phone, and none is missing',
    strip.length > 0 && tooSmall.length === 0 && missing.length === 0,
    `${strip.length} buttons; ${tooSmall.join('; ') || 'none smaller'}; ${missing.length > 0 ? `missing: ${missing.join(', ')}` : 'none missing'}`,
  );

  let g = await ed.vp();
  // A finger taps a coin: it is selected (the Inspector tab shows a dot, and the inspector names it).
  await tap(await ed.vpPoint(144, 176));
  const dot = await marked();
  await openInspector();
  const name = await ed.page.$eval('#entity-name', (e) => (e as HTMLInputElement).value);
  await closeSheet();
  report.check(A, 'a tap on a coin with a finger selects it', dot && name === 'Coin 1', `Inspector tab marked: ${dot}; the inspector names "${name}"`);

  // A drag that starts on the selected entity moves it by exactly the distance the finger moved.
  const p0 = await ed.vpPoint(144, 176);
  await finger(p0, { x: p0.x + 30 * g.zoom, y: p0.y + 20 * g.zoom });
  const savedMove = await ed.savedUntil((p) => JSON.stringify(componentOf(p, 'Coin 1', 'Transform2D')?.position) === `[${144 + 30},${176 + 20}]`);
  report.check(
    A,
    'dragging the selected coin with a finger moves it by exactly the distance dragged (one stored change)',
    JSON.stringify(componentOf(savedMove, 'Coin 1', 'Transform2D')?.position) === '[174,196]',
    `stored: ${JSON.stringify(componentOf(savedMove, 'Coin 1', 'Transform2D'))}`,
  );

  // A drag that starts on empty ground moves the view and nothing else.
  g = await ed.vp();
  const sky = await ed.vpPoint(205, 45);
  await finger(sky, { x: sky.x - 40, y: sky.y + 25 });
  const g2 = await ed.vp();
  const afterPan = await ed.savedUntil(() => true);
  report.check(
    A,
    'dragging with a finger on empty ground pans the view by exactly the distance moved, and changes nothing in the project',
    near(g2.cx, g.cx + 40 / g.zoom) &&
      near(g2.cy, g.cy - 25 / g.zoom) &&
      JSON.stringify(componentOf(afterPan, 'Coin 1', 'Transform2D')?.position) === '[174,196]',
    `view ${g.cx.toFixed(3)},${g.cy.toFixed(3)} to ${g2.cx.toFixed(3)},${g2.cy.toFixed(3)} (expected a move of ${(40 / g.zoom).toFixed(3)}, ${(-25 / g.zoom).toFixed(3)})`,
  );

  // Two fingers: the picture follows the middle of the fingers and the distance sets the zoom.
  g = await ed.vp();
  const size = { width: g.width, height: g.height };
  const m0 = { x: g.left + g.width * 0.5, y: g.top + g.height * 0.45 };
  const a0 = { x: m0.x - 40, y: m0.y };
  const b0 = { x: m0.x + 40, y: m0.y };
  const m1 = { x: m0.x + 30, y: m0.y - 20 };
  const a1 = { x: m1.x - 80, y: m1.y };
  const b1 = { x: m1.x + 80, y: m1.y };
  const world0 = toWorld({ cx: g.cx, cy: g.cy, zoom: g.zoom }, size, m0.x - g.left, m0.y - g.top);
  await touch('touchStart', [a0]);
  await touch('touchStart', [a0, b0]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [lerp(a0, a1, i / 6), lerp(b0, b1, i / 6)]);
  const during = await ed.page.$eval('.vp-area', (e) => (e as HTMLElement).dataset.gesture ?? '');
  await touch('touchEnd', []);
  await ed.frames(3);
  const g3 = await ed.vp();
  const [ux, uy] = toScreen({ cx: g3.cx, cy: g3.cy, zoom: g3.zoom }, size, world0[0], world0[1]);
  const saved3 = await ed.savedUntil(() => true);
  report.check(
    A,
    'two fingers pinch and pan: spreading them from 80 to 160 pixels apart doubles the zoom, and the point of the scene that was between the fingers stays between them as they move',
    during === 'pinch' &&
      near(g3.zoom, g.zoom * 2, 1e-9) &&
      near(ux, m1.x - g.left, 0.01) &&
      near(uy, m1.y - g.top, 0.01) &&
      JSON.stringify(componentOf(saved3, 'Coin 1', 'Transform2D')?.position) === '[174,196]',
    `gesture while the fingers were down: ${during}; zoom ${g.zoom} to ${g3.zoom}; the scene point lands at ${ux.toFixed(4)},${uy.toFixed(4)}, wanted ${(m1.x - g.left).toFixed(4)},${(m1.y - g.top).toFixed(4)} (within a hundredth of a pixel); the project is unchanged`,
  );

  // A tap on empty ground selects nothing.
  await tap(await ed.vpPoint(g3.cx + 10, g3.cy - 60));
  report.check(A, 'a tap on empty ground clears the selection', !(await marked()), `Inspector tab marked: ${await marked()}`);
  await ed.page.screenshot({ path: shotPath('viewport-phone.png') });
  report.check(
    A,
    'the phone run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

// -- play -------------------------------------------------------------------------------------------------

/** What the editor's play stage says about the game: the game page's own statistics, as the editor shows them. */
interface Stage {
  phase: string;
  tick: number;
  paused: boolean;
  speed: string;
  status: { tick?: number; scene?: string; player?: number[]; collected?: number; total?: number; won?: boolean };
}

/** Reads until `ok` holds; throws, with the last thing read, when the time is up. */
async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, what: string): Promise<T> {
  const end = Date.now() + timeout;
  let last: T | undefined;
  do {
    last = await read();
    if (ok(last)) return last;
    await sleep(60);
  } while (Date.now() < end);
  throw new Error(`timed out waiting for ${what}; last read: ${JSON.stringify(last).slice(0, 240)}`);
}

async function play(browser: Browser, base: string, runtimeOrigin: string): Promise<void> {
  const A = 'play';
  const context = await fresh(browser);
  const ed = await openEditor(context, base);
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Coin Run');
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 20_000 });

  const stage = (): Promise<Stage> =>
    ed.page.$eval('.play-stage', (e) => {
      const d = (e as HTMLElement).dataset;
      let status: Stage['status'] = {};
      try {
        status = JSON.parse(d.status || '{}') as Stage['status'];
      } catch {
        // The statistics have not arrived yet.
      }
      return { phase: d.phase ?? '', tick: Number(d.tick || -1), paused: d.paused === 'true', speed: d.speed ?? '', status };
    });
  const running = (timeout = 30_000): Promise<Stage> => waitFor(stage, (s) => s.phase === 'running' && s.tick >= 0, timeout, 'the game to run');
  const saved = (): Promise<void> => ed.until(() => document.querySelector('.save-status')?.textContent?.startsWith('Saved') === true, 8000, 'the save');
  /** Waits until the project is saved, answering "Save anyway" if the command layer asks something first. */
  const savedAfterApproving = async (): Promise<void> => {
    const end = Date.now() + 20_000;
    while (Date.now() < end) {
      const ask = await ed.find('.bar button', 'Save anyway');
      if (ask) await ask.click();
      const done = await ed.page.evaluate(() => document.querySelector('.save-status')?.textContent?.startsWith('Saved') === true);
      if (done && (await ed.find('.bar button', 'Save anyway')) === undefined) return;
      await sleep(100);
    }
    throw new Error('the project did not get saved');
  };
  const consoleLines = (): Promise<string[]> => ed.page.$$eval('.console .line', (l) => l.map((x) => (x as HTMLElement).innerText));
  const runtimeFrame = () => ed.page.frames().find((f) => !f.detached && f.url().startsWith(`${runtimeOrigin}/run.html`));
  const focusIsInGame = (): Promise<boolean> => ed.page.evaluate(() => document.activeElement?.classList.contains('play-frame') === true);
  const notes = async (): Promise<string> => ed.page.$eval('.play-note.error', (e) => (e as HTMLElement).innerText).catch(() => '');

  // -- Play ----------------------------------------------------------------------------------------------------
  const before = await ed.page.$$eval('.topbar button', (b) => b.map((x) => (x.textContent ?? '').trim()));
  const t0 = Date.now();
  await ed.press('.topbar button', 'Play');
  const first = await running();
  const startedMs = Date.now() - t0;
  await sleep(500);
  const later = await stage();
  report.check(
    A,
    'the top bar has a Play button; pressing it compiles the scripts, hands the project to the game page and the game runs (its step counter advances)',
    before.includes('Play') && first.status.scene === 'level-1' && later.tick > first.tick,
    `top bar buttons: ${before.filter(Boolean).join(', ')}; running after ${startedMs} ms (this machine, software rendering); scene ${first.status.scene}; step ${first.tick} then ${later.tick} half a second later`,
  );

  // The frame is on the other origin, sandboxed, and cut off from the editor in both directions.
  const attrs = await ed.page.$eval('iframe.play-frame', (f) => {
    const el = f as HTMLIFrameElement;
    let readable: boolean | string;
    try {
      readable = el.contentDocument !== null;
    } catch {
      readable = 'threw';
    }
    return {
      src: el.getAttribute('src') ?? '',
      sandbox: el.getAttribute('sandbox'),
      allow: el.getAttribute('allow'),
      referrer: el.getAttribute('referrerpolicy'),
      readable,
    };
  });
  const frame = runtimeFrame();
  const inside = await frame?.evaluate(async () => {
    let parentRead: string;
    try {
      void parent.document.title;
      parentRead = 'readable';
    } catch (e) {
      parentRead = (e as Error).name;
    }
    let storage: string;
    try {
      const root = await navigator.storage.getDirectory();
      try {
        await root.getDirectoryHandle('retro32-editor');
        storage = 'the editor\u2019s projects are visible';
      } catch {
        storage = 'no editor storage here';
      }
    } catch (e) {
      storage = `no private file system: ${(e as Error).name}`;
    }
    return { parentRead, storage, origin: location.origin };
  });
  report.check(
    A,
    'the game is in a sandboxed frame on the runtime origin, on another host than the editor: the editor cannot read into it, and it can neither read the editor page nor see the editor\u2019s stored projects',
    attrs.src.startsWith(`${runtimeOrigin}/run.html`) &&
      attrs.sandbox === 'allow-scripts allow-same-origin' &&
      attrs.allow === 'gamepad; autoplay' &&
      attrs.referrer === 'no-referrer' &&
      attrs.readable === false &&
      new URL(base).hostname !== new URL(runtimeOrigin).hostname &&
      inside?.origin === runtimeOrigin &&
      inside.parentRead === 'SecurityError' &&
      !inside.storage.includes('visible'),
    `src ${attrs.src}; sandbox="${attrs.sandbox}" allow="${attrs.allow}" referrerpolicy=${attrs.referrer}; editor reading the frame's document: ${attrs.readable}; from inside: parent.document is ${inside?.parentRead}; ${inside?.storage}`,
  );

  const lines0 = await consoleLines();
  report.check(
    A,
    'the console opens by itself with Play and says what started and which keys play it',
    lines0.length > 0 && /^Started Coin Run\. Controls: .*jump: Space/.test(lines0[0] ?? ''),
    `console: ${JSON.stringify(lines0).slice(0, 200)}`,
  );

  // -- the keyboard goes to the game --------------------------------------------------------------------------------
  const focused = await focusIsInGame();
  const s0 = await stage();
  await ed.page.keyboard.down('ArrowRight');
  await sleep(700);
  await ed.page.keyboard.up('ArrowRight');
  const s1 = await waitFor(stage, (s) => s.tick > s0.tick + 30, 5000, 'the game to move on');
  const x0 = s0.status.player?.[0] ?? Number.NaN;
  const x1 = s1.status.player?.[0] ?? Number.NaN;
  report.check(
    A,
    'right after Play the keyboard is in the game: holding the right arrow moves the player to the right',
    focused && x1 > x0 + 20,
    `the frame had the focus: ${focused}; the player's x went from ${x0.toFixed(1)} to ${x1.toFixed(1)} (steps ${s0.tick} to ${s1.tick})`,
  );

  // -- pause, step, resume -----------------------------------------------------------------------------------------------
  await ed.press('.play-bar button', 'Pause');
  const p0 = await waitFor(stage, (s) => s.paused, 5000, 'the pause');
  await sleep(700);
  const p1 = await stage();
  await sleep(700);
  const p2 = await stage();
  const resumeLabel = (await ed.find('.play-bar button', 'Resume')) !== undefined;
  const focusKept = await focusIsInGame();
  await ed.press('.play-bar button', 'Step');
  const stepped = await waitFor(stage, (s) => s.tick === p2.tick + 1, 5000, 'one step');
  await sleep(700);
  const afterStep = await stage();
  report.check(
    A,
    'Pause stops the game (the step counter stands still, the button says Resume), a press with the mouse leaves the keyboard with the game, and Step moves it on by exactly one step',
    p0.paused && p1.tick === p2.tick && resumeLabel && focusKept && stepped.tick === p2.tick + 1 && afterStep.tick === p2.tick + 1,
    `paused at step ${p2.tick} (read twice, 0.7 s apart: ${p1.tick}, ${p2.tick}); focus stayed in the game: ${focusKept}; after Step: ${stepped.tick}, a moment later ${afterStep.tick}`,
  );
  await ed.press('.play-bar button', 'Resume');
  const resumed = await waitFor(stage, (s) => !s.paused && s.tick > afterStep.tick + 20, 5000, 'the game to run again');
  report.check(A, 'Resume runs it again', !resumed.paused, `step ${afterStep.tick} then ${resumed.tick}`);

  // -- speed ---------------------------------------------------------------------------------------------------------------------
  const speeds: string[] = [];
  for (const v of ['2', '4', '0.5', '1']) {
    await ed.page.select('select[aria-label=Speed]', v);
    await waitFor(stage, (s) => s.speed === v, 5000, `the game to report speed ${v}`);
    speeds.push(v);
  }
  report.check(A, 'the speed menu reaches the game: it reports 2, 4, 0.5 and 1 in turn', speeds.join() === '2,4,0.5,1', `reported: ${speeds.join(', ')}`);

  report.check(
    A,
    'the run so far was clean: no console errors or warnings (the game page\u2019s too), no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );

  // -- a change made while it runs, played after Restart ---------------------------------------------------------------------
  await ed.place('scene');
  await ed.pickThing('Player');
  await ed.type('input[aria-label="Position x"]', '100');
  await saved();
  const stale = await waitFor(
    () => ed.find('.play-stale', 'changed since Play').then((h) => h !== undefined),
    (v) => v,
    5000,
    'the note that the project changed',
  );
  const notPushed = await stage();
  await ed.place('play');
  await ed.press('.play-bar button', 'Restart');
  const restarted = await waitFor(
    stage,
    (s) => s.phase === 'running' && s.tick >= 0 && s.tick < 90 && s.status.player !== undefined,
    15_000,
    'the restarted game',
  );
  const noNote = (await ed.find('.play-stale', 'changed since Play')) === undefined;
  report.check(
    A,
    'a change made while the game runs does not reach it, the bar says the project has changed, and Restart plays the change (the player now starts at x = 100)',
    stale && (notPushed.status.player?.[0] ?? 0) !== 100 && Math.abs((restarted.status.player?.[0] ?? 0) - 100) < 0.5 && noNote,
    `before Restart the player was at x ${notPushed.status.player?.[0]?.toFixed(1)}; after: x ${restarted.status.player?.[0]?.toFixed(1)} at step ${restarted.tick}; the note is gone: ${noNote}`,
  );

  // -- a game edited in the editor and won with the keyboard -----------------------------------------------------------------
  await ed.place('scene');
  for (let n = 1; n <= 8; n++) {
    await ed.pickThing(`Coin ${n}`);
    await ed.thingMenu('Delete');
    await ed.waitText('.toast', `Deleted Coin ${n}`);
  }
  await ed.pickThing('Goal flag');
  await ed.type('input[aria-label="Position x"]', '170');
  await savedAfterApproving();
  const editedProject = await ed.savedUntil(
    (p) => entityNamed(p, 'Goal flag') !== undefined && JSON.stringify(componentOf(p, 'Goal flag', 'Transform2D')?.position) === '[170,192]',
  );
  await ed.place('play');
  await ed.press('.play-bar button', 'Restart');
  const fresh0 = await waitFor(stage, (s) => s.phase === 'running' && s.tick >= 0 && s.tick < 90 && s.status.total !== undefined, 15_000, 'the edited game');
  const tWin = Date.now();
  await ed.page.keyboard.down('ArrowRight');
  const won = await waitFor(stage, (s) => s.status.won === true, 15_000, 'the game to be won').catch((e: unknown) => e as Error);
  await ed.page.keyboard.up('ArrowRight');
  const winMs = Date.now() - tWin;
  report.check(
    A,
    'a game edited in the editor (all eight coins deleted, the flag moved next to the player) is played and won with the keyboard: the game reports won = true',
    !(won instanceof Error) &&
      won.status.won === true &&
      fresh0.status.total === 0 &&
      !['Coin 1', 'Coin 8'].some((n) => entityNamed(editedProject, n) !== undefined) &&
      JSON.stringify(componentOf(editedProject, 'Goal flag', 'Transform2D')?.position) === '[170,192]',
    won instanceof Error
      ? won.message
      : `at the start the game counted ${fresh0.status.total} coins to collect; holding the right arrow for ${winMs} ms won it (collected ${won.status.collected} of ${won.status.total}); the stored project has no coins and the flag at ${JSON.stringify(componentOf(editedProject, 'Goal flag', 'Transform2D')?.position)}`,
  );

  // -- Stop -----------------------------------------------------------------------------------------------------------------------------
  const linesBeforeStop = (await consoleLines()).length;
  await ed.press('.topbar button', 'Stop');
  await ed.wait('.topbar .play-toggle');
  await ed.until(() => document.querySelector('.play') === null, 5000, 'the game screen to go');
  // The browser reports a removed frame to this program a moment after the page has removed it.
  const framesLeft = (): number => ed.page.frames().filter((f) => f.url().startsWith(`${runtimeOrigin}/`)).length;
  for (let i = 0; i < 40 && framesLeft() > 0; i++) await sleep(50);
  await ed.press('.bottombar button', 'Console');
  await ed.wait('.console');
  const afterStop = {
    frames: framesLeft(),
    iframes: await ed.page.$$eval('iframe', (l) => l.length),
    label: await ed.page.$eval('.topbar .play-toggle', (b) => (b.textContent ?? '').trim()),
    lines: (await consoleLines()).length,
    viewport: (await ed.page.$('.vp-area')) !== null,
  };
  report.check(
    A,
    'Stop takes the game away (no frame left), the button says Play again, the scene view is back, and what the console said is still there to be read',
    afterStop.frames === 0 &&
      afterStop.iframes === 0 &&
      afterStop.label === 'Play' &&
      afterStop.viewport &&
      afterStop.lines === linesBeforeStop &&
      linesBeforeStop > 0,
    `runtime frames: ${afterStop.frames}; iframes: ${afterStop.iframes}; button: ${afterStop.label}; console lines ${linesBeforeStop} then ${afterStop.lines}`,
  );

  // -- a script that does not compile; a script that throws ----------------------------------------------------------------
  const url = ed.page.url();
  const original = await ed.readFile('scripts/player.ts');
  const reopen = async (): Promise<void> => {
    await ed.page.goto('about:blank');
    await ed.page.goto(url, { waitUntil: 'load' });
    await ed.wait('.editor .workspace');
  };
  const quiet = ed.problems.length;
  const typeError = `${original}\nconst broken: number = 'text';\n`;
  const typeLines = typeError.split('\n');
  const typeLine = typeLines.findIndex((l) => l.startsWith('const broken')) + 1;
  const typeColumn = (typeLines[typeLine - 1] ?? '').indexOf('broken') + 1;
  await ed.writeFile('scripts/player.ts', typeError);
  await reopen();
  await ed.press('.topbar button', 'Play');
  await ed.wait('.play-note.error');
  const typeNote = await notes();
  const typeConsole = await consoleLines();
  const typeBadge = await ed.page.$eval('.console-toggle .badge', (b) => b.textContent ?? '').catch(() => '');
  const noFrame = (await ed.page.$('iframe.play-frame')) === null;
  report.check(
    A,
    'a script with a type error is not played: the console names the file, line and column and the TypeScript message, the game page is not even started, and the Console button counts the error',
    typeConsole.some((l) => l.startsWith(`scripts/player.ts:${typeLine}:${typeColumn} TS2322: Type 'string' is not assignable to type 'number'`)) &&
      /1 problem in the scripts, so nothing was started/.test(typeNote) &&
      noFrame &&
      typeBadge === '1',
    `console: ${JSON.stringify(typeConsole).slice(0, 220)}; expected position ${typeLine}:${typeColumn}; no frame: ${noFrame}; badge "${typeBadge}"`,
  );
  await ed.writeFile('scripts/player.ts', original);
  await reopen();
  await ed.press('.topbar button', 'Play');
  const fixed = await running();
  report.check(A, 'with the script put right, Play starts the game again', fixed.phase === 'running', `step ${fixed.tick}`);
  await ed.press('.topbar button', 'Stop');

  const marker = "    if (time.tick === 30) throw new Error('boom from the check');\n";
  const thrower = original
    .replace(
      "import { audio, Behavior, type Entity, input, vars, world } from 'retro32';",
      "import { audio, Behavior, type Entity, input, time, vars, world } from 'retro32';",
    )
    .replace('  onUpdate(): void {\n', `  onUpdate(): void {\n${marker}`);
  const throwLines = thrower.split('\n');
  const throwLine = throwLines.findIndex((l) => l.includes('boom from the check')) + 1;
  const throwColumn = (throwLines[throwLine - 1] ?? '').indexOf('new Error') + 1;
  if (thrower === original || throwLine < 1) throw new Error('the script to inject was not built');
  await ed.writeFile('scripts/player.ts', thrower);
  await reopen();
  await ed.press('.topbar button', 'Play');
  await ed.wait('.play-note.error', 30_000);
  const throwNote = await notes();
  const throwConsole = await consoleLines();
  const stopped = await stage();
  const buttonsOff = await ed.page.$$eval('.play-bar button:disabled', (b) => b.map((x) => (x.textContent ?? '').trim()));
  const where = `scripts/player.ts:${throwLine}:${throwColumn}`;
  report.check(
    A,
    'a script that throws while the game runs stops it, and the console names the file, line and column of the throw in the TypeScript source (mapped back from the compiled code), the callback and the entity, with the message and the stack',
    throwNote.startsWith(`script error at ${where} in onUpdate (entity 2): boom from the check`) &&
      throwConsole.some((l) => l.startsWith(`script error at ${where} in onUpdate (entity 2)\nboom from the check\n`) && l.includes(`(${where})`)) &&
      stopped.phase === 'error' &&
      buttonsOff.includes('Pause') &&
      buttonsOff.includes('Step'),
    `expected ${where}; note: "${throwNote.slice(0, 150)}"; disabled controls: ${buttonsOff.join(', ')}; console: ${JSON.stringify(throwConsole.at(-1) ?? '').slice(0, 200)}`,
  );
  await ed.writeFile('scripts/player.ts', original);
  await reopen();
  const intended = ed.problems.slice(quiet);
  report.check(
    A,
    'the only thing those two runs wrote to the browser console was the game page\u2019s own report of the throw, and there was no policy violation',
    intended.length === 1 && /boom from the check/.test(intended[0] ?? '') && (await ed.violations()).length === 0,
    intended.join(' / ').slice(0, 240) || 'nothing',
  );

  // -- a game page that misbehaves ------------------------------------------------------------------------------------------------
  await ed.press('.topbar button', 'Play');
  await running();
  const hostile = runtimeFrame();
  // From the editor's own window, and not from the frame: not the game page, so it is not listened to and not counted.
  await ed.page.evaluate(() => {
    for (let i = 0; i < 60; i++) window.postMessage({ type: 'bogus', i }, '*');
  });
  await sleep(400);
  const stillThere = (await stage()).phase === 'running' && (await consoleLines()).every((l) => !/refused/.test(l));
  report.check(
    A,
    'messages that do not come from the game\u2019s frame (here: sixty from the editor\u2019s own window) are ignored: nothing is counted, the game goes on',
    stillThere,
    `phase ${(await stage()).phase}; console: ${JSON.stringify(await consoleLines()).slice(0, 160)}`,
  );
  await hostile?.evaluate(() => {
    for (let i = 0; i < 25; i++) parent.postMessage({ type: 'bogus', i }, '*');
  });
  await ed.wait('.play-note.error');
  const garbage = await notes();
  const gone1 = (await ed.page.$('iframe.play-frame')) === null;
  const refusedLines = (await consoleLines()).filter((l) => /refused/.test(l)).length;
  report.check(
    A,
    'a game page that sends garbage (25 messages the protocol does not have) is removed as soon as more than 20 have been refused, with the reason in the console; the editor itself is not affected',
    /The game page was removed: it sent too many invalid messages/.test(garbage) && gone1 && refusedLines === 21,
    `note: "${garbage.slice(0, 120)}"; frame removed: ${gone1}; ${refusedLines} refusals in the console`,
  );
  await ed.press('.play-bar button', 'Restart');
  const again = await running();
  const flooder = runtimeFrame();
  await flooder?.evaluate(() => {
    for (let i = 0; i < 700; i++) parent.postMessage({ type: 'paused', paused: i % 2 === 0 }, '*');
  });
  await ed.wait('.play-note.error');
  const flood = await notes();
  report.check(
    A,
    'after that Restart makes a new frame; and one that sends more than 600 well-formed messages in a second is removed too',
    again.phase === 'running' &&
      /The game page was removed: it sent more than 600 messages in a second/.test(flood) &&
      (await ed.page.$('iframe.play-frame')) === null,
    `note: "${flood.slice(0, 140)}"`,
  );
  await ed.press('.play-bar button', 'Restart');
  await running();

  // The gate for messages has two conditions and each has to hold on its own: the frame's own window, and the runtime's origin. Real messages
  // from another window or another origin cannot be made to match one and not the other, so these are made by hand and dispatched in the editor's
  // page. Their shape is invalid on purpose: a message that gets through the gate is counted as a refusal in the console, one that does not
  // leaves no trace.
  const fake = (origin: string, from: 'frame' | 'editor' | 'none'): Promise<void> =>
    ed.page.evaluate(
      (o, f) => {
        const frame = document.querySelector<HTMLIFrameElement>('iframe.play-frame');
        const source = f === 'frame' ? (frame?.contentWindow ?? null) : f === 'editor' ? window : null;
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'bogus', fake: true }, origin: o, source }));
      },
      origin,
      from,
    );
  const refusals = async (): Promise<number> => (await consoleLines()).filter((l) => /refused/.test(l)).length;
  const refusedBefore = await refusals();
  await fake('http://evil.example', 'frame');
  await fake('null', 'frame');
  await fake(`${runtimeOrigin}.evil.example`, 'frame');
  await fake(runtimeOrigin, 'editor');
  await fake(runtimeOrigin, 'none');
  await sleep(400);
  const leaked = (await refusals()) - refusedBefore;
  await fake(runtimeOrigin, 'frame');
  const letIn = await waitFor(refusals, (n) => n - refusedBefore === 1, 3000, 'the control message to be counted').then(
    (n) => n - refusedBefore,
    () => -1,
  );
  report.check(
    A,
    'the gate asks for both the frame\u2019s own window and the runtime\u2019s origin: five messages with one condition wrong (three from the frame\u2019s own window with another origin, one with the right origin from the editor\u2019s window, one with the right origin and no window) leave no trace, and the same message with both right is let in, as a control (it is counted by its shape)',
    leaked === 0 && letIn === 1 && (await stage()).phase === 'running',
    `let in by the wrong ones: ${leaked}; let in with both right: ${letIn}; phase ${(await stage()).phase}`,
  );
  await ed.press('.play-bar button', 'Restart');
  await running();
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library');
  await sleep(300);
  report.check(
    A,
    'leaving the project while the game runs takes the frame away',
    ed.page.frames().every((f) => !f.url().startsWith(`${runtimeOrigin}/`)) && (await ed.page.$$eval('iframe', (l) => l.length)) === 0,
    `frames: ${ed.page
      .frames()
      .map((f) => f.url().slice(0, 40))
      .join(', ')}`,
  );
  await context.close();
  await playOnPhone(browser, base);
}

/** The same on a phone: the buttons are in the bottom bar, the console is a sheet, and the game fits the screen. */
async function playOnPhone(browser: Browser, base: string): Promise<void> {
  const A = 'play (phone)';
  const context = await fresh(browser);
  const ed = await openEditor(context, base, { viewport: PHONE });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Coin Run');
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 20_000 });
  const stage = (): Promise<{ phase: string; tick: number }> =>
    ed.page.$eval('.play-stage', (e) => ({ phase: (e as HTMLElement).dataset.phase ?? '', tick: Number((e as HTMLElement).dataset.tick || -1) }));
  const small = (selector: string): Promise<string[]> =>
    ed.page.$$eval(selector, (l) =>
      l
        .map((b) => ({ n: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 20), r: b.getBoundingClientRect() }))
        .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
        .map(({ n, r }) => `${n} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`),
    );
  const tabsSmall = await small('.tabs button');
  report.check(
    A,
    'the bottom bar has the five places, each at least 44 x 44 CSS pixels',
    (await ed.page.$$eval('.tabs button', (b) => b.length)) === 5 && tabsSmall.length === 0 && (await ed.find('.tabs button', 'Play')) !== undefined,
    tabsSmall.join('; ') || 'none smaller',
  );
  await ed.press('.tabs button', 'Play');
  await waitFor(stage, (s) => s.phase === 'running' && s.tick > 10, 30_000, 'the game on the phone');
  const barSmall = await small('.play-bar button, .play-bar select');
  const overflow = await ed.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  const area = await ed.page.$eval('.play-stage', (e) => {
    const r = e.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  report.check(
    A,
    'Play works on a phone-sized screen: the game runs, every control above it is at least 44 x 44 CSS pixels, and nothing sticks out sideways',
    barSmall.length === 0 && overflow.scroll <= overflow.width && area.w >= 380 && area.h >= 300,
    `${barSmall.join('; ') || 'no small control'}; page ${overflow.scroll} px wide in a ${overflow.width} px window; the game area is ${area.w} x ${area.h}`,
  );
  await ed.page.screenshot({ path: shotPath('play-phone.png') });

  // -- the game's own on-screen controls, worked with fingers ------------------------------------------------------------------
  // On a touch screen the game page shows a stick (the left half of the picture, drawn while a finger is on it) and round buttons;
  // the editor says "touch screen" to the frame because a browser's touch emulation does not reach a frame on another site.
  const gameFrame = ed.page.frames().find((f) => !f.detached && f.url().includes('/run.html'));
  const controls = await gameFrame?.evaluate(() => {
    const root = document.querySelector('.r32-touch');
    const kids = root ? ([...root.children] as HTMLElement[]) : [];
    const box = (e: HTMLElement) => {
      const r = e.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    };
    return {
      present: root !== null,
      zone: kids[0] ? box(kids[0]) : undefined,
      buttons: kids.slice(1).map((e) => ({ name: (e.textContent ?? '').trim(), ...box(e) })),
      frameWidth: innerWidth,
      frameHeight: innerHeight,
    };
  });
  const frameAt = await ed.page.$eval('.play-frame', (e) => {
    const r = e.getBoundingClientRect();
    return { x: r.left, y: r.top };
  });
  const jumpButton = controls?.buttons.find((b) => b.name === 'jump');
  const badButtons = (controls?.buttons ?? []).filter(
    (b) => b.w < 43.5 || b.h < 43.5 || b.x < 0 || b.y < 0 || b.x + b.w > (controls?.frameWidth ?? 0) || b.y + b.h > (controls?.frameHeight ?? 0),
  );
  report.check(
    A,
    'on a touch screen the game shows its on-screen controls: a stick area on the left half and round buttons, each button at least 44 x 44 CSS pixels and inside the frame',
    controls?.present === true &&
      controls.zone !== undefined &&
      controls.zone.w >= controls.frameWidth * 0.45 &&
      controls.buttons.length >= 2 &&
      jumpButton !== undefined &&
      badButtons.length === 0,
    controls
      ? `stick area ${controls.zone?.w.toFixed(0)} x ${controls.zone?.h.toFixed(0)} in a frame of ${controls.frameWidth} x ${controls.frameHeight}; buttons: ${controls.buttons.map((b) => `${b.name} ${b.w.toFixed(0)}x${b.h.toFixed(0)}`).join(', ')}; outside or small: ${badButtons.map((b) => b.name).join(', ') || 'none'}`
      : 'the game frame was not found',
  );
  const touchCdp = await ed.page.createCDPSession();
  const finger = async (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]): Promise<void> => {
    await touchCdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  };
  const player = async (): Promise<number[]> =>
    ed.page.$eval('.play-stage', (e) => {
      try {
        return (JSON.parse((e as HTMLElement).dataset.status || '{}') as { player?: number[] }).player ?? [];
      } catch {
        return [];
      }
    });
  if (controls?.zone && jumpButton) {
    // The stick: a finger down on the left half, then dragged to the right, moves the player to the right; lifting it stops the player.
    const zoneMid = { x: frameAt.x + controls.zone.x + controls.zone.w * 0.3, y: frameAt.y + controls.zone.y + controls.zone.h * 0.5 };
    const x0 = (await player())[0] ?? Number.NaN;
    await finger('touchStart', [zoneMid]);
    for (let i = 1; i <= 4; i++) await finger('touchMove', [{ x: zoneMid.x + i * 14, y: zoneMid.y }]);
    const moved = await waitFor(player, (p) => (p[0] ?? 0) > x0 + 12, 8000, 'the player to move right under the stick').catch((e: unknown) => e as Error);
    const knobShown = await gameFrame?.evaluate(() => {
      const k = document.querySelector('.r32-touch > div > div') as HTMLElement | null;
      return k !== null && getComputedStyle(k).display !== 'none';
    });
    await finger('touchEnd', []);
    await sleep(500);
    const stopAt = (await player())[0] ?? Number.NaN;
    await sleep(700);
    const stoppedAt = (await player())[0] ?? Number.NaN;
    report.check(
      A,
      'a finger dragged right on the left half of the game moves the player right, shows the stick knob while down, and lifting the finger stops the player',
      !(moved instanceof Error) && knobShown === true && Math.abs(stoppedAt - stopAt) < 0.5,
      moved instanceof Error
        ? moved.message
        : `x ${x0.toFixed(1)} -> ${(moved[0] ?? 0).toFixed(1)} while down; knob shown: ${knobShown}; after lifting, x ${stopAt.toFixed(1)} then ${stoppedAt.toFixed(1)}`,
    );
    // The jump button: a finger on it lifts the player off the ground.
    const y0 = (await player())[1] ?? Number.NaN;
    await finger('touchStart', [{ x: frameAt.x + jumpButton.x + jumpButton.w / 2, y: frameAt.y + jumpButton.y + jumpButton.h / 2 }]);
    const jumped = await waitFor(player, (p) => (p[1] ?? 1e9) < y0 - 4, 5000, 'the player to jump').catch((e: unknown) => e as Error);
    await finger('touchEnd', []);
    report.check(
      A,
      'a finger on the jump button makes the player jump',
      !(jumped instanceof Error),
      jumped instanceof Error ? jumped.message : `y ${y0.toFixed(1)} -> ${(jumped[1] ?? 0).toFixed(1)} while the finger was down`,
    );
  } else {
    report.check(A, 'the stick and the jump button can be worked with fingers', false, 'the controls were not found, so no finger was put on them');
  }
  await ed.page.screenshot({ path: shotPath('play-phone-touched.png') });
  const consoleBefore = await ed.page.$eval('.strip .console-toggle', (b) => b.getAttribute('aria-pressed'));
  await ed.press('.strip button', 'Console');
  try {
    await ed.wait('.sheet .console .line');
  } catch (e) {
    const seen = await ed.page.evaluate(() => ({
      pressed: document.querySelector('.strip .console-toggle')?.getAttribute('aria-pressed'),
      sheet: document.querySelector('.sheet') !== null,
      lines: document.querySelectorAll('.console .line').length,
    }));
    throw new Error(
      `the Console tab showed no lines (before the press its state was ${consoleBefore}; now ${JSON.stringify(seen)}): ${e instanceof Error ? e.message.slice(0, 60) : e}`,
    );
  }
  const sheet = await ed.page.$$eval('.sheet .console .line', (l) => l.map((x) => (x as HTMLElement).innerText));
  const sheetOpen = await ed.page.$eval('.strip .console-toggle', (b) => b.getAttribute('aria-pressed'));
  await ed.page.click('.sheet button[aria-label="Close the console"]');
  await ed.frames(2);
  report.check(
    A,
    'the Console tab opens the console as a sheet over the game, with the same lines, and closing it shows the game again',
    sheet.length > 0 &&
      /^Started Coin Run/.test(sheet[0] ?? '') &&
      sheetOpen === 'true' &&
      (await ed.page.$('.sheet')) === null &&
      (await stage()).phase === 'running',
    `sheet: ${JSON.stringify(sheet).slice(0, 140)}`,
  );
  await ed.press('.tabs button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 5000, 'the game screen to go');

  // A script that does not compile: the console sheet opens by itself, because that is where the reason is.
  const url = ed.page.url();
  const original = await ed.readFile('scripts/player.ts');
  await ed.writeFile('scripts/player.ts', `${original}\nconst broken: number = 'text';\n`);
  await ed.page.goto('about:blank');
  await ed.page.goto(url, { waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.press('.tabs button', 'Play');
  await ed.wait('.sheet .console .line.error');
  const err = await ed.page.$$eval('.sheet .console .line.error', (l) => l.map((x) => (x as HTMLElement).innerText));
  report.check(
    A,
    'a script that does not compile brings the console sheet up by itself, with the file, line and column',
    err.length === 1 && /^scripts\/player\.ts:\d+:\d+ TS2322/.test(err[0] ?? ''),
    JSON.stringify(err).slice(0, 200),
  );
  report.check(
    A,
    'the phone run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

// -- script -----------------------------------------------------------------------------------------------

/** What the script checks read and do in the code editor, for a page. */
function codeKit(ed: Ed) {
  const status = (): Promise<string> => ed.page.$eval('.code-status', (e) => (e as HTMLElement).innerText).catch(() => '');
  const waitStatus = (re: RegExp, ms = 20_000): Promise<string> => waitFor(status, (v) => re.test(v), ms, `the script's status to match ${re}`);
  /**
   * How many of a kind of thing the code editor draws, once it has drawn what it is going to: the status line is the page's own and shows the new
   * problem count a moment before CodeMirror has put its markers in the gutter (its gutters are drawn in the view's next measure). Gives the last
   * count it saw after three seconds, so that a row that is wrong fails with the number and does not stop the group.
   */
  const drawn = async (selector: string, want: (n: number) => boolean): Promise<number> => {
    const end = Date.now() + 3000;
    let n = await ed.page.$$eval(selector, (m) => m.length);
    while (!want(n) && Date.now() < end) {
      await sleep(50);
      n = await ed.page.$$eval(selector, (m) => m.length);
    }
    return n;
  };
  /** The text of the code editor, line by line as CodeMirror draws it (innerText would add a line break for every empty line). */
  const doc = (): Promise<string> => ed.page.$$eval('.cm-content .cm-line', (l) => l.map((x) => x.textContent ?? '').join('\n'));
  /** The text of the cursor's line before the cursor (so "where is the cursor" does not depend on how CodeMirror splits the line into pieces). */
  const caretBefore = (): Promise<string> =>
    ed.page.evaluate(() => {
      const sel = document.getSelection();
      const line = sel?.anchorNode?.parentElement?.closest('.cm-line');
      if (!sel?.anchorNode || !line) return '(no cursor in the text)';
      const r = document.createRange();
      r.setStart(line, 0);
      r.setEnd(sel.anchorNode, sel.anchorOffset);
      return r.toString();
    });
  const activeLine = (): Promise<string> => ed.page.$eval('.cm-activeLine', (e) => (e as HTMLElement).innerText).catch(() => '');
  const type = async (text: string): Promise<void> => {
    await ed.page.keyboard.type(text);
  };
  const key = async (k: Parameters<Ed['page']['keyboard']['press']>[0], mods: ('Control' | 'Shift')[] = []): Promise<void> => {
    for (const m of mods) await ed.page.keyboard.down(m);
    await ed.page.keyboard.press(k);
    for (const m of [...mods].reverse()) await ed.page.keyboard.up(m);
  };
  const focusInText = (): Promise<boolean> => ed.page.evaluate(() => document.activeElement?.closest('.cm-editor') != null);
  return { status, waitStatus, drawn, doc, caretBefore, activeLine, type, key, focusInText };
}

/** Controls matching `selector` that are smaller than 44 x 44 CSS pixels, as "name WxH". */
function tooSmall(ed: Ed, selector: string): Promise<string[]> {
  return ed.page.$$eval(selector, (l) =>
    l
      .map((b) => ({ n: (b.getAttribute('aria-label') ?? b.textContent ?? '').trim().slice(0, 20), r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.width < 43.5 || r.height < 43.5)
      .map(({ n, r }) => `${n} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`),
  );
}

async function script(browser: Browser, base: string): Promise<void> {
  const A = 'script';
  const context = await fresh(browser);
  const ed = await openEditor(context, base);
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await createEmpty(ed, 'Script test', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  await ed.waitText('.save-status', 'Saved');

  const { waitStatus, status, drawn, doc, caretBefore, activeLine, type, key, focusInText } = codeKit(ed);
  const toasts = (): Promise<string> => ed.page.$$eval('.toast', (l) => l.map((e) => e.textContent ?? '').join(' | '));
  const fileUntil = async (path: string, ok: (text: string) => boolean, timeout = 8000): Promise<string> => {
    const end = Date.now() + timeout;
    let last = '';
    while (Date.now() < end) {
      last = await ed.readFile(path).catch(() => '');
      if (ok(last)) return last;
      await sleep(80);
    }
    return last;
  };
  const resources = (): Promise<string[]> =>
    ed.page.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .map((r) => r.name)
        .filter((n) => n.includes('code-editor')),
    );
  const template = scriptTemplate('Spinner');
  const lastLine = template.split('\n').length;

  // The list, and a new script.
  await ed.place('code');
  await ed.wait('.toolbar button');
  const emptyNote = await ed.page.$eval('.panel.list .panel-body', (e) => (e as HTMLElement).innerText);
  const early = await resources();
  report.check(
    A,
    'the Scripts tab of a new project has no scripts and says what to do; the code editor has not been loaded yet (it loads when a script is first opened)',
    /no scripts yet/.test(emptyNote) && early.length === 0 && (await ed.page.$('.cm-editor')) === null,
    `list says: ${emptyNote.replace(/\s+/g, ' ').slice(0, 90)}; code editor files fetched so far: ${early.length}`,
  );
  await ed.press('.toolbar button', 'New script');
  await ed.wait('.dialog');
  await ed.type('.dialog input[type=text]', 'Spinner');
  await ed.wait('.code .cm-content', 20_000);
  await waitStatus(/No problems/);
  const files = await resources();
  const opened = await doc();
  let stored = await fileUntil('scripts/spinner.ts', (t) => t === template);
  let project = await ed.savedUntil((p) => (p as unknown as { assets: { id: string }[] }).assets.some((a) => a.id === 'spinner-script'));
  const asset = (project as unknown as { assets: { id: string; kind: string; source: string }[] }).assets.find((a) => a.id === 'spinner-script');
  report.check(
    A,
    'New script asks for a name and makes scripts/spinner.ts from a template together with the asset spinner-script, opens it in the code editor (CodeMirror, fetched now), and the compiler finds no problem in the template',
    opened.includes('export default class Spinner extends Behavior') &&
      stored === template &&
      asset?.kind === 'script' &&
      asset.source === 'scripts/spinner.ts' &&
      files.length === 1 &&
      (await ed.page.$eval('.code-name', (e) => e.textContent)) === 'scripts/spinner.ts',
    `file stored: ${stored === template ? 'the template' : JSON.stringify(stored.slice(0, 60))}; asset: ${JSON.stringify(asset)}; fetched: ${files.map((f) => f.split('/').pop()).join(', ')}`,
  );
  await ed.page.screenshot({ path: shotPath('script-desktop.png') });

  // Typing: a mistake is drawn in the text and listed; a burst of typing is one change.
  await ed.page.click('.cm-content');
  await key('End', ['Control']);
  const undoBefore = await ed.page.$eval('.topbar button[aria-label^="Undo"]', (b) => b.getAttribute('aria-label'));
  await type("const broken: number = 'text';");
  const problemStatus = await waitStatus(/1 problem/);
  const row = await ed.page.$eval('.problems li button', (b) => (b as HTMLElement).innerText.replace(/\s+/g, ' '));
  const marks = await drawn('.cm-lint-marker-error', (n) => n === 1);
  const ranges = await drawn('.cm-lintRange-error', (n) => n >= 1);
  stored = await fileUntil('scripts/spinner.ts', (t) => t.includes("const broken: number = 'text';"));
  const undoAfter = await ed.page.$eval('.topbar button[aria-label^="Undo"]', (b) => b.getAttribute('aria-label'));
  report.check(
    A,
    'typing a mistake with the keyboard shows "1 problem", a marker in the gutter, the word underlined and a row "line:column message code" under the text; the file is stored with the typed text',
    problemStatus === '1 problem' &&
      marks === 1 &&
      ranges >= 1 &&
      new RegExp(`^${lastLine}:7 .*not assignable to type 'number'.* TS2322$`).test(row) &&
      stored.endsWith("const broken: number = 'text';"),
    `status "${problemStatus}"; markers ${marks}, underlined ${ranges}; row "${row}"; stored ends with: ${JSON.stringify(stored.slice(-40))}`,
  );
  report.check(
    A,
    'the whole burst of typing is one change of the project: the Undo button now reads "Undo change script scripts/spinner.ts"',
    /^Undo change script scripts\/spinner\.ts$/.test(undoAfter ?? '') && undoBefore !== undoAfter,
    `before typing: ${undoBefore}; after: ${undoAfter}`,
  );

  // The project's own Undo and Redo take the burst back and bring it again, and the editor shows it.
  await ed.page.click('.topbar button[aria-label^="Undo"]');
  await waitFor(doc, (t) => !t.includes('broken'), 8000, 'the editor to show the text before the typing');
  const afterUndo = await waitStatus(/No problems/);
  const undone = await doc();
  await ed.page.click('.topbar button[aria-label^="Redo"]');
  await waitFor(doc, (t) => t.includes('broken'), 8000, 'the editor to show the typing again');
  const afterRedo = await waitStatus(/1 problem/);
  report.check(
    A,
    'the top bar\u2019s Undo takes back the typing (the editor shows the earlier text, no problems) and Redo brings it again with its problem',
    !undone.includes('broken') && undone.includes('export default class Spinner') && afterUndo === 'No problems' && afterRedo === '1 problem',
    `after Undo: "${afterUndo}", ${undone.includes('broken') ? 'still has the typing' : 'text as before'}; after Redo: "${afterRedo}"`,
  );

  // Fixing it by typing.
  await ed.page.click('.cm-content');
  await key('End', ['Control']);
  await key('Home', ['Shift']);
  await key('Backspace');
  await waitStatus(/No problems/);
  const fixed = await fileUntil('scripts/spinner.ts', (t) => !t.includes('broken'));
  report.check(
    A,
    'deleting the mistake with the keyboard clears the problem (status, marker, list) and the stored file has no trace of it',
    (await drawn('.cm-lint-marker-error', (n) => n === 0)) === 0 && (await ed.page.$('.problems')) === null && !fixed.includes('broken'),
    `status: ${await status()}; stored has "broken": ${fixed.includes('broken')}`,
  );

  // Suggestions from the script API, then the keyboard way out.
  await key('End', ['Control']);
  await key('ArrowUp');
  await key('ArrowUp');
  await key('ArrowUp');
  await key('End');
  await key('Enter');
  await type('world.');
  await ed.page.waitForSelector('.cm-tooltip-autocomplete li', { timeout: 8000 });
  const offered = await ed.page.$$eval('.cm-tooltip-autocomplete li', (l) => l.map((x) => (x.textContent ?? '').trim()));
  await key('Escape');
  await ed.frames(2);
  const gone = (await ed.page.$('.cm-tooltip-autocomplete')) === null;
  report.check(
    A,
    'typing "world." offers the members of the script API (find, spawn, loadScene...) with their signatures, and Escape closes the list',
    ['find', 'spawn', 'loadScene', 'withTag'].every((n) => offered.some((o) => o.startsWith(n))) && gone,
    `offered: ${offered.slice(0, 7).join(' | ').slice(0, 200)}`,
  );
  // The editor's own undo (Ctrl+Z) takes the typing back, step by step, to the template.
  for (let i = 0; i < 8 && (await doc()).trimEnd() !== template.trimEnd(); i++) await key('z', ['Control']);
  await waitStatus(/No problems/);
  const before = await doc();
  await key('Tab');
  const tabbed = await doc();
  const stayed = await focusInText();
  await key('z', ['Control']);
  await key('Escape');
  await key('Tab');
  await ed.frames(2);
  const left = !(await focusInText());
  report.check(
    A,
    'Tab indents inside the text and keeps the focus there, and Escape then Tab moves the focus on to the next control (the keyboard is not trapped)',
    tabbed !== before && stayed && left,
    `Tab changed the text: ${tabbed !== before}; focus stayed in the text: ${stayed}; Escape then Tab left it: ${left}`,
  );
  await waitFor(status, (v) => /No problems/.test(v), 20_000, 'the script to settle');

  // Attaching the script to an entity and playing it.
  await ed.place('scene');
  await ed.addThing('Empty 2D entity');
  await ed.page.click('.add-component > button');
  await ed.press('.menu button.choice', 'Script');
  await ed.wait('[id="f-Script.script"]');
  project = await ed.savedUntil((p) => componentOf(p, 'Entity', 'Script')?.script === 'spinner-script');
  const attached = componentOf(project, 'Entity', 'Script');
  report.check(
    A,
    'Add component \u2192 Script on a new entity picks the script asset the person made, and the stored entity refers to it',
    attached?.script === 'spinner-script',
    `stored: ${JSON.stringify(attached)}`,
  );
  await ed.press('.topbar button', 'Play');
  const stage = (): Promise<{ phase: string; tick: number }> =>
    ed.page.$eval('.play-stage', (e) => ({ phase: (e as HTMLElement).dataset.phase ?? '', tick: Number((e as HTMLElement).dataset.tick || -1) }));
  await waitFor(stage, (v) => v.phase === 'running' && v.tick >= 0, 30_000, 'the game to run');
  const lines = await waitFor(
    () => ed.page.$$eval('.console .line', (l) => l.map((x) => (x as HTMLElement).innerText)),
    (l) => l.some((x) => x.includes('Entity started')),
    10_000,
    'the script\u2019s log line in the console',
  ).catch(() => ed.page.$$eval('.console .line', (l) => l.map((x) => (x as HTMLElement).innerText)));
  report.check(
    A,
    'Play with the script attached: the script\u2019s own log line "Entity started" appears in the console, and the code editor made way for the game',
    lines.some((l) => l.includes('Entity started')) && !(await ed.shown('.code')),
    `console: ${JSON.stringify(lines).slice(0, 200)}`,
  );
  await ed.press('.topbar button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 5000, 'the game screen to go');

  // A script that does not compile: Play says so in the console, and the console line opens the script at that place.
  await ed.place('code');
  await ed.press('.script-open', 'spinner');
  await ed.wait('.code .cm-content');
  await ed.page.click('.cm-content');
  await key('End', ['Control']);
  await type("const broken: number = 'text';");
  await waitStatus(/1 problem/);
  await ed.press('.topbar button', 'Play');
  await ed.wait('.console .line.error');
  const errorLine = await ed.page.$eval('.console .line.error', (e) => (e as HTMLElement).innerText);
  const noGame = !(await ed.shown('.code'));
  await ed.press('.console .line.error button', 'scripts/spinner.ts');
  await ed.wait('.code .cm-content');
  const caret = await waitFor(caretBefore, (t) => t === 'const ', 8000, 'the cursor to be on the word with the error').catch(caretBefore);
  report.check(
    A,
    'Play with a mistake in the script does not start the game and writes "file:line:column code message" in the console; clicking that line opens the script with the cursor on the word it names',
    new RegExp(`^scripts/spinner\\.ts:${lastLine}:7 TS2322`).test(errorLine) && noGame && caret === 'const ',
    `console line: ${errorLine.slice(0, 80)}; the cursor is after "${caret}" on the line "${await activeLine()}"`,
  );
  await key('Home');
  await key('End', ['Shift']);
  await key('Backspace');
  await waitStatus(/No problems/);
  await ed.press('.topbar button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 5000, 'the game screen to go');

  // A script that throws while the game runs: the console line opens the script at the throwing line.
  await ed.page.click('.cm-content');
  await key('End', ['Control']);
  await key('Home', ['Control']);
  // Below the first line of onStart.
  const above = template.split('\n').findIndex((l) => l.includes('log.info(')) + 1;
  for (let i = 1; i < above; i++) await key('ArrowDown');
  await key('End');
  await key('Enter');
  await type("throw new Error('boom from the check');");
  // Play at once, before the typed text has reached the project (it gets there a moment after the typing stops): Play sends it first.
  const typedAt = Date.now();
  await ed.press('.topbar button', 'Play');
  const pressedAfter = Date.now() - typedAt;
  // The console still shows the last run's error for a moment after Play is pressed, so what is waited for is the throw itself.
  const errorLines = (): Promise<string[]> => ed.page.$$eval('.console .line.error', (l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')));
  const reported = await waitFor(errorLines, (l) => l.some((x) => /boom from the check/.test(x)), 30_000, 'the throw to be reported').catch(() => undefined);
  const thrown = reported?.find((x) => /boom from the check/.test(x)) ?? (await errorLines()).join(' | ');
  if (reported === undefined) {
    report.check(
      A,
      'a script that throws while the game runs, typed and played at once (Play sends the typed text to the project first): the console says where (file, line, column, callback), and clicking it opens the script on the throwing line',
      false,
      `Play pressed ${pressedAfter} ms after the last key; the throw was never reported; the console shows: ${thrown.slice(0, 200)}`,
    );
    throw new Error('the game never reported the throw that was typed just before Play');
  }
  await ed.press('.console .line.error button', 'scripts/spinner.ts');
  await ed.wait('.code .cm-content');
  // The cursor still stands behind the typed line, so what is waited for is the place that the console names.
  await waitFor(caretBefore, (t) => t === '    throw ', 8000, 'the cursor to be on the throwing line').catch(() => undefined);
  report.check(
    A,
    'a script that throws while the game runs, typed and played at once (Play sends the typed text to the project first): the console says where (file, line, column, callback), and clicking it opens the script on the throwing line',
    thrown.includes(`scripts/spinner.ts:${above + 1}:11`) &&
      /boom from the check/.test(thrown) &&
      (await activeLine()).includes('throw new Error') &&
      (await caretBefore()) === '    throw ',
    `Play pressed ${pressedAfter} ms after the last key; console: ${thrown.slice(0, 160)}; the cursor is after "${await caretBefore()}"`,
  );
  await ed.press('.topbar button', 'Stop').catch(() => undefined);

  // Deleting: a script that an entity uses stays; one that nothing uses goes, and Undo brings it back.
  await ed.place('scene');
  await ed.until(() => !document.querySelector<HTMLElement>('.code')?.offsetParent, 5000, 'the code editor to close');
  await ed.place('code');
  await ed.page.click('button[aria-label="Delete spinner"]');
  await ed.wait('.toast.error');
  const refused = await toasts();
  const stillThere = (await ed.page.$$('.script-list li')).length === 1;
  report.check(
    A,
    'deleting a script that an entity uses is refused with the entity\u2019s name and what to do first; the script stays',
    /Entity uses spinner\. Remove the Script component first/.test(refused) && stillThere,
    `message: ${refused.slice(0, 120)}; scripts listed: ${(await ed.page.$$('.script-list li')).length}`,
  );
  await ed.place('scene');
  await ed.pickThing('Entity');
  await ed.page.click('button[aria-label="Remove Script"]');
  await ed.place('code');
  await ed.page.click('button[aria-label="Delete spinner"]');
  await ed.until(() => document.querySelectorAll('.script-list li').length === 0, 5000, 'the script to leave the list');
  const deletedToast = (await ed.page.$$eval('.toast', (l) => l.map((e) => e.textContent ?? ''))).at(-1) ?? '';
  // The person deleted it, so the save that takes the file out of the storage asks nothing more (ADR 0025).
  project = await ed.savedUntil((p) => !(p as unknown as { assets: { id: string }[] }).assets.some((a) => a.id === 'spinner-script'));
  const gone2 = await fileUntil('scripts/spinner.ts', (t) => t === '', 6000);
  const question = await ed.find('.bar button', 'Save anyway');
  const undoLabel = await ed.page.$eval('.topbar button[aria-label^="Undo"]', (b) => b.getAttribute('aria-label'));
  await ed.page.click('.topbar button[aria-label^="Undo"]');
  await ed.wait('.script-list li');
  const restored = await fileUntil('scripts/spinner.ts', (t) => t.includes('class Spinner'));
  project = await ed.savedUntil((p) => (p as unknown as { assets: { id: string }[] }).assets.some((a) => a.id === 'spinner-script'));
  report.check(
    A,
    'a script that nothing uses is deleted at once (the message says so and offers Undo), and the file and the asset leave the storage with the next save, without another question; the top bar\u2019s Undo brings back both',
    /Deleted spinner/.test(deletedToast) &&
      question === undefined &&
      gone2 === '' &&
      /^Undo delete script scripts\/spinner\.ts$/.test(undoLabel ?? '') &&
      restored.includes('class Spinner') &&
      (project as unknown as { assets: { id: string }[] }).assets.some((a) => a.id === 'spinner-script'),
    `message: ${deletedToast.slice(0, 40)}; ${question ? 'a question was asked' : 'no question'}; the stored file was ${gone2 === '' ? 'gone' : 'still there'}; Undo button: "${undoLabel}"; after Undo the file is ${restored.includes('class Spinner') ? 'back' : 'missing'}`,
  );
  const violations = await ed.violations();
  report.check(
    A,
    'the whole run was clean: no console errors or warnings (the game\u2019s own error was a console line, not a browser error), no failed requests, no policy violations',
    violations.length === 0 && ed.problems.filter((p) => !/boom from the check/.test(p)).length === 0,
    `policy violations: ${violations.length}; ${clean(ed)}`,
  );
  await context.close();
}

async function scriptOnPhone(browser: Browser, base: string): Promise<void> {
  const A = 'script (phone)';
  const context = await fresh(browser);
  const ed = await openEditor(context, base, { viewport: PHONE });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await createEmpty(ed, 'Phone scripts', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  await ed.waitText('.save-status', 'Saved');
  const { status, waitStatus, doc, caretBefore, type, focusInText } = codeKit(ed);

  await ed.place('code');
  await ed.list();
  await ed.wait('.sheet .toolbar button');
  const listSmall = await tooSmall(ed, '.tabs button, .strip button, .sheet .toolbar button, .sheet .panel-head button');
  await ed.press('.sheet .toolbar button', 'New script');
  await ed.wait('.dialog');
  await ed.type('.dialog input[type=text]', 'Phone');
  await ed.wait('.code .cm-content', 20_000);
  await waitStatus(/No problems/);
  const sheetGone = (await ed.page.$('.sheet')) === null;
  const headSmall = await tooSmall(ed, '.code-head button');
  const keysSmall = await tooSmall(ed, '.keys button');
  const keyCount = await ed.page.$$eval('.keys button', (b) => b.length);
  const overflow = await ed.page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  const area = await ed.page.$eval('.code', (e) => {
    const r = e.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  const fontSize = await ed.page.$eval('.cm-content', (e) => getComputedStyle(e).fontSize);
  report.check(
    A,
    'the Scripts tab and New script work from the bottom bar\u2019s Scene sheet; the sheet makes way for the code; the controls (tabs, close, 11 extra keys) are at least 44 x 44 CSS pixels; nothing sticks out sideways; the text is 16 px or larger',
    listSmall.length === 0 &&
      sheetGone &&
      headSmall.length === 0 &&
      keysSmall.length === 0 &&
      keyCount === 11 &&
      overflow.scroll <= overflow.width &&
      area.w === 390 &&
      area.h >= 400 &&
      Number.parseFloat(fontSize) >= 16,
    `small controls: ${[...listSmall, ...headSmall, ...keysSmall].join('; ') || 'none'}; sheet closed: ${sheetGone}; ${keyCount} keys; page ${overflow.scroll} px in a ${overflow.width} px window; code area ${area.w} x ${area.h}; text ${fontSize}`,
  );
  await ed.page.screenshot({ path: shotPath('script-phone.png') });

  // The extra keys put text at the cursor and leave the focus in the text (so a soft keyboard would stay up).
  await ed.page.click('.cm-content');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('End');
  await ed.page.keyboard.up('Control');
  const before = await doc();
  await ed.page.click('.keys button[aria-label="Parentheses"]');
  const withPair = await doc();
  const focusKept = await focusInText();
  await ed.page.click('.keys button[aria-label="Undo typing"]');
  const afterUndo = await doc();
  await ed.page.click('.keys button[aria-label="Redo typing"]');
  const afterRedo = await doc();
  await ed.page.click('.keys button[aria-label="Undo typing"]');
  report.check(
    A,
    'the Parentheses key types "()" at the cursor, the focus stays in the text, and the Undo and Redo keys take it back and bring it again',
    withPair === `${before}()` && focusKept && afterUndo === before && afterRedo === `${before}()`,
    `after the key: ${JSON.stringify(withPair.slice(-12))}; focus in the text: ${focusKept}; after Undo: ${afterUndo === before ? 'as before' : 'different'}; after Redo: ${afterRedo === `${before}()` ? 'again' : 'different'}`,
  );

  // A mistake typed with the keyboard: its row is big enough to tap, and tapping it puts the cursor there.
  await type("const broken: number = 'text';");
  await waitStatus(/1 problem/);
  const rowSmall = await tooSmall(ed, '.problems li button');
  await ed.page.click('.cm-content');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('Home');
  await ed.page.keyboard.up('Control');
  await ed.page.click('.problems li button');
  await ed.frames(2);
  const caret = await caretBefore();
  report.check(
    A,
    'a problem is a row of at least 44 x 44 CSS pixels with line, column, message and code; tapping it puts the cursor on the word',
    rowSmall.length === 0 && caret === 'const ' && /^1 problem$/.test(await status()),
    `row small: ${rowSmall.join('; ') || 'no'}; the cursor is after "${caret}"`,
  );

  // Play with the mistake: the console sheet opens by itself, and tapping its line opens the script at the place.
  await ed.press('.tabs button', 'Play');
  await ed.wait('.sheet .console .line.error');
  const line = await ed.page.$eval('.sheet .console .line.error', (e) => (e as HTMLElement).innerText);
  const codeGone = !(await ed.shown('.code'));
  await ed.press('.sheet .console .line.error button', 'scripts/phone.ts');
  await ed.wait('.code .cm-content');
  await ed.until(() => document.querySelector('.sheet') === null, 5000, 'the console sheet to make way');
  await waitFor(caretBefore, (t) => t === 'const ', 8000, 'the cursor to be on the word in error');
  report.check(
    A,
    'Play with the mistake brings the console up; tapping the line closes the console and opens the script with the cursor on the word',
    /^scripts\/phone\.ts:\d+:7 TS2322/.test(line) && codeGone && (await ed.page.$('.sheet')) === null,
    `console line: ${line.slice(0, 70)}; the cursor is after "${await caretBefore()}"`,
  );
  report.check(
    A,
    'the phone run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

// -- main -------------------------------------------------------------------------------------------------

let site = await serveSite({ shellDir, runtimeDir: `${root}dist/runtime` });
const ports = { shell: Number(new URL(site.shellOrigin).port), runtime: Number(new URL(site.runtimeOrigin).port) };
const base = site.shellOrigin;
const browser = await launch();
try {
  const groups: Record<string, () => Promise<void>> = {
    shell: () =>
      shell(
        browser,
        base,
        async () => {
          site = await serveSite({ shellDir, runtimeDir: `${root}dist/runtime`, shellPort: ports.shell, runtimePort: ports.runtime });
        },
        () => site.close(),
      ),
    storage: () => storage(browser, base),
    flow: () => flow(browser, base),
    edit: () => edit(browser, base),
    viewport: () => viewport(browser, base),
    viewport3d: async () => {
      await viewport3d(browser, base, report, clean);
      await viewport3dTouch(browser, base, report, clean);
    },
    characters: async () => {
      await characters(browser, base, report, clean);
      await characterByHand(browser, base, report, clean);
      await heroAtOnce(browser, base, report, clean);
      await charactersTouch(browser, base, report, clean);
    },
    films: () => films(browser, base, report, clean),
    directed: () => directed(browser, base, report, clean),
    assets: () => assets(browser, base, report, clean),
    sprites: async () => {
      await sprites(browser, base, report, clean);
      await spritesTouch(browser, base, report, clean);
    },
    pictures: async () => {
      await pictures(browser, base, report, clean);
      await picturesTouch(browser, base, report, clean);
    },
    models: async () => {
      await models(browser, base, report, clean);
      await modelsTouch(browser, base, report, clean);
    },
    sounds: async () => {
      await sounds(browser, base, report, clean);
      await soundsTouch(browser, base, report, clean);
    },
    figures: async () => {
      await figures(browser, base, report, clean, false);
      await figures(browser, base, report, clean, true);
    },
    tiles: async () => {
      await tiles(browser, base, report, clean);
      await tilesTouch(browser, base, report, clean);
    },
    story: async () => {
      await story(browser, base, report, clean);
      await storyOnPhone(browser, base, report, clean);
    },
    gallery: () => gallery(browser, base, report, clean),
    templates: () => templates(browser, base, report, clean),
    map: async () => {
      await map(browser, base, report, clean);
      await mapLarge(browser, base, report, clean);
      await mapOnPhone(browser, base, report, clean);
      await mapOfTheMoon(browser, base, report, clean);
    },
    languages: async () => {
      await languages(browser, base, report, clean);
      await languagesLarge(browser, base, report, clean);
      await languagesOnPhone(browser, base, report, clean);
    },
    looks: () => looks(browser, base, report, clean),
    saves: () => saves(browser, base, report, clean),
    publish: () => publishing(browser, base, report, clean),
    texts: async () => {
      await texts(browser, base, report, clean);
      await tapped(browser, base, report, clean);
    },
    zip: () => zip(browser, base, report, clean),
    pwa: () => pwa(browser, base, report, clean),
    sweep: () => sweep(browser, base, report, clean),
    scenario: () => scenario(browser, base, report, clean),
    places: () => places(browser, base, report, clean),
    several: () => several(browser, base, report, clean),
    keys: () => keys(browser, base, report, clean),
    crash: () => crash(browser, report, clean),
    phone: () => phone(browser, base),
    play: () => play(browser, base, site.runtimeOrigin),
    script: async () => {
      await script(browser, base);
      await scriptOnPhone(browser, base);
    },
  };
  for (const [name, run] of Object.entries(groups)) {
    if (only && only !== name) continue;
    try {
      await run();
    } catch (e) {
      // The screen the failed step was looking at, and what it said, for whoever reads the failure.
      const last = opened.at(-1);
      const shot = shotPath(`failure-${name}.png`);
      const seen = await last?.page.screenshot({ path: shot }).then(
        () => ` / screenshot: ${shot}`,
        () => '',
      );
      report.check(
        name,
        'the group ran to its end',
        false,
        `${e instanceof Error ? (e.stack ?? e.message).split('\n').slice(0, 4).join(' / ') : String(e)}${seen ?? ''}`,
      );
    }
  }
  report.notVerified(
    'scope',
    'real phones and tablets, touch screens, other browsers (Firefox, Safari), installing the app on a device, a human using it',
    'only headless Chrome with emulated phone sizes was used',
  );
} finally {
  await browser.close().catch(() => undefined);
  await site.close().catch(() => undefined);
  await sleep(50);
}
if (distArg === undefined) {
  report.write(
    `${root}dist/editor-report.md`,
    'Editor checks',
    "A program drives headless Chrome against the real build: it presses buttons and types the way a person would, and reads results from the screen and from the browser's own storage. It is not a human test.",
  );
} else {
  console.log(`\n(run against ${shellDir}: dist/editor-report.md was not written)`);
}
console.log(`\n${report.rows.filter((r) => r.status === 'pass').length} passed, ${report.failed} failed`);
process.exit(report.failed === 0 ? 0 : 1);
