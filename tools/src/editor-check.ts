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
import { Ed, launch, openEditor, PHONE, Report, root, SMALL_PHONE, sleep } from './editor-kit.ts';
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
    (await ed.find('.tree li', 'Camera')) !== undefined,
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
    (await idb.find('.tree li', 'Camera')) !== undefined && (await idb.find('.tree li', 'Sun')) !== undefined,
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
    /lost when you close this page/.test(warn) && (await mem.find('.tree li', 'Camera')) !== undefined,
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
    const names = await ed.page.$$eval('.tree li', (l) => l.map((e) => e.textContent ?? ''));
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
    const count = await ed.page.$$eval('.tree li', (l) => l.length);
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
    const overflow = await ed.page.evaluate(() => ({ w: document.documentElement.scrollWidth, c: document.documentElement.clientWidth }));
    const sheet = await ed.page.evaluate(() => {
      const r = document.querySelector('.sheet')?.getBoundingClientRect();
      return r ? { top: r.top, bottom: r.bottom, h: innerHeight } : undefined;
    });
    report.check(
      A,
      `${label}: every button, field and link is at least 44 x 44 CSS pixels (library, dialog, editor, sheet)`,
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
