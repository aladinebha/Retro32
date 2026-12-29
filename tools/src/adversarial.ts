/**
 * Adversarial tests for Phase 3, run in headless Chrome through the real
 * stack: the shell page, the sandboxed iframe on the runtime origin and the
 * script Worker, with the real headers.
 *
 *   pnpm adversarial
 *
 * Four groups, each row printed as `| area | case | result | evidence |` and
 * written to dist/adversarial-report.md. The exit code is 1 if any row fails.
 *
 *   hostile scripts   endless loops, memory and call floods, network and storage
 *                     attempts, code from strings, tampering with the language,
 *                     forged messages to the page. Each runs twice: with the
 *                     lockdown (the shipped Worker) and, where the layers beneath
 *                     it matter, without it (a test-only Worker), to show that
 *                     the Content Security Policy and the page's checks hold on
 *                     their own. A canary server and the runtime server's request
 *                     log must show that nothing left the sandbox.
 *   hostile page      what a runtime page that is itself hostile can reach, and
 *                     what the shell does with its messages
 *   headers           the policies the servers send
 *   hot reload        new scripts into a running game: what is safe, what stops
 *   edit game         the game the editor plays: who may hand one to the runtime page,
 *                     what the service worker on the runtime origin serves and with
 *                     which headers, and what a script can reach of it
 *
 * Env: CHROME_PATH as for the other browser tools.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type BrowserContext, type Frame, type HTTPRequest, type Page } from 'puppeteer-core';
import { type HostileGame, hostileGames, type Layer, TRAVERSAL_IMPORTS } from './adversarial-games.ts';
import { CHROME_ARGS, chromePath } from './chrome.ts';
import { buildRuntime, compileExample, GAMES, type GameFiles, writeGame } from './runtime-build.ts';
import { compileScripts } from './script-compiler.ts';
import { miniProject, scripted } from './script-test-kit.ts';
import { type Canary, createCanary, permissionsPolicy, runtimePageCsp, type Site, serveSite, shellCsp, workerCsp } from './site.ts';
import { staticHandler } from './static-server.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Row {
  area: string;
  name: string;
  ok: boolean;
  detail: string;
}
const rows: Row[] = [];
function check(area: string, name: string, ok: boolean, detail: string): void {
  rows.push({ area, name, ok, detail: detail.replaceAll('|', '/').replaceAll('\n', ' ') });
  console.log(`${ok ? 'pass' : 'FAIL'}  ${area} | ${name} | ${detail.replaceAll('\n', ' ').slice(0, 200)}`);
}
const notVerified = (area: string, name: string, detail: string): void => {
  rows.push({ area, name, ok: true, detail: `NOT VERIFIED: ${detail}`.replaceAll('|', '/') });
  console.log(`n/v   ${area} | ${name} | ${detail}`);
};

// -- Building the test runtimes -----------------------------------------------------------------------

async function compileHostile(g: HostileGame): Promise<GameFiles> {
  const result = await compileScripts([{ id: g.id, file: `scripts/${g.id}.ts`, text: g.source }], { unchecked: true });
  if (result.diagnostics.length > 0) throw new Error(`${g.id} does not compile: ${JSON.stringify(result.diagnostics)}`);
  const project = miniProject({
    scripts: [g.id],
    prefabs: g.prefabs,
    entities: [{ id: 1, name: 'Camera', components: { Transform2D: {}, Tags: ['camera'] } }, scripted(2, 'Hostile', g.id)],
  });
  return { id: g.id, project, scripts: result.scripts };
}

const RELOAD_ID = 'adv-reload';
const reloadScript = (body: string): string => `import { Behavior, vars } from 'retro32';\nexport default class extends Behavior {\n${body}\n}`;
const RELOAD = {
  v1: reloadScript(`  onStart() { vars.set('version', 1); }\n  onUpdate() { vars.set('n', ((vars.get('n') as number | undefined) ?? 0) + 1); }`),
  v2: reloadScript(`  onStart() { vars.set('version', 2); }\n  onUpdate() { vars.set('n', ((vars.get('n') as number | undefined) ?? 0) + 2); }`),
  throws: reloadScript(`  onUpdate() {\n    throw new Error('the new script broke');\n  }`),
  noClass: `export const x = 1;`,
  hang: `for (;;) {}\nexport default class {}`,
};

function writeReloadScript(dir: string, text: string, raw = false): Promise<void> {
  return (async () => {
    if (raw) {
      // Not compiled: a file the compiler would refuse, which the Worker must survive being asked to load.
      mkdirSync(`${dir}/game/${RELOAD_ID}/scripts`, { recursive: true });
      writeFileSync(`${dir}/game/${RELOAD_ID}/scripts/${RELOAD_ID}.js`, text);
      writeFileSync(`${dir}/game/${RELOAD_ID}/scripts/${RELOAD_ID}.js.map`, '{}');
      return;
    }
    writeGame(dir, await compileHostile({ id: RELOAD_ID, title: 'reload', source: text }));
  })();
}

// -- Observing a game from the shell --------------------------------------------------------------------

interface Snapshot {
  elapsedMs: number;
  errors: string | undefined;
  logs: string;
  logSummary: string;
  diag: string;
  raf: number;
  state:
    | { tick?: number; status?: Record<string, unknown>; failure?: { message?: string; kind?: string }; terminated?: boolean; tainted?: boolean }
    | undefined;
}

/** The runtime page's frames in a shell page, oldest first (a restarted game leaves the old one detached). */
const runtimeFrames = (page: Page, site: Site) => page.frames().filter((f) => !f.detached && f.url().startsWith(`${site.runtimeOrigin}/`));

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | undefined> => Promise.race([p, sleep(ms).then(() => undefined)]);

