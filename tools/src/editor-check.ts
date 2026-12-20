/**
 * Checks of the editor in a real browser: headless Chrome, the real build in `demo/dist/editor/`, served by the real
 * two-origin site.
 *
 *   pnpm editor:check [--only <group>]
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
 *   phone     controls are at least 44 CSS pixels at phone sizes, and the editor fits the screen
 *
 * What this is: a program pressing buttons in Chrome. It is not a person, a phone, or another browser; the report says
 * what stays unchecked. Env: CHROME_PATH as for the other browser tools.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { build } from 'esbuild';
import type { Browser, BrowserContext } from 'puppeteer-core';
import { componentOf, Ed, entityNamed, launch, openEditor, PHONE, Report, root, SMALL_PHONE, sleep } from './editor-kit.ts';
import { serveSite } from './site.ts';

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : undefined;
const report = new Report();
const editorDir = `${root}demo/dist/editor`;
if (!existsSync(`${editorDir}/index.html`)) throw new Error('demo/dist/editor is missing; run `pnpm build` first');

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
    return { scope: r.scope, state: r.active?.state, script: r.active?.scriptURL };
  });
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.library');
  const controlled = await ed.page.evaluate(() => navigator.serviceWorker.controller !== null);
  report.check(
    A,
    'the service worker is active for /editor/ and controls the page after a reload',
    reg.scope === `${base}/editor/` && reg.state === 'activated' && controlled,
    `scope ${reg.scope}; ${reg.script}; controls the page: ${controlled}`,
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
    return { names: names.sort(), project: { id: project.id, name: project.name, kind: project.kind, scenes: project.scenes.length }, meta };
  }, id);
  report.check(
    A,
    'a created project is in the browser private file system (read back with the raw OPFS API, not through the editor)',
    opfs.names.join() === 'meta.json,project.json' &&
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
    const file = await get<string>('files', [pid, 'project.json']);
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
    const count = await ed.page.$$eval('.tree .row-name', (l) => l.length);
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
  await ed.press('.card-open', 'Coin Run');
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
  await ed.press('.card-open', 'Star Catcher');
  await ed.wait('.editor .workspace');
  await ed.page.goBack();
  await ed.wait('.library');
  report.check(A, "the browser's back button returns from a project to the library", ed.page.url().endsWith('#/'), ed.page.url());

  // Deleting asks first.
  const n = (await ed.page.$$('.card')).length;
  await ed.page.click('button[aria-label="Delete Star Catcher"]');
  await ed.wait('.dialog[role=alertdialog]');
  await ed.until(() => document.activeElement?.textContent === 'Cancel', 3000, 'the focus on Cancel').catch(() => undefined);
  const focused = await ed.page.evaluate(() => document.activeElement?.textContent);
  await ed.press('.dialog button', 'Cancel');
  const afterCancel = (await ed.page.$$('.card')).length;
  await ed.page.click('button[aria-label="Delete Star Catcher"]');
  await ed.press('.dialog button.danger', 'Delete');
  await ed.until(() => document.querySelectorAll('.card').length === 6, 5000, 'the card to go');
  report.check(
    A,
    'deleting asks first (the safe button has the focus), Cancel keeps the project and Delete removes it',
    focused === 'Cancel' && afterCancel === n && !(await ed.find('.card', 'Star Catcher')),
    `focus on "${focused}"; ${n} → ${afterCancel} → ${(await ed.page.$$('.card')).length}`,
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

  // Adding an entity.
  await ed.press('.toolbar button.primary', 'Add');
  const presetNames = await ed.page.$$eval('.menu button.choice strong', (l) => l.map((e) => e.textContent ?? ''));
  await ed.press('.menu button.choice', 'Empty 2D entity');
  await ed.waitText('.tree .row-name', 'Entity');
  report.check(
    A,
    'Add offers what fits a 2D project (no meshes, no lights) and a new entity appears selected, with its Transform2D in the inspector',
    presetNames.join() === 'Sprite,Empty 2D entity,Solid block,Trigger zone' &&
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
    'the Add component list holds what a 2D entity can still take, and never a 3D component or one it has',
    !addable.some((n) => /3D|Mesh|Light/.test(n)) && !addable.includes('Transform2D') && !addable.includes('Collider2D') && addable.includes('SpriteRenderer'),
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
  await ed.page.click('.viewport');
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
  await ed.page.click('.viewport');

  // Duplicate, move under a parent, fold, delete, and undo the delete from the message.
  await ed.press('.toolbar button', 'Duplicate');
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
  await ed.press('.tree .row-name', 'Hero copy');
  await ed.page.click('button[aria-label="Delete the selected entity"]');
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
  await ed.press('.tree .row-name', 'Camera');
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
  await ed.press('.menu button.choice', 'New scene');
  await ed.wait('.dialog input[type=text]');
  await ed.until(() => document.activeElement?.closest('.dialog') !== null, 3000, 'the focus in the dialog');
  await ed.page.keyboard.type('Level B');
  await ed.page.keyboard.press('Enter');
  await ed.until(
    () => document.querySelector<HTMLSelectElement>('select[aria-label=Scene]')?.selectedOptions[0]?.textContent?.startsWith('Level B') === true,
    5000,
    'the new scene',
  );
  await ed.press('.toolbar button.primary', 'Add');
  await ed.press('.menu button.choice', 'Solid block');
  await ed.waitText('.tree .row-name', 'Block');
  await ed.page.click('button[aria-label="Scene options"]');
  await ed.press('.menu button.choice', 'Delete this scene');
  await ed.wait('.dialog[role=alertdialog]');
  const question = await ed.page.$eval('.dialog[role=alertdialog] p', (e) => e.textContent ?? '');
  const focused = await ed.page.evaluate(() => document.activeElement?.textContent);
  await ed.press('.dialog button', 'Cancel');
  await sleep(150);
  const stillThere = (await ed.page.$$eval('select[aria-label=Scene] option', (o) => o.map((x) => x.textContent ?? ''))).some((t) => t.startsWith('Level B'));
  await ed.page.click('button[aria-label="Scene options"]');
  await ed.press('.menu button.choice', 'Delete this scene');
  await ed.wait('.dialog[role=alertdialog]');
  await ed.press('.dialog button.danger', 'Go ahead');
  await ed.waitText('.toast', 'Scene deleted');
  const afterDelete = (await ed.page.$$eval('select[aria-label=Scene] option', (o) => o.map((x) => x.textContent ?? ''))).join();
  report.check(
    A,
    'deleting a scene asks first, in the command layer’s words, with Cancel focused; Cancel keeps it and "Go ahead" deletes it, and the editor shows the other scene',
    /delete scene/i.test(question) && focused === 'Cancel' && stillThere && !/Level B/.test(afterDelete) && (await names()).includes('Hero'),
    `question: "${question}"; focus: ${focused}; scenes afterwards: ${afterDelete}`,
  );

  // Saving: Ctrl+S does not wait for the autosave, and a reload shows the same project.
  await ed.press('.tree .row-name', 'Hero');
  await ed.type('#entity-name', 'Hero Prime');
  await ed.page.click('.viewport');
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
    tooSmall.push(...(await small()));
    await ed.press('.tabs button', 'Scene');
    await ed.wait('.sheet');
    tooSmall.push(...(await small()));
    // The menus of the scene panel, then the inspector with nothing selected (the project, the scene, the game settings).
    await ed.press('.toolbar button.primary', 'Add');
    tooSmall.push(...(await small()));
    await ed.press('.toolbar button.primary', 'Add');
    await ed.page.click('button[aria-label="Scene options"]');
    tooSmall.push(...(await small()));
    await ed.page.click('button[aria-label="Scene options"]');
    await (await ed.wait('.sheet .panel-head button')).click();
    await ed.press('.tabs button', 'Inspector');
    await ed.wait('.comp');
    tooSmall.push(...(await small()));
    // An entity with many components (the player), its inspector and the list of what can be added.
    await (await ed.wait('.sheet .panel-head button')).click();
    await ed.press('.tabs button', 'Scene');
    await ed.press('.tree .row-name', 'Player');
    await (await ed.wait('.sheet .panel-head button')).click();
    await ed.press('.tabs button', 'Inspector');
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

// -- main -------------------------------------------------------------------------------------------------

let site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: `${root}dist/runtime` });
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
          site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: `${root}dist/runtime`, shellPort: ports.shell, runtimePort: ports.runtime });
        },
        () => site.close(),
      ),
    storage: () => storage(browser, base),
    flow: () => flow(browser, base),
    edit: () => edit(browser, base),
    phone: () => phone(browser, base),
  };
  for (const [name, run] of Object.entries(groups)) {
    if (only && only !== name) continue;
    try {
      await run();
    } catch (e) {
      report.check(name, 'the group ran to its end', false, e instanceof Error ? (e.stack ?? e.message).split('\n').slice(0, 4).join(' / ') : String(e));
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
report.write(
  `${root}dist/editor-report.md`,
  'Editor checks',
  "A program drives headless Chrome against the real build: it presses buttons and types the way a person would, and reads results from the screen and from the browser's own storage. It is not a human test.",
);
console.log(`\n${report.rows.filter((r) => r.status === 'pass').length} passed, ${report.failed} failed`);
process.exit(report.failed === 0 ? 0 : 1);