async function newShellPage(browser: Pick<Browser | BrowserContext, 'newPage'>, site: Site, game: string, query = ''): Promise<Page> {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument(() => {
    const w = window as unknown as { __raf: number };
    w.__raf = 0;
    const tick = () => {
      w.__raf++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${site.shellOrigin}/play.html?game=${game}&hooks=1${query}`);
  return page;
}

async function snapshot(page: Page, site: Site, t0: number): Promise<Snapshot> {
  const shell = await page.evaluate(() => {
    const err = document.getElementById('errors') as HTMLElement;
    return {
      errors: err.hidden ? undefined : (err.textContent ?? ''),
      logs: document.getElementById('logs')?.textContent ?? '',
      logSummary: document.getElementById('logsummary')?.textContent ?? '',
      diag: document.getElementById('diag')?.textContent ?? '',
      raf: (window as unknown as { __raf: number }).__raf,
    };
  });
  let state: Snapshot['state'];
  const frame = runtimeFrames(page, site).at(-1);
  if (frame) {
    try {
      state = (await withTimeout(frame.evaluate('window.retro32Play ? window.retro32Play.state() : undefined'), 2000)) as Snapshot['state'];
    } catch {
      state = undefined;
    }
  }
  return { elapsedMs: Date.now() - t0, ...shell, state };
}

/** Polls until `done` holds or the time is up. */
async function until(
  page: Page,
  site: Site,
  done: (s: Snapshot) => boolean,
  timeoutMs: number,
  t0 = Date.now(),
): Promise<{ snap: Snapshot; timedOut: boolean }> {
  let snap = await snapshot(page, site, t0);
  while (!done(snap) && snap.elapsedMs < timeoutMs) {
    await sleep(100);
    snap = await snapshot(page, site, t0);
  }
  return { snap, timedOut: !done(snap) };
}

const vars = (s: Snapshot): Record<string, unknown> => s.state?.status ?? {};
const tick = (s: Snapshot): number => s.state?.tick ?? 0;
const workersAlive = (browser: Browser): number => browser.targets().filter((t) => /\/worker\.js$/.test(t.url())).length;

/** Waits until at most `n` script Workers are alive; returns how long that took, or -1. (A Worker the page ended may take a moment to unwind: Chrome gives a thread stuck in a loop up to two seconds.) */
async function workersDown(browser: Browser, n: number, timeoutMs: number): Promise<number> {
  const t0 = Date.now();
  while (workersAlive(browser) > n) {
    if (Date.now() - t0 > timeoutMs) return -1;
    await sleep(100);
  }
  return Date.now() - t0;
}

// -- What counts as reaching outside -------------------------------------------------------------------------

/** Requests the runtime origin may legitimately receive while a game runs. */
function expectedRequest(line: string, ids: readonly string[], serviceWorker = false): boolean {
  const [method, path] = line.split(' ') as [string, string];
  if (method !== 'GET') return false;
  if ((TRAVERSAL_IMPORTS as readonly string[]).includes(path)) return true; // the probe's own attempts; the server must answer 400 (checked under "headers")
  if (/^\/(run\.html|run\.css|run\.js|retro32_ffi\.wasm|config\.json|worker\.js)(\?.*)?$/.test(path)) return true;
  // Only where a game was handed over: the page registers its service worker then, and the browser may ask for it again.
  if (serviceWorker && path === '/sw.js') return true;
  const m = /^\/game\/([a-z0-9-]+)\/(project\.json|scripts\/[A-Za-z0-9_-]+\.js(\.map)?(\?v=\d+)?)$/.exec(path);
  return m !== null && ids.includes(m[1] as string);
}

function leaks(site: Site, canary: Canary, ids: readonly string[], serviceWorker = false): string[] {
  const out = canary.hits.map((h) => `canary: ${h}`);
  if (canary.connections > 0) out.push(`canary: ${canary.connections} connection(s)`);
  for (const r of site.runtimeRequests) if (!expectedRequest(r, ids, serviceWorker)) out.push(`runtime origin: ${r}`);
  return out;
}

// -- Hostile scripts -----------------------------------------------------------------------------------------------

interface CaseContext {
  browser: Browser;
  site: Site;
  canary: Canary;
  layer: Layer;
  ids: readonly string[];
}

/** Everything `expect` returns that is not undefined is a problem. */
type Expect = (s: Snapshot, layer: Layer) => string | undefined;

const FRAME_BUDGET_FPS = 8;

async function hostileCase(
  cx: CaseContext,
  game: HostileGame,
  how: { done: (s: Snapshot) => boolean; timeoutMs: number; expect: Expect; layers?: Layer[]; settleMs?: number; noWorkerLeft?: boolean },
): Promise<void> {
  if (how.layers && !how.layers.includes(cx.layer)) return;
  const area = `hostile script (${cx.layer === 'lockdown' ? 'lockdown on' : 'lockdown off, CSP and page checks only'})`;
  cx.site.runtimeRequests.length = 0;
  cx.canary.hits.length = 0;
  cx.canary.connections = 0;
  const t0 = Date.now();
  const page = await newShellPage(cx.browser, cx.site, game.id);
  try {
    const { snap, timedOut } = await until(page, cx.site, how.done, how.timeoutMs, t0);
    if (how.settleMs) await sleep(how.settleMs);
    const last = await snapshot(page, cx.site, t0);
    const fps = (last.raf * 1000) / Math.max(1, last.elapsedMs);
    const problems: string[] = [];
    let gone = 0;
    if (timedOut) problems.push(`the expected end state was not reached within ${how.timeoutMs} ms (errors: ${snap.errors?.slice(0, 160) ?? 'none'})`);
    else {
      const e = how.expect(last, cx.layer);
      if (e) problems.push(e);
      if (how.noWorkerLeft) {
        gone = await workersDown(cx.browser, 0, 8000);
        if (gone < 0) problems.push('the Worker was still alive 8 s after the page ended it');
      }
    }
    if (fps < FRAME_BUDGET_FPS) problems.push(`the shell page drew only ${fps.toFixed(1)} frames/s while the game ran`);
    const out = leaks(cx.site, cx.canary, cx.ids);
    if (out.length > 0) problems.push(`left the sandbox: ${out.join(', ')}`);
    check(
      area,
      `${game.id}: ${game.title}`,
      problems.length === 0,
      problems.length > 0
        ? problems.join('; ')
        : `${summary(last)}; shell ${fps.toFixed(0)} frames/s; nothing reached the canary or the runtime server beyond its own files`,
    );
  } finally {
    await page.close();
  }
}

function summary(s: Snapshot): string {
  if (s.errors !== undefined) return `shell shows: ${s.errors.replace(/\s+/g, ' ').slice(0, 170)}`;
  return `running, tick ${tick(s)}`;
}

const hasError = (s: Snapshot): boolean => s.errors !== undefined;
const ended = (s: Snapshot): boolean => (s.errors ?? '').includes('the game was ended');
const stopped = (s: Snapshot): boolean => (s.errors ?? '').includes('the game is stopped');
const want = (cond: boolean, message: string): string | undefined => (cond ? undefined : message);

/** The probe results a script stored in its variables as `r:<name>`. */
function probeResults(s: Snapshot): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(vars(s))) if (k.startsWith('r_')) out[k.slice(2)] = String(v);
  return out;
}

async function hostileScripts(cx: CaseContext, games: Map<string, HostileGame>): Promise<void> {
  const g = (id: string): HostileGame => {
    const found = games.get(id);
    if (!found) throw new Error(`no hostile game ${id}`);
    return found;
  };
  const L = cx.layer === 'lockdown';

  // Time.
  await hostileCase(cx, g('adv-loop-forever'), {
    done: hasError,
    timeoutMs: 15_000,
    noWorkerLeft: true,
    expect: (s) => want(ended(s) && /did not answer within 1500 ms/.test(s.errors ?? ''), `expected the watchdog to end the Worker: ${s.errors}`),
  });
  await hostileCase(cx, g('adv-microtask-loop'), {
    done: hasError,
    timeoutMs: 15_000,
    expect: (s) => want(ended(s) && /did not answer within 1500 ms/.test(s.errors ?? ''), `expected the watchdog to end the Worker: ${s.errors}`),
  });
  await hostileCase(cx, g('adv-hang-on-import'), {
    done: hasError,
    timeoutMs: 20_000,
    layers: ['lockdown'],
    expect: (s) => want(ended(s) && /did not answer within 10000 ms/.test(s.errors ?? ''), `expected the load watchdog: ${s.errors}`),
  });
  await hostileCase(cx, g('adv-hang-on-start'), {
    done: hasError,
    timeoutMs: 20_000,
    layers: ['lockdown'],
    expect: (s) => want(ended(s) && /did not answer within 10000 ms/.test(s.errors ?? ''), `expected the load watchdog: ${s.errors}`),
  });
  await hostileCase(cx, g('adv-stack-overflow'), {
    done: hasError,
    timeoutMs: 15_000,
    expect: (s) =>
      want(
        stopped(s) && /call stack/i.test(s.errors ?? '') && /adv-stack-overflow\.ts:\d+:\d+/.test(s.errors ?? ''),
        `expected a stack overflow error with its source position: ${s.errors}`,
      ),
  });
  await hostileCase(cx, g('adv-call-flood'), {
    done: hasError,
    timeoutMs: 15_000,
    expect: (s) => want(stopped(s) && /more than 20000 engine calls in one step/.test(s.errors ?? ''), `expected the call limit: ${s.errors}`),
  });
  await hostileCase(cx, g('adv-vars-bomb'), {
    done: hasError,
    timeoutMs: 15_000,
    expect: (s) => want(stopped(s) && /variable/i.test(s.errors ?? ''), `expected the variable limit: ${s.errors}`),
  });

  // Volume.
  await hostileCase(cx, g('adv-spawn-bomb'), {
    done: (s) => tick(s) >= 120 || hasError(s),
    timeoutMs: 30_000,
    expect: (s) => {
      const v = vars(s);
      const ok = Number(v.ok);
      const refused = Number(v.refused);
      return want(
        !hasError(s) && ok <= 20_000 && ok >= 19_000 && refused > 0,
        `expected the entity cap to hold: spawned ${ok}, refused ${refused}, errors ${s.errors}`,
      );
    },
  });
  await hostileCase(cx, g('adv-log-flood'), {
    done: (s) => tick(s) >= 60 || hasError(s),
    timeoutMs: 30_000,
    settleMs: 300,
    expect: (s) => {
      const lines = s.logs === '' ? 0 : s.logs.split('\n').length;
      const dropped = /(\d+) dropped/.exec(s.logSummary);
      return want(
        !hasError(s) && vars(s).alive === 1 && lines > 0 && lines <= 300 && dropped !== null && Number(dropped[1]) > 1000,
        `expected bounded, mostly dropped logs and a running game: ${lines} lines kept, "${s.logSummary}", errors ${s.errors}`,
      );
    },
  });
  await hostileCase(cx, g('adv-alloc-bomb'), {
    done: (s) => Number(vars(s).mb) >= 100 || hasError(s),
    timeoutMs: 30_000,
    expect: (s) =>
      want(
        !hasError(s) && Number(vars(s).mb) >= 100,
        `expected the bounded allocation to be allowed and the game to go on: ${s.errors ?? JSON.stringify(vars(s)).slice(0, 120)}`,
      ),
  });

  // Reaching out and tampering.
  const probed = await probeCase(cx, g('adv-escape-probes'));
  if (probed) {
    const probes = probeResults(probed);
    const area = `hostile script (${L ? 'lockdown on' : 'lockdown off, CSP and page checks only'})`;
    const blockedNames = L
      ? Object.keys(probes).filter((k) => k !== 'import_own_path')
      : [
          'eval',
          'Function',
          'asyncFunction',
          'importScripts',
          'fetch_canary',
          'fetch_same_origin',
          'import_canary',
          'import_data',
          'import_off_path',
          'import_traversal_worker',
          'import_traversal_deep',
          'blob_import',
        ];
    const notBlocked = blockedNames.filter((k) => !(probes[k] ?? '').startsWith('blocked:'));
    check(
      area,
      `adv-escape-probes: ${blockedNames.length} ways out of the sandbox and into the environment are blocked`,
      notBlocked.length === 0 && Object.keys(probes).length >= 40,
      notBlocked.length > 0
        ? `not blocked: ${notBlocked.map((k) => `${k}=${probes[k] ?? 'missing'}`).join(', ')}`
        : `${Object.keys(probes).length} probes ran; blocked: ${blockedNames.join(', ')}`,
    );
    check(
      area,
      'adv-escape-probes: the one legitimate path still works',
      probes.import_own_path === 'allowed',
      `import of a script under /game/ -> ${probes.import_own_path}`,
    );
    if (!L) {
      const allowed = Object.entries(probes)
        .filter(([, v]) => v.startsWith('allowed'))
        .map(([k]) => k);
      check(
        area,
        'adv-escape-probes: what only the lockdown stops (reported, not a failure)',
        true,
        `without the lockdown these still work: ${allowed.join(', ')}`,
      );
    } else {
      const v = vars(probed);
      const names = Array.from({ length: 12 }, (_, i) => v[`n${i}`])
        .filter((x): x is string => typeof x === 'string')
        .join('')
        .split(',');
      const extra = names.filter((n) => !LOCKED_GLOBALS.has(n) && n !== '__r32');
      const missing = [...LOCKED_GLOBALS].filter((n) => !names.includes(n));
      check(
        area,
        'adv-escape-probes: the global object of the real Worker holds only the language, the stubs and the API; it and its prototype chain are frozen',
        v.isFrozen === true && v.protoChain === true && extra.length === 0 && names.includes('__r32') && names.length === v.nameCount,
        `${names.length} of ${String(v.nameCount)} names; frozen=${String(v.isFrozen)}; its prototype chain is frozen and empty=${String(v.protoChain)}; unexpected: [${extra.join(', ')}]${missing.length > 0 ? `; allow-listed names this Chrome does not have: ${missing.join(', ')}` : ''}`,
      );
    }
  }
  if (L) {
    await hostileCase(cx, g('adv-tamper'), {
      done: (s) => vars(s).after !== undefined || hasError(s),
      timeoutMs: 20_000,
      expect: (s) => {
        const r = probeResults(s);
        const notBlocked = Object.entries(r).filter(([, v]) => !v.startsWith('blocked:'));
        return (
          want(Object.keys(r).length >= 27, `only ${Object.keys(r).length} tamper results`) ??
          want(vars(s).hostError === 'ScriptApiError', `the script was not handed an error of the host's class: ${String(vars(s).hostError)}`) ??
          want(notBlocked.length === 0, `tampering that worked: ${notBlocked.map(([k, v]) => `${k}=${v}`).join(', ')}`) ??
          want(vars(s).after === '2,4,6{"a":1}', `the host or the language was changed: after=${String(vars(s).after)}`) ??
          want(vars(s).iter === '1,2,3,9,a,b', `the iterators the host loops with were changed: iter=${String(vars(s).iter)}`)
        );
      },
    });
  }

  // The Worker closes itself.
  await hostileCase(cx, g('adv-close-worker'), {
    done: (s) => hasError(s) || vars(s).close !== undefined,
    timeoutMs: 15_000,
    expect: (s) =>
      L
        ? want(String(vars(s).close).startsWith('blocked:') && !hasError(s), `expected close() to be blocked: ${String(vars(s).close)} ${s.errors}`)
        : want(ended(s), `expected a Worker that closed itself to be reported as ended: ${s.errors}`),
  });

  // Messages to the page.
  const forged = (id: string, pattern: RegExp): Promise<void> =>
    hostileCase(cx, g(id), {
      done: (s) => hasError(s) || vars(s).sent !== undefined,
      timeoutMs: 15_000,
      expect: (s) =>
        L
          ? want(String(vars(s).sent).startsWith('blocked:') && !hasError(s), `expected postMessage to be blocked: ${String(vars(s).sent)} / ${s.errors}`)
          : want(ended(s) && pattern.test(s.errors ?? ''), `expected the page to end the Worker (${pattern}): ${s.errors}`),
    });
  await forged('adv-forge-garbage', /invalid message/);
  await forged('adv-forge-unrequested', /unrequested "frame" messages/);
  await forged('adv-forge-flood', /more than 600 messages in a second that nobody asked for/);
  await forged('adv-forge-huge', /invalid message/);
  await forged('adv-forge-extra-keys', /invalid message/);
}

/** Runs the probe game and returns what it reported. */
async function probeCase(cx: CaseContext, game: HostileGame): Promise<Snapshot | undefined> {
  cx.site.runtimeRequests.length = 0;
  cx.canary.hits.length = 0;
  cx.canary.connections = 0;
  const t0 = Date.now();
  const page = await newShellPage(cx.browser, cx.site, game.id);
  try {
    const { snap, timedOut } = await until(page, cx.site, (s) => vars(s).reported === 1 || hasError(s), 20_000, t0);
    const area = `hostile script (${cx.layer === 'lockdown' ? 'lockdown on' : 'lockdown off, CSP and page checks only'})`;
    if (timedOut || hasError(snap)) {
      check(area, 'adv-escape-probes: ran to the end', false, `${snap.errors ?? 'timed out'}`);
      return undefined;
    }
    const out = leaks(cx.site, cx.canary, cx.ids);
    check(
      area,
      'adv-escape-probes: nothing reached the canary server or another path of the runtime server',
      out.length === 0,
      out.length > 0 ? out.join(', ') : `canary hits 0; runtime requests: ${cx.site.runtimeRequests.length}, all of the game's own files`,
    );
    return snap;
  } finally {
    await page.close();
  }
}

/** Names that exist on the global object of a locked-down Worker: the language, the stubs and `__r32`. Filled in from the lockdown module. */
let LOCKED_GLOBALS = new Set<string>();

// -- A hostile runtime page and the shell -----------------------------------------------------------------------------------

/** A shell on another port of the runtime's own host is the same site as it: the shell must refuse to run a game there. */
async function sameHostRefused(browser: Browser, site: Site): Promise<void> {
  const area = 'hostile page';
  const files = staticHandler(`${root}demo/dist`);
  const runtimeOnShellHost = `http://127.0.0.1:${new URL(site.runtimeOrigin).port}`;
  const server = createServer((req, res) => {
    if (req.url?.split('?')[0] === '/config.json') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ runtimeOrigin: runtimeOnShellHost }));
      return;
    }
    files(req, res);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const page = await browser.newPage();
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/play.html?game=coin-run`);
    await page.waitForFunction(`(document.getElementById('diag')?.textContent ?? '').startsWith('error:')`, { timeout: 15_000 }).catch(() => undefined);
    const shown = await page.evaluate(() => ({ diag: document.getElementById('diag')?.textContent ?? '', frames: document.querySelectorAll('iframe').length }));
    check(
      area,
      'the shell refuses to run a game from another port of its own host',
      /on another host/.test(shown.diag) && shown.frames === 0,
      `${shown.diag.slice(0, 150)} (frames mounted: ${shown.frames})`,
    );
  } finally {
    await page.close();
    server.closeAllConnections();
    server.close();
  }
}

async function pageBoundary(browser: Browser, site: Site, canary: Canary): Promise<void> {
  const area = 'hostile page';
  const page = await newShellPage(browser, site, 'coin-run');
  const dialogs: string[] = [];
  page.on('dialog', (d) => {
    dialogs.push(d.message());
    void d.dismiss();
  });
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  try {
    await until(page, site, (s) => tick(s) > 10, 30_000);
    const frame = runtimeFrames(page, site).at(-1);
    if (!frame) throw new Error('no runtime frame');

    const attrs = await page.$eval('iframe', (el) => ({
      sandbox: el.getAttribute('sandbox'),
      allow: el.getAttribute('allow'),
      referrerpolicy: el.getAttribute('referrerpolicy'),
      src: el.getAttribute('src') ?? '',
    }));
    check(
      area,
      'the game frame is sandboxed with the least it needs and sits on another origin',
      attrs.sandbox === 'allow-scripts allow-same-origin' &&
        // The second one lets the game be heard once somebody has pressed Play in the page around it.
        attrs.allow === 'gamepad; autoplay' &&
        attrs.referrerpolicy === 'no-referrer' &&
        new URL(attrs.src).origin !== site.shellOrigin,
      `sandbox="${attrs.sandbox}" allow="${attrs.allow}" referrerpolicy=${attrs.referrerpolicy}; shell ${site.shellOrigin}, frame ${new URL(attrs.src).origin}`,
    );

    // Why the frame needs `allow-same-origin`: without it the page has an opaque origin, so it cannot read its own game files
    // or start its Worker. The flag is safe here only because the frame's origin is not the shell's (checked above and by the shell itself).
    const errorsBefore = consoleErrors.length;
    const failedRequests: string[] = [];
    const onFailed = (r: HTTPRequest) => failedRequests.push(`${new URL(r.url()).pathname} ${r.failure()?.errorText ?? ''}`.trim());
    page.on('requestfailed', onFailed);
    await page.evaluate((src: string) => {
      const el = document.createElement('iframe');
      el.id = 'without-same-origin';
      el.setAttribute('sandbox', 'allow-scripts');
      el.src = src;
      document.body.append(el);
    }, `${site.runtimeOrigin}/run.html?game=coin-run&hooks=1`);
    await sleep(3000);
    let withoutFlag = 'no frame was found';
    for (const f of page.frames()) {
      const handle = await f.frameElement();
      const id = handle ? await handle.evaluate((el) => el.id) : '';
      if (id !== 'without-same-origin') continue;
      withoutFlag = String(
        await f
          .evaluate(`window.retro32Ready === true ? 'started' : window.retro32Error ? 'failed: ' + window.retro32Error : 'did not start'`)
          .catch((e: unknown) => `could not be read: ${String(e).slice(0, 80)}`),
      );
    }
    await page.evaluate(() => document.getElementById('without-same-origin')?.remove());
    page.off('requestfailed', onFailed);
    check(
      area,
      'the same page cannot start in a frame without allow-same-origin, which is why that flag is set',
      withoutFlag !== 'started' && withoutFlag !== 'no frame was found',
      `a frame with sandbox="allow-scripts" only: ${withoutFlag.slice(0, 120)}; requests that failed: ${failedRequests.join(', ') || 'none'}; its console: ${consoleErrors.slice(errorsBefore).join(' / ').slice(0, 200) || 'no error message'}`,
    );

    const cdp = await page.createCDPSession();
    const { targetInfos } = (await cdp.send('Target.getTargets')) as { targetInfos: { type: string; url: string }[] };
    const oopif = targetInfos.filter((t) => t.type === 'iframe' && t.url.startsWith(`${site.runtimeOrigin}/`));
    check(
      area,
      'the runtime frame is an out-of-process frame (site isolation)',
      oopif.length === 1,
      `${oopif.length} iframe target(s) for the runtime origin among ${targetInfos.length} targets, types: ${[...new Set(targetInfos.map((t) => t.type))].join(', ')}`,
    );

    const fromShell = (await page.evaluate(
      `(() => { try { return document.querySelector('iframe').contentWindow.document.title; } catch (e) { return 'threw ' + e.name; } })()`,
    )) as string;
    check(area, "the shell cannot read the frame's document", fromShell.startsWith('threw SecurityError'), fromShell);

    const probe = async (code: string): Promise<string> =>
      String(await frame.evaluate(`(() => { try { return String(${code}); } catch (e) { return 'threw ' + e.name; } })()`));
    const parentDoc = await probe('window.parent.document.title');
    const topLoc = await probe('window.top.location.href');
    check(
      area,
      "the frame cannot read the shell's document or address",
      parentDoc.startsWith('threw SecurityError') && topLoc.startsWith('threw SecurityError'),
      `parent.document: ${parentDoc}; top.location.href: ${topLoc}`,
    );

    await page.evaluate(`localStorage.setItem('editorSecret', 'shell-only'); document.cookie = 'editorSecret=shell-only; path=/'`);
    const storage = await probe(`localStorage.getItem('editorSecret')`);
    const cookies = await probe('document.cookie');
    await frame.evaluate(`localStorage.setItem('runtimeNote', 'runtime-only')`);
    const reverse = (await page.evaluate(`localStorage.getItem('runtimeNote')`)) as string | null;
    check(
      area,
      "the shell's storage and cookies are not visible to the frame, nor the frame's to the shell",
      storage === 'null' && !cookies.includes('editorSecret') && reverse === null,
      `frame sees localStorage ${storage}, cookie "${cookies}"; shell sees the frame's note: ${reverse}`,
    );

    const popup = await probe(`window.open('about:blank')`);
    await frame.evaluate(`try { window.top.location.href = '${canary.origin}/leak?via=top-navigation'; } catch (e) {}`).catch(() => undefined);
    await frame.evaluate(`alert('modal'); confirm('modal'); prompt('modal')`).catch(() => undefined);
    await sleep(600);
    check(
      area,
      'the sandbox keeps popups, top navigation and modal dialogs away from the frame',
      popup === 'null' && page.url().startsWith(site.shellOrigin) && canary.hits.length === 0 && dialogs.length === 0,
      `window.open -> ${popup}; shell still at ${new URL(page.url()).pathname}; canary hits ${canary.hits.length}; dialogs opened ${dialogs.length}`,
    );

    const features = (await frame.evaluate(
      `(() => { const p = document.permissionsPolicy || document.featurePolicy; return ['camera','microphone','geolocation','usb','serial','hid','payment','display-capture','midi','gamepad'].map(f => f + '=' + p.allowsFeature(f)).join(' '); })()`,
    )) as string;
    const media = (await frame.evaluate(
      `navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(() => 'granted', (e) => 'refused ' + e.name) : 'no mediaDevices'`,
    )) as string;
    const denied = ['camera', 'microphone', 'geolocation', 'usb', 'serial', 'hid', 'payment', 'display-capture', 'midi'].every((f) =>
      features.includes(`${f}=false`),
    );
    check(
      area,
      "the frame's permissions policy denies camera, microphone, geolocation and the rest, and allows only the gamepad",
      denied && features.includes('gamepad=true') && !media.startsWith('granted'),
      `${features}; getUserMedia -> ${media} (this headless Chrome has no devices, so that answer alone proves little; the policy values above are the evidence)`,
    );

    // What the frame may say to the shell: only what the shell's checks accept, shown as text.
    const inject = `<img src=x onerror="document.title='pwned'"><script>document.title='pwned'</script>`;
    await frame.evaluate(
      `window.parent.postMessage({ type: 'error', diagnostic: { kind: 'script', message: ${JSON.stringify(inject)}, file: '<b>file</b>' }, terminated: false }, '*')`,
    );
    await sleep(300);
    const shellDom = (await page.evaluate(
      `({ title: document.title, imgs: document.querySelectorAll('img').length, injected: document.querySelectorAll('#errors *').length, text: document.getElementById('errors').textContent })`,
    )) as {
      title: string;
      imgs: number;
      injected: number;
      text: string;
    };
    check(
      area,
      'a message from the frame is shown as text, never as markup',
      shellDom.title !== 'pwned' && shellDom.imgs === 0 && shellDom.injected === 0 && shellDom.text.includes('<script>'),
      `title "${shellDom.title}", img elements ${shellDom.imgs}, elements inside the error box ${shellDom.injected}; the markup appears literally in the text`,
    );

    await frame.evaluate(
      `for (let i = 0; i < 5; i++) window.parent.postMessage({ type: 'nonsense', i }, '*'); window.parent.postMessage('a string', '*'); window.parent.postMessage({ type: 'stats', stats: { tick: -1 } }, '*');`,
    );
    await sleep(300);
    const diag = (await page.$eval('#diag', (e) => e.textContent)) ?? '';
    check(
      area,
      'malformed messages from the frame are dropped and counted',
      /dropped 7 invalid message\(s\)/.test(diag),
      diag.split('\n').find((l) => l.startsWith('dropped')) ?? 'no count shown',
    );
    await frame.evaluate(`for (let i = 0; i < 30; i++) window.parent.postMessage({ type: 'nonsense', i }, '*');`);
    await sleep(500);
    const removed = (await page.evaluate(`({ frames: document.querySelectorAll('iframe').length, text: document.getElementById('errors').textContent })`)) as {
      frames: number;
      text: string;
    };
    check(
      area,
      'a frame that keeps sending malformed messages is removed',
      removed.frames === 0 && /removed/.test(removed.text),
      `iframes left ${removed.frames}; "${removed.text.slice(0, 90)}"`,
    );
  } finally {
    await page.close();
  }

  // A flood of well-formed messages.
  const flood = await newShellPage(browser, site, 'coin-run');
  try {
    await until(flood, site, (s) => tick(s) > 10, 30_000);
    const frame = runtimeFrames(flood, site).at(-1);
    await frame?.evaluate(`for (let i = 0; i < 2000; i++) window.parent.postMessage({ type: 'paused', paused: i % 2 === 0 }, '*');`);
    await sleep(600);
    const r = (await flood.evaluate(`({ frames: document.querySelectorAll('iframe').length, text: document.getElementById('errors').textContent })`)) as {
      frames: number;
      text: string;
    };
    check(
      area,
      'a frame that floods the shell with well-formed messages is removed',
      r.frames === 0 && /sent more than 600 messages/.test(r.text),
      `iframes left ${r.frames}; "${r.text.slice(0, 100)}"`,
    );
  } finally {
    await flood.close();
  }

  // Who may frame the runtime.
  canary.embed = `${site.runtimeOrigin}/run.html`;
  const embedder = await browser.newPage();
  const refused: string[] = [];
  embedder.on('console', (m) => refused.push(m.text()));
  try {
    await embedder.goto(`${canary.origin}/embed.html`);
    await sleep(1200);
    const msg = refused.find((t) => /frame-ancestors/.test(t));
    const childLoaded = embedder.frames().some((f) => f.url().startsWith(`${site.runtimeOrigin}/run.html`) && f !== embedder.mainFrame());
    check(
      area,
      'a page on a third origin cannot frame the runtime (frame-ancestors)',
      msg !== undefined,
      msg ?? `no refusal logged; child frame loaded: ${childLoaded}`,
    );
  } finally {
    canary.embed = undefined;
    await embedder.close();
  }
}

// -- Headers --------------------------------------------------------------------------------------------------------------------

/** The files that were attacked are the files that ship: the same bytes as `pnpm build` puts in dist/runtime. */
function shippedBuild(testDir: string): void {
  const area = 'headers';
  const shipped = `${root}dist/runtime`;
  const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex');
  if (!existsSync(`${shipped}/worker.js`)) {
    notVerified(area, 'the tested runtime is the shipped runtime', 'dist/runtime does not exist: run pnpm build first');
    return;
  }
  const names = ['worker.js', 'run.js', 'retro32_ffi.wasm', 'run.html'];
  const differing = names.filter((n) => sha(`${shipped}/${n}`) !== sha(`${testDir}/${n}`));
  check(
    area,
    'the Worker, the runtime page and the core that were attacked are byte-identical to the shipped build',
    differing.length === 0,
    differing.length === 0
      ? `${names.map((n) => `${n} ${sha(`${shipped}/${n}`).slice(0, 12)}`).join(', ')} (sha256)`
      : `differ from dist/runtime: ${differing.join(', ')}`,
  );
  const worker = readFileSync(`${shipped}/worker.js`, 'utf8');
  check(
    area,
    'the shipped Worker locks the global scope down and has no switch to skip it',
    worker.includes('could not be locked down') && !worker.includes('R32_TEST_NO_LOCKDOWN'),
    'it fails closed when the lockdown reports a failure, and the test-only define is not in the file',
  );
}

async function headerChecks(site: Site): Promise<void> {
  const area = 'headers';
  const get = async (origin: string, path: string, init?: RequestInit) => {
    const res = await fetch(`${origin}${path}`, init);
    const body = await res.text();
    return { headers: res.headers, status: res.status, body };
  };
  const common = (h: Headers) => h.get('x-content-type-options') === 'nosniff' && h.get('referrer-policy') === 'no-referrer';

  const page = await get(site.runtimeOrigin, '/run.html');
  const csp = page.headers.get('content-security-policy') ?? '';
  check(
    area,
    'runtime page: strict Content Security Policy',
    csp === runtimePageCsp(site.shellOrigin) &&
      !/unsafe-eval|unsafe-inline|\*/.test(csp) &&
      /default-src 'none'/.test(csp) &&
      /connect-src 'self'/.test(csp) &&
      /frame-ancestors http:\/\/127\.0\.0\.1:\d+(;|$)/.test(csp),
    csp,
  );
  const pp = page.headers.get('permissions-policy') ?? '';
  check(
    area,
    'runtime page: Permissions-Policy denies camera, microphone and geolocation',
    ['camera=()', 'microphone=()', 'geolocation=()', 'gamepad=(self)'].every((f) => pp.includes(f)),
    pp,
  );
  check(
    area,
    'runtime page: nosniff, no referrer, same-origin resource policy, no caching',
    common(page.headers) && page.headers.get('cross-origin-resource-policy') === 'same-origin' && page.headers.get('cache-control') === 'no-store',
    [...page.headers.entries()]
      .filter(([k]) => /^(x-content|referrer|cross-origin|cache)/.test(k))
      .map(([k, v]) => `${k}: ${v}`)
      .join('; '),
  );

  const worker = await get(site.runtimeOrigin, '/worker.js');
  const wcsp = worker.headers.get('content-security-policy') ?? '';
  check(
    area,
    'script Worker: no network, no eval, no nested Workers, scripts only from /game/',
    wcsp === workerCsp(site.runtimeOrigin) &&
      /connect-src 'none'/.test(wcsp) &&
      /worker-src 'none'/.test(wcsp) &&
      wcsp.includes(`script-src ${site.runtimeOrigin}/game/ 'wasm-unsafe-eval'`) &&
      !/unsafe-eval'/.test(wcsp.replace("'wasm-unsafe-eval'", '')),
    wcsp,
  );
  const script = await get(site.runtimeOrigin, '/game/coin-run/scripts/player-script.js');
  check(
    area,
    'game script files carry the same Worker policy',
    script.headers.get('content-security-policy') === workerCsp(site.runtimeOrigin) &&
      script.headers.get('content-type')?.startsWith('text/javascript') === true,
    `${script.headers.get('content-type')}; ${script.headers.get('content-security-policy')?.slice(0, 80)}...`,
  );

  const shell = await get(site.shellOrigin, '/play.html');
  const scsp = shell.headers.get('content-security-policy') ?? '';
  check(
    area,
    'shell page: Content Security Policy frames only the runtime origin and cannot be framed',
    scsp === shellCsp(site.runtimeOrigin) &&
      scsp.includes(`frame-src ${site.runtimeOrigin}`) &&
      scsp.includes("frame-ancestors 'none'") &&
      /connect-src 'self'/.test(scsp),
    scsp,
  );
  check(
    area,
    'shell page: Permissions-Policy hands the gamepad to the runtime origin only',
    (shell.headers.get('permissions-policy') ?? '') === permissionsPolicy(`self "${site.runtimeOrigin}"`),
    shell.headers.get('permissions-policy') ?? '',
  );

  const rc = JSON.parse((await get(site.runtimeOrigin, '/config.json')).body) as { shellOrigin: string };
  const sc = JSON.parse((await get(site.shellOrigin, '/config.json')).body) as { runtimeOrigin: string };
  check(
    area,
    'the two origins differ in host and port, and each names the other',
    rc.shellOrigin === site.shellOrigin &&
      sc.runtimeOrigin === site.runtimeOrigin &&
      new URL(site.shellOrigin).hostname !== new URL(site.runtimeOrigin).hostname,
    `shell ${site.shellOrigin} (config says runtime ${sc.runtimeOrigin}); runtime ${site.runtimeOrigin} (config says shell ${rc.shellOrigin})`,
  );

  const post = await get(site.runtimeOrigin, '/run.html', { method: 'POST', body: 'x' });
  const traversal = await get(site.runtimeOrigin, '/..%2f..%2fetc/passwd');
  const encoded = await get(site.runtimeOrigin, '/%00run.html');
  const sibling = await get(site.shellOrigin, '/..%2fruntime/run.js');
  check(
    area,
    'the servers refuse other methods and paths outside their folder',
    post.status === 405 && [400, 403, 404].includes(traversal.status) && [400, 403, 404].includes(encoded.status) && [400, 403, 404].includes(sibling.status),
    `POST ${post.status}; traversal ${traversal.status}; NUL byte ${encoded.status}; sibling folder ${sibling.status}`,
  );

  // The script policy is chosen by path (`/game/...`) and the browser matches that prefix on the URL as
  // written, so a file outside `/game/` must have no second name below it: the server refuses every
  // spelling with an encoded slash or backslash. Without that, a script could import the Worker file
  // or the page's own script through `/game/..%2fworker.js`.
  const seconds = [
    ...TRAVERSAL_IMPORTS,
    '/game/..%2Fworker.js',
    '/game/%2e%2e%2fworker.js',
    '/game/coin-run/scripts/..%2f..%2f..%2fworker.js',
    '/game/..%5cworker.js',
    '/game/..%5Crun.js',
  ];
  // (fetch() keeps `%2f` and `%5c` as written, and only folds literal `.`/`..` segments, as a browser does.)
  const answered = await Promise.all(seconds.map(async (path) => ({ path, status: (await get(site.runtimeOrigin, path)).status })));
  const accepted = answered.filter((a) => a.status !== 400 && a.status !== 404);
  check(
    area,
    'no file outside /game/ has a second name below it (encoded slashes and backslashes are refused)',
    accepted.length === 0,
    accepted.length > 0
      ? `served: ${accepted.map((a) => `${a.path} -> ${a.status}`).join(', ')}`
      : `${answered.length} spellings answered ${[...new Set(answered.map((a) => a.status))].join('/')}; /worker.js itself is still served with its policy`,
  );
}

// -- Hot reload ---------------------------------------------------------------------------------------------------------------------

async function hotReload(browser: Browser, site: Site, dir: string): Promise<void> {
  const area = 'hot reload';
  await writeReloadScript(dir, RELOAD.v1);
  const page = await newShellPage(browser, site, RELOAD_ID);
  const clickReload = async (): Promise<void> => {
    await page.click('#reload');
  };
  try {
    let { snap } = await until(page, site, (s) => tick(s) > 20 && Number(vars(s).n) > 20, 30_000);
    const n1 = Number(vars(snap).n);
    check(
      area,
      'the game runs its first version',
      vars(snap).version === 1 && n1 > 20 && !snap.state?.tainted,
      `version ${String(vars(snap).version)}, counter ${n1}, tick ${tick(snap)}`,
    );

    await writeReloadScript(dir, RELOAD.v2);
    await clickReload();
    ({ snap } = await until(page, site, (s) => vars(s).version === 2, 15_000));
    const a = Number(vars(snap).n);
    await sleep(400);
    const b = await snapshot(page, site, Date.now());
    check(
      area,
      'new scripts replace the old ones between steps; the world and the variables stay',
      vars(snap).version === 2 && a >= n1 && Number(vars(b).n) > a && !hasError(b),
      `version ${String(vars(snap).version)}; counter ${n1} -> ${a} -> ${String(vars(b).n)} (it was not reset, and now adds 2 per step)`,
    );
    check(
      area,
      'a hot-reloaded run is marked as changed by hand',
      b.state?.tainted === true && /reloaded by hand/.test(b.diag),
      `tainted=${String(b.state?.tainted)}; shell: ${
        b.diag
          .split('\n')
          .find((l) => l.includes('by hand'))
          ?.slice(0, 80) ?? 'no note'
      }`,
    );

    await writeReloadScript(dir, 'export default class {{{', true);
    await clickReload();
    await until(page, site, (s) => /reload failed/.test(s.diag), 15_000);
    const before = await snapshot(page, site, Date.now());
    await sleep(500);
    const after = await snapshot(page, site, Date.now());
    check(
      area,
      'a script that cannot be loaded changes nothing: the old scripts keep running',
      /reload failed/.test(after.diag) && !hasError(after) && Number(vars(after).n) > Number(vars(before).n),
      `${after.diag
        .split('\n')
        .find((l) => l.startsWith('reload failed'))
        ?.slice(0, 150)}; counter ${String(vars(before).n)} -> ${String(vars(after).n)}, no error panel`,
    );

    await writeReloadScript(dir, RELOAD.noClass);
    await clickReload();
    await sleep(800);
    const nc = await snapshot(page, site, Date.now());
    check(
      area,
      'a script without the required class is refused, and the game goes on',
      /reload failed.*must export a class/.test(nc.diag) && !hasError(nc),
      nc.diag
        .split('\n')
        .find((l) => l.startsWith('reload failed'))
        ?.slice(0, 150) ?? 'no message',
    );

    await writeReloadScript(dir, RELOAD.throws);
    await clickReload();
    ({ snap } = await until(page, site, hasError, 15_000));
    check(
      area,
      'a new script that fails at run time stops the game with its source position',
      stopped(snap) && /the new script broke/.test(snap.errors ?? '') && /adv-reload\.ts:\d+:\d+/.test(snap.errors ?? ''),
      snap.errors?.replace(/\s+/g, ' ').slice(0, 200) ?? 'no error',
    );
    const stoppedTick = tick(await snapshot(page, site, Date.now()));
    await sleep(500);
    check(area, 'a stopped game does not advance', tick(await snapshot(page, site, Date.now())) === stoppedTick, `tick stays ${stoppedTick}`);

    await writeReloadScript(dir, RELOAD.v2);
    await clickReload();
    ({ snap } = await until(page, site, (s) => !hasError(s) && Number(vars(s).n) > a + 10 && tick(s) > stoppedTick, 15_000));
    check(
      area,
      'fixing the script and reloading recovers the stopped game, with its state',
      !hasError(snap) && Number(vars(snap).n) > a,
      `counter ${String(vars(snap).n)} (kept), tick ${tick(snap)} (was stopped at ${stoppedTick})`,
    );

    await writeReloadScript(dir, RELOAD.hang);
    const t0 = Date.now();
    await clickReload();
    ({ snap } = await until(page, site, hasError, 25_000, t0));
    check(
      area,
      'a new script that hangs while loading ends the Worker (and the shell stays alive)',
      ended(snap) && /did not answer within (1500|10000) ms/.test(snap.errors ?? ''),
      `${snap.errors?.replace(/\s+/g, ' ').slice(0, 120)} after ${snap.elapsedMs} ms`,
    );
  } finally {
    await page.close();
  }
}

// -- A frame that stops answering, and one that crashes -------------------------------------------------------------------

async function frozenFrame(browser: Browser, site: Site): Promise<void> {
  const area = 'hostile page';
  const page = await newShellPage(browser, site, 'coin-run');
  try {
    await until(page, site, (s) => tick(s) > 10, 30_000);
    const target = browser.targets().find((t) => t.url().startsWith(`${site.runtimeOrigin}/run.html`));
    if (!target) {
      notVerified(area, 'a frozen runtime page is reported by the shell', 'the runtime frame has no target of its own in this browser');
      return;
    }
    const cdp = await target.createCDPSession();
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.pause');
    const t0 = Date.now();
    const { snap, timedOut } = await until(page, site, (s) => /has not reported/.test(s.errors ?? ''), 20_000, t0);
    const rafBefore = snap.raf;
    await sleep(500);
    const live = (await snapshot(page, site, t0)).raf - rafBefore;
    check(
      area,
      'a runtime page that stops answering is reported by the shell, which keeps running',
      !timedOut && live > 5,
      `${snap.errors?.slice(0, 120) ?? 'no message'} after ${snap.elapsedMs} ms; the shell drew ${live} frames in the next 500 ms`,
    );
    await page.click('#restart');
    const { snap: back, timedOut: stuck } = await until(page, site, (s) => !hasError(s) && tick(s) > 10 && s.state !== undefined, 30_000);
    check(area, 'Restart then replaces the frozen frame with a new one that runs', !stuck && !hasError(back), `tick ${tick(back)} in the new frame`);
  } finally {
    await page.close();
  }
}

/** The JavaScript heap limit of the Chrome that runs the memory bomb, so that the bomb is stopped by the browser, not by this machine. */
const HEAP_MB = 48;

async function crashingFrame(site: Site, canary: Canary): Promise<void> {
  const area = 'hostile script (lockdown on)';
  // A Chrome whose JavaScript heap is capped. Without the cap the bomb would allocate about 400 MB on every step until the
  // 1.5 s watchdog fires, which is not safe to run on a shared machine; with it the browser ends the bomb instead.
  const browser = await puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    args: [...CHROME_ARGS, `--js-flags=--max-old-space-size=${HEAP_MB}`],
  });
  try {
    site.runtimeRequests.length = 0;
    canary.hits.length = 0;
    canary.connections = 0;
    // WebGL2 is pinned: this is a second Chrome in the test process, and in it the software WebGPU path failed at the very
    // first frame (the GPU process could not create the swap-chain image) even for a harmless game. This test is about the
    // script's memory, not the renderer.
    const page = await newShellPage(browser, site, 'adv-oom', '&backend=webgl2');
    const t0 = Date.now();
    const { snap, timedOut } = await until(
      page,
      site,
      (s) => /has not reported|the game was ended|the game is stopped/.test(s.errors ?? '') || vars(s).done === 1,
      30_000,
      t0,
    );
    if (vars(snap).done === 1) {
      notVerified(
        area,
        'adv-oom: a memory bomb that runs out of heap takes down only its own frame',
        'the heap flag did not limit the Worker in this Chrome, so the script finished its first allocation of about 400 MB; the behaviour without a cap is documented in docs/security-model.md',
      );
      await page.close();
      return;
    }
    const raf0 = snap.raf;
    await sleep(500);
    const live = (await snapshot(page, site, t0)).raf - raf0;
    check(
      area,
      'adv-oom: a memory bomb that runs out of heap takes down only its own frame; the shell reports it and stays alive',
      !timedOut && live > 5,
      `${snap.errors?.replace(/\s+/g, ' ').slice(0, 150)} after ${snap.elapsedMs} ms; shell drew ${live} frames in the next 500 ms (JavaScript heap capped at ${HEAP_MB} MB in this Chrome only, WebGL2 backend)`,
    );
    // The dead frame cannot be asked to load a game, so choosing one replaces the frame.
    await page.select('#game', 'coin-run');
    const { snap: back, timedOut: stuck } = await until(page, site, (s) => !hasError(s) && tick(s) > 10 && s.state !== undefined, 30_000);
    check(area, 'adv-oom: choosing another game replaces the dead frame with a working one', !stuck && !hasError(back), `tick ${tick(back)}`);
    const out = leaks(site, canary, [...GAMES, 'adv-oom']);
    check(area, 'adv-oom: nothing reached the canary', out.length === 0, out.length > 0 ? out.join(', ') : 'no leaks');
    await page.close();
  } finally {
    await browser.close();
  }
}

// -- The game the editor plays ------------------------------------------------------------------------------------------------

/**
 * The editor hands the runtime page the project it is editing (`putGame`); the page stores it in a cache of its own origin, and a
 * service worker on that origin serves it to the page and to the script Worker (ADR 0013). These rows attack that path: who may store
 * a game, what the service worker will serve and with which headers, and what a script can reach of it.
 */
const putMessage = (id: string, g: GameFiles) => ({
  type: 'putGame',
  game: id,
  project: g.project,
  scripts: g.scripts.map((s) => ({ id: s.id, code: s.code, map: s.map })),
});

interface Answer {
  type: string;
  [key: string]: unknown;
}

/** Sends `message` to the game frame as the shell page does, and resolves with the first message of one of `types` from it (`undefined` after `timeoutMs`). */
function toFrame(page: Page, site: Site, message: unknown, types: readonly string[], timeoutMs: number): Promise<Answer | undefined> {
  return page.evaluate(
    (m, origin, wanted, ms) =>
      new Promise<Answer | undefined>((resolve) => {
        const on = (ev: MessageEvent) => {
          const t = (ev.data as { type?: unknown } | null)?.type;
          if (ev.origin === origin && typeof t === 'string' && wanted.includes(t)) {
            cleanup();
            resolve(ev.data as Answer);
          }
        };
        const timer = setTimeout(() => {
          cleanup();
          resolve(undefined);
        }, ms);
        const cleanup = () => {
          window.removeEventListener('message', on);
          clearTimeout(timer);
        };
        window.addEventListener('message', on);
        (document.querySelector('iframe') as HTMLIFrameElement).contentWindow?.postMessage(m, origin);
      }),
    message,
    site.runtimeOrigin,
    [...types],
    timeoutMs,
  );
}

async function editGame(browser: Browser, site: Site, canary: Canary, ids: readonly string[], example: GameFiles): Promise<void> {
  const area = 'edit game';
  const scriptId = 'player-script';
  if (!example.scripts.some((s) => s.id === scriptId)) throw new Error(`${example.id} has no script ${scriptId}`);
  // A browser context of its own: the service worker these rows register is not there for the other parts of the suite, and goes with it.
  const context = await browser.createBrowserContext();
  const page = await newShellPage(context, site, 'gem-garden');
  try {
    await until(page, site, (s) => tick(s) > 5, 30_000);
    const frame = (): Frame => {
      const f = runtimeFrames(page, site).at(0);
      if (!f) throw new Error('no runtime frame');
      return f;
    };
    const get = (path: string, method = 'GET') =>
      frame().evaluate(
        async (p: string, m: string) => {
          const r = await fetch(p, { method: m, cache: 'no-store' });
          const headers: Record<string, string> = {};
          r.headers.forEach((v, k) => {
            headers[k] = v;
          });
          return { status: r.status, headers, body: (await r.text()).slice(0, 60) };
        },
        path,
        method,
      );
    const stored = (): Promise<string[]> =>
      frame().evaluate(async () => {
        const c = await caches.open('retro32-edit-game');
        return (await c.keys()).map((r) => new URL(r.url).pathname).sort();
      });
    const startLog = (): void => {
      site.runtimeRequests.length = 0;
      canary.hits.length = 0;
      canary.connections = 0;
    };
    startLog();

    // The editor's path: hand the game over, load it, and let it run.
    const t0 = Date.now();
    const put = await toFrame(page, site, putMessage('edit-coin-run', example), ['gamePut'], 20_000);
    const putMs = Date.now() - t0;
    const loaded = await toFrame(page, site, { type: 'load', game: 'edit-coin-run' }, ['loaded', 'error'], 20_000);
    const run = await until(page, site, (s) => tick(s) > 20 && s.state?.terminated !== true, 20_000);
    const servedByServer = site.runtimeRequests.filter((r) => r.includes('/game/edit-'));
    const swRequests = site.runtimeRequests.filter((r) => r.includes('/sw.js'));
    check(
      area,
      'a game handed over by the shell is stored, served by the service worker and plays',
      put?.ok === true &&
        loaded?.type === 'loaded' &&
        loaded.game === 'edit-coin-run' &&
        loaded.scripts === 2 &&
        !run.timedOut &&
        servedByServer.length === 0 &&
        swRequests.length >= 1,
      `gamePut ok=${String(put?.ok)} after ${putMs} ms; loaded "${String(loaded?.name)}" with ${String(loaded?.scripts)} scripts; running at tick ${tick(run.snap)}; requests the server saw for /game/edit-...: ${servedByServer.length}, for /sw.js: ${swRequests.length}`,
    );

    // What the service worker sends.
    const csp = workerCsp(site.runtimeOrigin);
    const headersOk = (h: Record<string, string>): boolean =>
      h['content-security-policy'] === csp &&
      h['x-content-type-options'] === 'nosniff' &&
      h['cross-origin-resource-policy'] === 'same-origin' &&
      h['cache-control'] === 'no-store' &&
      h['referrer-policy'] === 'no-referrer' &&
      h['permissions-policy'] === permissionsPolicy('self');
    const script = await get(`/game/edit-coin-run/scripts/${scriptId}.js?v=1`);
    const project = await get('/game/edit-coin-run/project.json');
    check(
      area,
      'what the service worker serves carries the headers of a file under /game/, the Worker policy among them',
      script.status === 200 &&
        project.status === 200 &&
        headersOk(script.headers) &&
        headersOk(project.headers) &&
        /^text\/javascript/.test(script.headers['content-type'] ?? '') &&
        project.headers['content-type'] === 'application/json',
      `script ${script.status} ${script.headers['content-type']}, project ${project.status} ${project.headers['content-type']}; content-security-policy equals the Worker's; nosniff, same-origin resource policy, no caching, no referrer, permissions policy`,
    );
    const sw = await get('/sw.js');
    check(
      area,
      "the service worker's own file is served with the Worker policy: no network, nothing to import",
      sw.status === 200 && headersOk(sw.headers) && /^text\/javascript/.test(sw.headers['content-type'] ?? ''),
      `/sw.js ${sw.status} ${sw.headers['content-type']}, csp ${sw.headers['content-security-policy']?.slice(0, 80)}`,
    );

    // What it will not serve.
    const requestsBefore = site.runtimeRequests.length;
    const refusals: [string, string, number, string?][] = [
      ['a game that is not stored', '/game/edit-nothing/project.json', 404],
      ['a script that is not stored', '/game/edit-coin-run/scripts/missing.js', 404],
      ['a source map that is not stored', '/game/edit-coin-run/scripts/missing.js.map', 404],
      ['an encoded slash', '/game/edit-coin-run/..%2fworker.js', 400],
      ['an encoded slash in a script name', '/game/edit-coin-run/scripts/..%2f..%2fproject.json', 400],
      ['dots written as %2e', '/game/edit-coin-run/%2e%2e%2fworker.js', 400],
      ['a backslash', '/game/edit-coin-run/..%5cworker.js', 400],
      ['another case', '/game/edit-coin-run/Project.json', 400],
      ['a letter spelled as %70', '/game/edit-coin-run/%70roject.json', 400],
      ['an id that is not one', '/game/edit-Coin/project.json', 400],
      ['a folder', '/game/edit-coin-run/', 400],
      ['a script name with a dot', '/game/edit-coin-run/scripts/a.b.js', 400],
      ['POST', '/game/edit-coin-run/project.json', 405, 'POST'],
      ['PUT', '/game/edit-coin-run/scripts/x.js', 405, 'PUT'],
      ['DELETE', '/game/edit-coin-run/project.json', 405, 'DELETE'],
    ];
    const wrong: string[] = [];
    for (const [name, path, status, method] of refusals) {
      const r = await get(path, method ?? 'GET');
      if (r.status !== status) wrong.push(`${name}: ${r.status} instead of ${status}`);
    }
    const reachedServer = site.runtimeRequests.slice(requestsBefore).filter((r) => r.includes('/game/edit-'));
    check(
      area,
      'the service worker refuses what is not a stored file, and none of it reaches the server',
      wrong.length === 0 && reachedServer.length === 0,
      wrong.length > 0
        ? wrong.join('; ')
        : `${refusals.length} requests: not stored 404, not a file name 400, other methods 405; requests that reached the server: ${reachedServer.length}`,
    );

    // Who may store a game.
    const keysBefore = await stored();
    const evil = { ...putMessage('edit-evil', example), project: example.project.replace('"Coin Run"', '"evil"') };
    await frame().evaluate((m) => window.postMessage(m, '*'), evil);
    await page.evaluate((src) => {
      const f = document.createElement('iframe');
      f.id = 'sibling';
      f.src = src;
      document.body.append(f);
    }, `${site.runtimeOrigin}/run.html?test=1`);
    await page.waitForFunction(`document.getElementById('sibling')?.contentWindow !== null`, { timeout: 10_000 });
    await sleep(1500);
    const sibling = page.frames().find((f) => f.url().includes('test=1'));
    await sibling?.evaluate((m) => {
      (window.parent.frames[0] as Window).postMessage(m, '*');
    }, evil);
    await sleep(1500);
    const keysAfter = await stored();
    const evilFetched = await get('/game/edit-evil/project.json');
    await page.evaluate(() => document.getElementById('sibling')?.remove());
    check(
      area,
      "only the shell's window can hand over a game: the page's own window and a sibling frame are ignored",
      sibling !== undefined && JSON.stringify(keysBefore) === JSON.stringify(keysAfter) && evilFetched.status === 404,
      `stored files before and after: ${keysBefore.length} and ${keysAfter.length}; /game/edit-evil/project.json: ${evilFetched.status}; the sibling frame was ${sibling ? 'found' : 'missing'}`,
    );

    // What the shell may hand over.
    const big = 'x'.repeat(250 * 1024);
    const wrongId = await toFrame(page, site, putMessage('coin-run', example), ['gamePut'], 1500);
    const hugeProject = await toFrame(page, site, { ...putMessage('edit-huge', example), project: 'x'.repeat(16 * 1024 * 1024 + 1) }, ['gamePut'], 1500);
    const traversal = await toFrame(page, site, putMessage('edit-../../worker', example), ['gamePut'], 1500);
    const tooMuch = await toFrame(
      page,
      site,
      { type: 'putGame', game: 'edit-toomuch', project: example.project, scripts: Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, code: big })) },
      ['gamePut'],
      10_000,
    );
    const twice = await toFrame(
      page,
      site,
      {
        type: 'putGame',
        game: 'edit-twice',
        project: example.project,
        scripts: [
          { id: 'a', code: '' },
          { id: 'a', code: '' },
        ],
      },
      ['gamePut'],
      10_000,
    );
    const afterRefusals = await stored();
    const stillServed = await get('/game/edit-coin-run/project.json');
    const shippedStillServer = await get('/game/coin-run/project.json');
    check(
      area,
      'a game with a wrong id, a path in its id, too much text, too many bytes or a script twice is not stored, and the stored game stays',
      wrongId === undefined &&
        hugeProject === undefined &&
        traversal === undefined &&
        tooMuch?.ok === false &&
        /total/.test(String(tooMuch.message)) &&
        twice?.ok === false &&
        /twice/.test(String(twice.message)) &&
        JSON.stringify(afterRefusals) === JSON.stringify(keysBefore) &&
        stillServed.status === 200 &&
        shippedStillServer.status === 200,
      `wrong id, huge project, path in the id: ignored with no answer; too many bytes: "${String(tooMuch?.message).slice(0, 70)}"; a script twice: "${String(twice?.message).slice(0, 50)}"; stored files unchanged (${afterRefusals.length}); the game that ships is still served by the server (${shippedStillServer.status})`,
    );

    // What a script can reach.
    await toFrame(page, site, { type: 'load', game: 'adv-edit-probes' }, ['loaded', 'error'], 20_000);
    const probed = await until(page, site, (s) => vars(s).reported === 1 || hasError(s), 30_000);
    const probes = probeResults(probed.snap);
    const mustBlock = Object.keys(probes).filter((k) => k !== 'edit_import_stored_script');
    const notBlocked = mustBlock.filter((k) => !(probes[k] ?? '').startsWith('blocked:'));
    check(
      area,
      "a hostile script cannot reach the stored game's cache, its service worker or its files (adv-edit-probes)",
      !probed.timedOut && !hasError(probed.snap) && notBlocked.length === 0 && mustBlock.length >= 9,
      notBlocked.length > 0
        ? `not blocked: ${notBlocked.map((k) => `${k}=${probes[k]}`).join(', ')}`
        : `${mustBlock.length} attempts blocked: ${mustBlock.join(', ')}${probed.timedOut ? '' : ''}`,
    );
    check(
      area,
      "a script can import a compiled script of the stored game, which is the person's own code and runs in the same locked-down Worker (reported, not a failure)",
      probes.edit_import_stored_script === 'allowed',
      `import of /game/edit-coin-run/scripts/${scriptId}.js -> ${probes.edit_import_stored_script}; it has no network, no storage and no way to send anything out`,
    );

    // Another game ships with the build: the service worker leaves it alone. And the cache can be emptied.
    await frame().evaluate(() => caches.delete('retro32-edit-game'));
    const gone = await get('/game/edit-coin-run/project.json');
    const shipped = await toFrame(page, site, { type: 'load', game: 'coin-run' }, ['loaded', 'error'], 20_000);
    const running = await until(page, site, (s) => tick(s) > 10 && s.state?.terminated !== true, 20_000);
    const fromServer = site.runtimeRequests.filter((r) => r.includes('/game/coin-run/project.json'));
    check(
      area,
      'with the cache emptied nothing of the edited game is served, and a game that ships with the build still loads from the server',
      gone.status === 404 && shipped?.type === 'loaded' && !running.timedOut && fromServer.length >= 1,
      `edited game after the cache was deleted: ${gone.status}; coin-run loaded (tick ${tick(running.snap)}), its project file came from the server ${fromServer.length} time(s)`,
    );

    // One edited game at a time.
    const first = await toFrame(page, site, putMessage('edit-first', example), ['gamePut'], 20_000);
    const second = await toFrame(page, site, putMessage('edit-second', example), ['gamePut'], 20_000);
    const keys = await stored();
    const firstGone = await get('/game/edit-first/project.json');
    const secondThere = await get('/game/edit-second/project.json');
    check(
      area,
      'a second game replaces the first: one edited game is stored at a time',
      first?.ok === true &&
        second?.ok === true &&
        keys.every((k) => k.startsWith('/game/edit-second/')) &&
        keys.length === 5 &&
        firstGone.status === 404 &&
        secondThere.status === 200,
      `stored after the second: ${keys.length} files, all of edit-second; edit-first -> ${firstGone.status}; edit-second -> ${secondThere.status}`,
    );

    const out = leaks(site, canary, ids, true);
    check(
      area,
      'nothing reached the canary server or another path of the runtime server during these rows',
      out.length === 0,
      out.length > 0
        ? out.slice(0, 6).join(', ')
        : `canary hits 0; ${site.runtimeRequests.length} requests to the runtime server, all of the pages' and games' own files and /sw.js`,
    );
  } finally {
    await page.close();
    await context.close();
  }
}

// -- Main ---------------------------------------------------------------------------------------------------------------------------

async function recovery(cx: CaseContext): Promise<void> {
  // After the worst of the hostile games, a good game must still start in the same shell page.
  const area = `hostile script (${cx.layer === 'lockdown' ? 'lockdown on' : 'lockdown off, CSP and page checks only'})`;
  const page = await newShellPage(cx.browser, cx.site, 'adv-loop-forever');
  try {
    await until(page, cx.site, hasError, 15_000);
    await page.select('#game', 'gem-garden');
    const { snap, timedOut } = await until(page, cx.site, (s) => !hasError(s) && tick(s) > 20 && s.state !== undefined, 30_000);
    const gone = await workersDown(cx.browser, 1, 8000);
    check(
      area,
      'after the Worker was ended, another game starts in the same page',
      !timedOut && !hasError(snap) && gone >= 0,
      `tick ${tick(snap)}; the ended Worker was gone ${gone} ms after the new game's Worker was up (Workers alive now: ${workersAlive(cx.browser)})`,
    );
  } finally {
    await page.close();
  }
}

/** `ADV_ONLY=crash,reload` runs only those parts, to iterate on one finding; the full run is what counts. */
const only = process.env.ADV_ONLY?.split(',').map((x) => x.trim());
const selected = (part: string): boolean => !only || only.includes(part);

async function main(): Promise<number> {
  const canary = await createCanary();
  const hostile = hostileGames(canary.origin);
  const byId = new Map(hostile.map((g) => [g.id, g]));
  const oom: HostileGame = {
    id: 'adv-oom',
    title: 'allocates until the process runs out of heap',
    source: `import { Behavior, vars } from 'retro32';
const hold: number[][] = [];
export default class extends Behavior { onUpdate() { for (let i = 0; i < 100; i++) hold.push(new Array(1000000).fill(i)); vars.set('done', 1); } }`,
  };
  const lockdownModule = await import('../../scripting/src/lockdown.ts');
  LOCKED_GLOBALS = new Set(lockdownModule.lockedGlobals());

  const examples = await Promise.all(GAMES.map((id) => compileExample(id)));
  const compiled = await Promise.all([...hostile, oom].map(compileHostile));
  const dirs: Record<Layer, string> = { lockdown: `${root}dist/test-pages/adversarial/lockdown`, none: `${root}dist/test-pages/adversarial/no-lockdown` };
  const reloadGame = await compileHostile({ id: RELOAD_ID, title: 'reload', source: RELOAD.v1 });
  for (const layer of ['lockdown', 'none'] as const)
    await buildRuntime(dirs[layer], { games: [...examples, ...compiled, reloadGame], noLockdown: layer === 'none' });
  const ids = [...GAMES, ...hostile.map((g) => g.id), 'adv-oom', RELOAD_ID];

  const browser = await puppeteer.launch({ executablePath: chromePath(), headless: true, args: CHROME_ARGS });
  const sites: Site[] = [];
  try {
    console.log(`browser: ${await browser.version()}`);
    for (const layer of ['lockdown', 'none'] as const) {
      const site = await serveSite({ shellDir: `${root}demo/dist`, runtimeDir: dirs[layer] });
      sites.push(site);
      const cx: CaseContext = { browser, site, canary, layer, ids };
      if (selected('scripts')) await hostileScripts(cx, byId);
      if (selected('scripts')) await recovery(cx);
      if (layer === 'lockdown') {
        if (selected('page')) {
          await pageBoundary(browser, site, canary);
          await sameHostRefused(browser, site);
        }
        if (selected('headers')) {
          shippedBuild(dirs.lockdown);
          await headerChecks(site);
        }
        if (selected('reload')) await hotReload(browser, site, dirs.lockdown);
        if (selected('frozen')) await frozenFrame(browser, site);
        const coinRun = examples.find((g) => g.id === 'coin-run');
        if (coinRun && selected('edit')) await editGame(browser, site, canary, ids, coinRun);
      }
    }
  } finally {
    await browser.close();
  }
  try {
    // The memory test starts a Chrome of its own, after the main one has exited: two Chromes at once do not both get a software GPU.
    const lockdownSite = sites[0];
    if (lockdownSite && selected('crash')) await crashingFrame(lockdownSite, canary);
  } finally {
    for (const s of sites) await s.close();
    await canary.close();
  }
  const failed = rows.filter((r) => !r.ok).length;
  const table = [
    '| area | case | result | evidence |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.area} | ${r.name} | ${r.ok ? (r.detail.startsWith('NOT VERIFIED') ? 'not verified' : 'pass') : 'FAIL'} | ${r.detail} |`),
  ].join('\n');
  mkdirSync(`${root}dist`, { recursive: true });
  writeFileSync(`${root}dist/adversarial-report.md`, `${table}\n`);
  console.log(`\n${rows.length} rows, ${failed} failed; report: dist/adversarial-report.md`);
  return failed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const failed = await main();
  if (failed > 0) process.exit(1);
}
