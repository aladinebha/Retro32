/**
 * What the editor's browser checks share: starting Chrome, opening the editor in a clean browser context, collecting
 * everything that would show a problem (console errors and warnings, uncaught errors, failed requests, error responses,
 * Content Security Policy violations), and the table of results.
 *
 * "A scripted person": the checks press buttons and type into fields the way a person would, by what they say on the
 * screen, and read the result from the screen and from the browser's own storage. That is a program driving the interface,
 * not a human trying it, and the report says so.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { joinProject, type ProjectParts } from '@retro32/project';
import { PNG } from 'pngjs';
import puppeteer, {
  type Browser,
  type BrowserContext,
  type ElementHandle,
  type KeyInput,
  type Page,
  type ScreenshotOptions,
  type Viewport,
} from 'puppeteer-core';
import { CHROME_ARGS, chromePath } from './chrome.ts';

export const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * The built site the checks serve: `demo/dist`, or the copy named after `--dist <dir>`, for example one that was made to be broken on purpose,
 * to see that the checks notice. A run against another copy prints its report and does not write `dist/editor-report.md`.
 */
export const distArg: string | undefined = process.argv.includes('--dist') ? process.argv[process.argv.indexOf('--dist') + 1] : undefined;
export const shellDir: string = distArg === undefined ? `${root}demo/dist` : resolve(distArg);

/** Where the checks leave screenshots (for a person to look at; nothing reads them back). Made when first asked for. */
export function shotPath(name: string): string {
  const dir = join(tmpdir(), 'retro32-editor-check');
  mkdirSync(dir, { recursive: true });
  return join(dir, name);
}

/** The editors the run has opened, newest last: when a group fails, the screen of the newest is what the failure was looking at. */
export const opened: { page: Page }[] = [];

/** What the checks read of a stored project. */
export interface SavedProject {
  name: string;
  entryScene: string;
  scenes: { id: string; name: string; entities: { id: number; name: string; parent?: number; components: Record<string, unknown> }[] }[];
}

/** The first entity with that name, in any scene. */
export const entityNamed = (p: SavedProject | undefined, name: string) => p?.scenes.flatMap((s) => s.entities).find((e) => e.name === name);

/** One component of the entity with that name. */
export const componentOf = (p: SavedProject | undefined, entity: string, component: string): Record<string, unknown> | undefined =>
  entityNamed(p, entity)?.components[component] as Record<string, unknown> | undefined;

export interface Row {
  area: string;
  name: string;
  status: 'pass' | 'FAIL' | 'not verified';
  detail: string;
}

export class Report {
  readonly rows: Row[] = [];

  /** `detail` is what was seen; a value that was not there at all is reported as such. */
  check(area: string, name: string, ok: boolean, seen: string | undefined): boolean {
    const detail = seen ?? '(nothing)';
    this.rows.push({ area, name, status: ok ? 'pass' : 'FAIL', detail: detail.replaceAll('|', '/').replaceAll('\n', ' ') });
    console.log(`${ok ? 'pass' : 'FAIL'}  ${area} | ${name} | ${detail.replaceAll('\n', ' ').slice(0, 240)}`);
    return ok;
  }

  notVerified(area: string, name: string, detail: string): void {
    this.rows.push({ area, name, status: 'not verified', detail: detail.replaceAll('|', '/') });
    console.log(`n/v   ${area} | ${name} | ${detail}`);
  }

  get failed(): number {
    return this.rows.filter((r) => r.status === 'FAIL').length;
  }

  write(path: string, title: string, intro: string): void {
    const lines = [`# ${title}`, '', intro, '', '| area | check | result | evidence |', '|---|---|---|---|'];
    for (const r of this.rows) lines.push(`| ${r.area} | ${r.name} | ${r.status} | ${r.detail} |`);
    const pass = this.rows.filter((r) => r.status === 'pass').length;
    lines.push('', `${pass} passed, ${this.failed} failed, ${this.rows.filter((r) => r.status === 'not verified').length} not verified.`, '');
    writeFileSync(path, lines.join('\n'));
  }
}

export async function launch(extra: string[] = []): Promise<Browser> {
  return puppeteer.launch({
    executablePath: chromePath(),
    headless: true,
    // No background network (component updates and the like): a check that finds nothing but the site's own requests is easier to trust.
    args: [
      ...CHROME_ARGS,
      '--disable-background-networking',
      '--disable-component-update',
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      ...extra,
    ],
    defaultViewport: { width: 1280, height: 800 },
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  });
}

export const DESKTOP: Viewport = { width: 1280, height: 800 };
export const PHONE: Viewport = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
export const SMALL_PHONE: Viewport = { width: 360, height: 640, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

export const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

/** Reads until `ok` holds; throws, with the last thing read, when the time is up. */
export async function waitFor<T>(read: () => Promise<T>, ok: (v: T) => boolean, timeout: number, what: string): Promise<T> {
  const end = Date.now() + timeout;
  let last: T | undefined;
  do {
    last = await read();
    if (ok(last)) return last;
    await sleep(60);
  } while (Date.now() < end);
  throw new Error(`timed out waiting for ${what}; last read: ${JSON.stringify(last).slice(0, 240)}`);
}

/** Whether a control is greyed out: a disabled button or field, or one that says it is (`aria-disabled`). A click on it does nothing. */
function isGreyedOut(h: ElementHandle): Promise<boolean> {
  return h.evaluate((e) => (e as HTMLButtonElement).disabled === true || e.getAttribute('aria-disabled') === 'true');
}

/** What the 2D viewport reports of its camera, and where its canvas is on the page. */
export interface VpGeometry {
  cx: number;
  cy: number;
  zoom: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What the 3D viewport reports of its camera (the point looked at, how it is turned, how far, its field of view and the shape of the picture), and where its canvas is on the page. */
export interface Vp3Geometry {
  target: [number, number, number];
  yaw: number;
  pitch: number;
  distance: number;
  fovY: number;
  aspect: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where a world point is on the page (CSS pixels), by the textbook formula for a camera that looks at a point from a distance: written again here, and not
 * taken from the editor, so that it is a check of the editor and not a copy of it. `depth` is how far in front of the camera the point is.
 */
export function projectWith(g: Vp3Geometry, p: readonly [number, number, number]): { x: number; y: number; depth: number } {
  const cp = Math.cos(g.pitch);
  const dir = [cp * Math.sin(g.yaw), Math.sin(g.pitch), cp * Math.cos(g.yaw)] as const;
  const eye = [g.target[0] + g.distance * dir[0], g.target[1] + g.distance * dir[1], g.target[2] + g.distance * dir[2]] as const;
  const f = [-dir[0], -dir[1], -dir[2]] as const;
  // right = f x up (0, 1, 0) = (-f.z, 0, f.x), normalised; up' = right x f
  const rl = Math.hypot(f[2], f[0]) || 1;
  const right = [-f[2] / rl, 0, f[0] / rl] as const;
  const up = [right[1] * f[2] - right[2] * f[1], right[2] * f[0] - right[0] * f[2], right[0] * f[1] - right[1] * f[0]] as const;
  const rel = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]] as const;
  const dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const depth = dot(rel, f);
  const t = Math.tan(g.fovY / 2);
  const nx = dot(rel, right) / (depth * t * g.aspect);
  const ny = dot(rel, up) / (depth * t);
  return { x: g.left + (nx * 0.5 + 0.5) * g.width, y: g.top + (0.5 - ny * 0.5) * g.height, depth };
}

/** A picture as numbers: RGBA, 8 bits each, row by row. */
export class Pixels {
  readonly data: Uint8Array;
  readonly width: number;
  readonly height: number;

  constructor(data: Uint8Array, width: number, height: number) {
    this.data = data;
    this.width = width;
    this.height = height;
  }

  at(x: number, y: number): [number, number, number] {
    const i = (Math.round(y) * this.width + Math.round(x)) * 4;
    return [this.data[i] as number, this.data[i + 1] as number, this.data[i + 2] as number];
  }

  /** How many pixels of the box (x, y, w, h) are further than `tolerance` (per channel) from `colour`. */
  countOther(x: number, y: number, w: number, h: number, colour: readonly number[], tolerance = 3): number {
    let n = 0;
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const p = this.at(x + i, y + j);
        if (p.some((v, k) => Math.abs(v - (colour[k] as number)) > tolerance)) n++;
      }
    }
    return n;
  }
}

/** A page with its problems recorded. */
export class Ed {
  readonly page: Page;
  /** Everything that would show a bug: not cleared by navigation, so a check reads it when it is done. */
  readonly problems: string[] = [];

  constructor(page: Page) {
    this.page = page;
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warn') this.problems.push(`console.${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => this.problems.push(`uncaught: ${e instanceof Error ? e.message : String(e)}`));
    page.on('requestfailed', (r) => {
      // The page's own navigation away from a request that was still running is not a failure of the site.
      if (r.failure()?.errorText !== 'net::ERR_ABORTED') this.problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400) this.problems.push(`response ${r.status()}: ${r.url()}`);
    });
  }

  /** Content Security Policy violations the page saw (the browser also reports them as console errors; this has the details). */
  async violations(): Promise<string[]> {
    return this.page.evaluate(() => (globalThis as unknown as { __csp?: string[] }).__csp ?? []);
  }

  /** Waits for a selector and returns its handle. */
  async wait(selector: string, timeout = 10_000): Promise<ElementHandle> {
    const handle = await this.page.waitForSelector(selector, { timeout, visible: true });
    if (!handle) throw new Error(`no ${selector}`);
    return handle;
  }

  /** The visible element matching `selector` whose text contains `text`. */
  async find(selector: string, text: string): Promise<ElementHandle | undefined> {
    for (const h of await this.page.$$(selector)) {
      const [t, visible] = await h.evaluate((e) => [e.textContent ?? '', (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed']);
      if (visible && (t as string).includes(text)) return h;
    }
    return undefined;
  }

  /**
   * Waits until an element with that text exists and is not greyed out, then presses it. A person does the same: the library's buttons are greyed
   * while the editor saves and reads the list (after the Back button, after a delete), a click on one does nothing, and they click again when it
   * is back. A control that stays greyed out is reported as such.
   */
  async press(selector: string, text: string, timeout = 10_000): Promise<void> {
    const end = Date.now() + timeout;
    let greyed = false;
    for (;;) {
      const h = await this.find(selector, text);
      if (h) {
        if (!(await isGreyedOut(h))) {
          await h.click();
          return;
        }
        greyed = true;
      }
      if (Date.now() > end) throw new Error(`nothing to press: ${selector} containing "${text}"${greyed ? ' (it stays greyed out)' : ''}`);
      await sleep(50);
    }
  }

  /** As `press`, for a control that has no text of its own (an icon with a name): the first visible one that matches `selector`. */
  async click(selector: string, timeout = 10_000): Promise<void> {
    const end = Date.now() + timeout;
    let greyed = false;
    for (;;) {
      for (const h of await this.page.$$(selector)) {
        const visible = await h.evaluate((e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).position === 'fixed');
        if (!visible) continue;
        if (await isGreyedOut(h)) {
          greyed = true;
          continue;
        }
        await h.click();
        return;
      }
      if (Date.now() > end) throw new Error(`nothing to click: ${selector}${greyed ? ' (it stays greyed out)' : ''}`);
      await sleep(50);
    }
  }

  /** Waits until some visible element matching `selector` contains `text`. */
  async waitText(selector: string, text: string, timeout = 10_000): Promise<void> {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.find(selector, text)) return;
      await sleep(50);
    }
    throw new Error(`"${text}" did not appear in ${selector}; the page says: ${(await this.text()).slice(0, 300)}`);
  }

  async text(): Promise<string> {
    return this.page.evaluate(() => document.body.innerText);
  }

  /** Types into a field the way a person does: click it, select what is there, type, press Enter. */
  async type(selector: string, text: string): Promise<void> {
    const field = await this.wait(selector);
    await field.click({ clickCount: 3 });
    await this.page.keyboard.type(text);
    await this.page.keyboard.press('Enter');
  }

  /** A key with Ctrl held, as a person would press it. */
  async ctrl(key: 'Z' | 'Y' | 'S' | 'D' | 'z' | 'y' | 's' | 'd', shift = false): Promise<void> {
    const k = this.page.keyboard;
    await k.down('Control');
    if (shift) await k.down('Shift');
    await k.press({ Z: 'KeyZ', Y: 'KeyY', S: 'KeyS', D: 'KeyD' }[key.toUpperCase() as 'Z' | 'Y' | 'S' | 'D'] as KeyInput);
    if (shift) await k.up('Shift');
    await k.up('Control');
  }

  /** Files of the open project as they are in the browser's private file system, as base64 text: read with the raw API and not through the editor. */
  private async rawFiles(paths: readonly string[]): Promise<(Buffer | undefined)[]> {
    const id = new URL(this.page.url()).hash.replace('#/p/', '');
    const found = await this.page.evaluate(
      async (pid: string, wanted: readonly string[]) => {
        const root = await navigator.storage.getDirectory();
        const top = await (await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects')).getDirectoryHandle(pid);
        const read = async (rel: string): Promise<string | undefined> => {
          try {
            let dir = top;
            const parts = rel.split('/');
            const name = parts.pop() as string;
            for (const part of parts) dir = await dir.getDirectoryHandle(part);
            const bytes = new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
            let text = '';
            for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
            return btoa(text);
          } catch {
            return undefined;
          }
        };
        return Promise.all(wanted.map(read));
      },
      id,
      paths,
    );
    // What is `undefined` in the page arrives here as `null`.
    return found.map((text) => (typeof text === 'string' ? Buffer.from(text, 'base64') : undefined));
  }

  /** The project as stored, put together from its files; undefined while nothing is stored. */
  async saved(): Promise<SavedProject | undefined> {
    // Between two files of one save there is no project to be read: such a moment is waited out.
    for (let i = 0; i < 20; i++) {
      const [mark, saving, top] = await this.rawFiles(['mark', 'saving.json', 'project.json']);
      if (!top) return undefined;
      if (!saving) {
        const found = await this.joined(top).catch(() => undefined);
        const [after, savingAfter] = await this.rawFiles(['mark', 'saving.json']);
        if (found && !savingAfter && String(after) === String(mark)) return found;
      }
      await sleep(40);
    }
    return undefined;
  }

  private async joined(top: Buffer): Promise<SavedProject> {
    const { files: _, ...main } = JSON.parse(top.toString('utf8')) as ProjectParts;
    const paths: string[] = [];
    joinProject(main, (path) => {
      paths.push(path);
      return { id: path.replace(/^.*\/|\.json$/g, '') };
    });
    const parts = await this.rawFiles(paths);
    return joinProject(main, (path) => {
      const part = parts[paths.indexOf(path)];
      return part && (JSON.parse(part.toString('utf8')) as ProjectParts);
    }) as unknown as SavedProject;
  }

  /** A file of the open project as stored: its text, and for a picture or a sound the file as base64 text. */
  async readFile(path: string): Promise<string> {
    let [found] = await this.rawFiles([path]);
    // A picture has the name of what it holds. While another one takes its place, the name just read can be that of a file that is gone.
    for (let i = 0; i < 5 && path.startsWith('assets/') && !found; i++) {
      if (i > 0) await sleep(50);
      const [top] = await this.rawFiles(['project.json']);
      const name = top && (JSON.parse(top.toString('utf8')) as { files?: Record<string, string> }).files?.[path];
      [found] = name === undefined ? [] : await this.rawFiles([`assets/${name}${/\.\w+$/.exec(path)?.[0]}`]);
    }
    if (!found) throw new Error(`${path} is not stored`);
    return found.toString(path.startsWith('assets/') ? 'base64' : 'utf8');
  }

  /** Writes a file of the open project in the browser's private file system, as another tool would; the editor sees it the next time the project is opened. */
  async writeFile(path: string, text: string): Promise<void> {
    const id = new URL(this.page.url()).hash.replace('#/p/', '');
    await this.page.evaluate(
      async (pid: string, rel: string, body: string) => {
        const root = await navigator.storage.getDirectory();
        let dir = await (await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects')).getDirectoryHandle(pid);
        const parts = rel.split('/');
        const name = parts.pop() as string;
        for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(body);
        await w.close();
      },
      id,
      path,
      text,
    );
  }

  /** Waits until the stored project satisfies `ok`; returns it, or the last one read when the time runs out (so a check can say what it saw). */
  async savedUntil(ok: (p: SavedProject) => boolean, timeout = 12_000): Promise<SavedProject | undefined> {
    const end = Date.now() + timeout;
    let last: SavedProject | undefined;
    do {
      last = await this.saved();
      if (last && ok(last)) return last;
      await sleep(40);
    } while (Date.now() < end);
    return last;
  }

  /** Waits for the page to draw `n` frames (what a person would see after an action has been drawn). */
  async frames(n = 2): Promise<void> {
    await this.page.evaluate(
      (count) =>
        new Promise<void>((done) => {
          const tick = (left: number): void => {
            if (left <= 0) done();
            else requestAnimationFrame(() => tick(left - 1));
          };
          tick(count);
        }),
      n,
    );
  }

  // -- the screen of a project

  /** Whether the page is as narrow as a phone's: the places are at the bottom then, and the panels open over them. */
  private narrow(): boolean {
    return (this.page.viewport()?.width ?? 1280) < 900;
  }

  /** Goes to a place by its button. */
  async place(name: 'story' | 'scene' | 'animate' | 'code' | 'play'): Promise<void> {
    await this.click(`[data-place="${name}"]`);
    await this.wait(`.editor.at-${name}`);
  }

  /** Opens the list of the place that is open. It is always there on a wide screen. */
  async list(): Promise<void> {
    // After Stop the place that Play was pressed in comes back first.
    await this.wait('.editor:not(.at-play)');
    if (this.narrow() && (await this.page.$('.panel.list')) === null) await this.click('.strip button');
    await this.wait('.panel.list');
    await this.calm();
  }

  /** Opens the inspector. It is always there on a wide screen. */
  async side(): Promise<void> {
    if (this.narrow() && (await this.page.$('.panel.side')) === null) await this.press('.strip button', 'Inspector');
    await this.wait('.panel.side');
    await this.calm();
  }

  /** Opens the assets: a drawer from the bottom, or a panel on a phone. */
  async assets(): Promise<void> {
    if ((await this.page.$('.drawer, .panel[aria-label="Assets"]')) === null) await this.press(this.narrow() ? '.strip button' : '.bottombar button', 'Assets');
    await this.wait('.drawer, .panel[aria-label="Assets"]');
    await this.calm();
  }

  /** Until nothing on the page slides or fades any more: a person does not aim at what still moves. */
  async calm(): Promise<void> {
    await this.until(
      () => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity),
      3000,
      'the page to be still',
    );
  }

  /** Is it there and to be seen? */
  shown(selector: string): Promise<boolean> {
    return this.page.$$eval(selector, (l) => l.some((e) => (e as HTMLElement).checkVisibility()));
  }

  /** Adds something to the scene that is open: the button above the tree, and the name in the list it opens. */
  async addThing(name: string): Promise<void> {
    await this.list();
    await this.click('button[aria-label="Add a thing"]');
    await this.wait('.palette');
    await this.press('.palette-row', name);
  }

  /** What can be done with the selected things: an entry of the menu of the inspector. */
  async thingMenu(entry: string): Promise<void> {
    await this.click('button[aria-label="What can be done with it"]');
    await this.press('.menu button', entry);
  }

  /** Opens a project from the start page. */
  async openGame(name: string): Promise<void> {
    await this.click(`.card-open[aria-label="Open ${name}"]`);
    await this.wait('.editor .workspace');
  }

  /** An entry of the menu that a project has on the start page. */
  async gameMenu(name: string, entry: string): Promise<void> {
    await this.click(`button[aria-label="More for ${name}"]`);
    await this.press('.menu button', entry);
  }

  /** Scrolls the scene tree until the row of the first thing with this in its name is drawn and in view. */
  async seekThing(name: string): Promise<void> {
    await this.wait('.tree');
    for (let from = 0; ; ) {
      const next = await this.page.$eval(
        '.tree',
        (tree, text, top) => {
          if (top === 0) tree.scrollTop = 0;
          const row = [...tree.querySelectorAll('.row-name')].find((e) => e.textContent?.includes(text));
          if (row) {
            row.scrollIntoView({ block: 'nearest' });
            return -1;
          }
          const was = tree.scrollTop;
          tree.scrollTop += tree.clientHeight * 0.8;
          return tree.scrollTop === was ? -2 : tree.scrollTop;
        },
        name,
        from,
      );
      await this.frames(3);
      if (next === -1) return;
      if (next === -2) throw new Error(`nothing in the scene is called "${name}"`);
      from = next;
    }
  }

  /** Clicks a thing in the scene tree. */
  async pickThing(name: string): Promise<void> {
    await this.seekThing(name);
    await this.press('.tree .row-name', name);
  }

  /** Double-clicks an entity in the scene tree, wherever it is in the list: only the rows in view are drawn, so the list is scrolled until it is one of them. */
  /** The tree draws only the rows in view: how many things it has room for, how many rows are drawn, and the deepest of those at its end. */
  async treeSize(): Promise<{ all: number; drawn: number; deepest: number }> {
    await this.page.$eval('.tree', (e) => {
      e.scrollTop = e.scrollHeight;
    });
    await this.frames(3);
    const size = await this.page.$eval('.tree', (e) => {
      const rows = [...e.querySelectorAll<HTMLElement>('[role="treeitem"]')];
      const room = (e.querySelector('.tree-room') as HTMLElement).getBoundingClientRect().height;
      return {
        all: Math.round(room / ((rows[0] as HTMLElement).getBoundingClientRect().height || 1)),
        drawn: rows.length,
        deepest: Math.max(0, ...rows.map((r) => Number(r.getAttribute('aria-level') ?? 0))),
      };
    });
    await this.page.$eval('.tree', (e) => {
      e.scrollTop = 0;
    });
    await this.frames(2);
    return size;
  }

  async findInTree(id: number | undefined): Promise<void> {
    const row = `#row-${id}`;
    await this.page.$eval('.tree', (e) => {
      e.scrollTop = 0;
    });
    for (;;) {
      await this.frames(2);
      const more = await this.page.evaluate((selector) => {
        const list = document.querySelector('.tree') as HTMLElement;
        const e = document.querySelector(selector);
        const [box, at] = [list.getBoundingClientRect(), e?.getBoundingClientRect()];
        if (at && at.top >= box.top && at.bottom <= box.bottom) return false;
        const was = list.scrollTop;
        // Only the list is scrolled, as with a wheel.
        list.scrollTop += at ? at.top - box.top - box.height / 2 : box.height * 0.8;
        return list.scrollTop !== was;
      }, row);
      if (!more) break;
    }
    await this.page.click(row, { count: 2 });
  }

  /** The 2D viewport: its camera as the page reports it (the world point in the middle, CSS pixels per world unit) and where its canvas is on the page. */
  async vp(): Promise<VpGeometry> {
    return this.page.evaluate(() => {
      const o = document.querySelector<HTMLCanvasElement>('.vp-overlay');
      if (!o) throw new Error('there is no 2D viewport');
      const r = o.getBoundingClientRect();
      const [cx, cy, zoom] = (o.dataset.view ?? '0,0,1').split(',').map(Number);
      return { cx: cx as number, cy: cy as number, zoom: zoom as number, left: r.left, top: r.top, width: r.width, height: r.height };
    });
  }

  /** Where a world point is on the page, in CSS pixels. */
  async vpPoint(wx: number, wy: number): Promise<{ x: number; y: number }> {
    const g = await this.vp();
    return { x: g.left + (wx - g.cx) * g.zoom + g.width / 2, y: g.top + (wy - g.cy) * g.zoom + g.height / 2 };
  }

  /** The world point under a point of the page. */
  async vpWorld(px: number, py: number): Promise<{ x: number; y: number }> {
    const g = await this.vp();
    return { x: (px - g.left - g.width / 2) / g.zoom + g.cx, y: (py - g.top - g.height / 2) / g.zoom + g.cy };
  }

  /** The 3D viewport: its camera as the page reports it, and where its canvas is on the page. */
  async vp3(): Promise<Vp3Geometry> {
    return this.page.evaluate(() => {
      const o = document.querySelector<HTMLCanvasElement>('.vp-overlay');
      if (!o) throw new Error('there is no viewport');
      const r = o.getBoundingClientRect();
      const n = (o.dataset.view ?? '').split(',').map(Number);
      if (n.length !== 8 || n.some((v) => !Number.isFinite(v))) throw new Error(`the overlay does not report a 3D camera: "${o.dataset.view}"`);
      return {
        target: [n[0], n[1], n[2]] as [number, number, number],
        yaw: n[3] as number,
        pitch: n[4] as number,
        distance: n[5] as number,
        fovY: n[6] as number,
        aspect: n[7] as number,
        left: r.left,
        top: r.top,
        width: r.width,
        height: r.height,
      };
    });
  }

  /** Where a world point is on the page, in CSS pixels, for the 3D viewport's camera as it is now. */
  async vp3Point(x: number, y: number, z: number): Promise<{ x: number; y: number; depth: number }> {
    return projectWith(await this.vp3(), [x, y, z]);
  }

  /** The number of pictures the 2D viewport has drawn so far. */
  async drawn(): Promise<number> {
    return this.page.evaluate(() => Number(document.querySelector<HTMLElement>('.vp-area')?.dataset.drawn ?? 0));
  }

  /** The page as pixels (what is on the screen, the WebGL picture and the overlay together), or a part of it given in CSS pixels. */
  async pixels(clip?: { x: number; y: number; width: number; height: number }): Promise<Pixels> {
    // The whole screen, cut here. Asked for a part, the browser moves the page for a moment so that the part lies in its corner, and now and then keeps
    // sending the mouse to where the game's frame was in that moment: every later press on the page is lost.
    const png = PNG.sync.read(Buffer.from(await this.page.screenshot({ type: 'png', optimizeForSpeed: true })));
    if (!clip) return new Pixels(png.data, png.width, png.height);
    const scale = png.width / (await this.page.evaluate(() => innerWidth));
    const [left, top] = [Math.round(clip.x), Math.round(clip.y)];
    const [x, y] = [Math.round(left * scale), Math.round(top * scale)];
    const [w, h] = [Math.round((clip.x + clip.width - left) * scale), Math.round((clip.y + clip.height - top) * scale)];
    if (x < 0 || y < 0 || x + w > png.width || y + h > png.height) throw new Error(`the part ${JSON.stringify(clip)} is not on the screen`);
    const part = new PNG({ width: w, height: h });
    PNG.bitblt(png, part, x, y, w, h, 0, 0);
    return new Pixels(part.data, w, h);
  }

  /**
   * The browser takes the graphics of the scene view away and gives none for a while, as it does when their driver starts again. Tells what the page said
   * meanwhile, whether the picture came back on another canvas, and how many pixels of the box are not what they were.
   */
  async loseGraphics(clip: { x: number; y: number; width: number; height: number }): Promise<{ said: string; back: boolean; other: number }> {
    const before = await this.pixels(clip);
    const drawn = await this.drawn();
    await this.page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('.vp-picture');
      // Not an attribute: the new canvas has all of those.
      if (canvas) Object.assign(canvas, { lost: true });
      canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
      const real = HTMLCanvasElement.prototype.getContext;
      const none = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        return /webgl/.test(type) ? null : (real as (...a: unknown[]) => unknown).call(this, type, ...rest);
      };
      HTMLCanvasElement.prototype.getContext = none as typeof real;
      Object.assign(window, {
        graphicsAgain: () => {
          HTMLCanvasElement.prototype.getContext = real;
        },
      });
    });
    await this.page
      .waitForFunction(() => /getting it back/.test(document.querySelector('.vp-note')?.textContent ?? ''), { timeout: 3000 })
      .catch(() => undefined);
    const said = await this.page.evaluate(() => document.querySelector('.vp-note')?.textContent ?? '');
    await this.page.evaluate(() => (window as unknown as { graphicsAgain(): void }).graphicsAgain());
    const back = await this.page
      .waitForFunction(
        (n) => {
          const canvas = document.querySelector('.vp-picture');
          const again = Number(document.querySelector<HTMLElement>('.vp-area')?.dataset.drawn ?? 0) > n;
          return again && canvas !== null && !('lost' in canvas) && document.querySelector('.vp-note.warn') === null;
        },
        { timeout: 8000 },
        drawn,
      )
      .then(
        () => true,
        () => false,
      );
    await this.frames(3);
    const after = await this.pixels(clip);
    let other = 0;
    for (let i = 0; i < before.data.length; i += 4)
      if ([0, 1, 2].some((k) => Math.abs((before.data[i + k] as number) - (after.data[i + k] as number)) > 2)) other++;
    return { said, back, other };
  }

  /** The overlay canvas's own pixels (what the editor drew over the picture), read back from the canvas itself, as [r, g, b, a] at CSS-pixel positions of the canvas. */
  async overlayAt(points: readonly [number, number][]): Promise<number[][]> {
    return this.page.evaluate(
      (pts) => {
        const o = document.querySelector<HTMLCanvasElement>('.vp-overlay');
        if (!o) throw new Error('there is no overlay');
        // Read from a copy made for reading: the editor's own canvas is left alone, and the browser has nothing to say about repeated reads of it.
        const copy = document.createElement('canvas');
        copy.width = o.width;
        copy.height = o.height;
        const ctx = copy.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('no canvas to read with');
        ctx.drawImage(o, 0, 0);
        const k = o.width / o.getBoundingClientRect().width;
        return pts.map(([x, y]) => [...ctx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data]);
      },
      points as [number, number][],
    );
  }

  /** Waits for a condition that the page evaluates. */
  async until(fn: () => boolean | Promise<boolean>, timeout = 10_000, what = 'condition'): Promise<void> {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await this.page.evaluate(fn)) return;
      await sleep(50);
    }
    throw new Error(`timed out waiting for ${what}`);
  }
}

export interface OpenOptions {
  viewport?: Viewport;
  /** Source that runs in the page before any of its own code (to take a browser feature away, for instance). */
  before?: string;
  path?: string;
}

/**
 * Taking a picture changes the emulated screen for a moment, and on a busy machine a tap right after it does not reach the page: 5 of 24 such taps on
 * Stop were lost, and none of 24 without a picture before them. So a picture is finished when the page has drawn again; it is the tool's doing, not the editor's.
 * A picture of a part of the page would even make the page taller while it is taken (a running game was drawn for a screen of another shape, and 2 of 42
 * clicks on a button in it went beside it), unless it stays within the viewport.
 */
function settledPictures(page: Page): void {
  const take = page.screenshot.bind(page) as (options?: ScreenshotOptions) => Promise<Uint8Array & string>;
  page.screenshot = (async (options?: ScreenshotOptions) => {
    const picture = await take({ captureBeyondViewport: false, ...options });
    const drawn = page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))));
    // A page that cannot draw (it crashed, or it is on its way out) is not waited for.
    await Promise.race([drawn.catch(() => undefined), sleep(1500)]);
    return picture;
  }) as typeof page.screenshot;
}

/** Opens the editor in a new page of `context`. */
export async function openEditor(context: BrowserContext, base: string, opts: OpenOptions = {}): Promise<Ed> {
  const page = await context.newPage();
  const ed = new Ed(page);
  opened.push(ed);
  await page.setViewport(opts.viewport ?? DESKTOP);
  settledPictures(page);
  await page.evaluateOnNewDocument(`
    globalThis.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => globalThis.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
    ${opts.before ?? ''}
  `);
  await page.goto(`${base}${opts.path ?? '/editor/'}`, { waitUntil: 'load' });
  return ed;
}

/** Opens the editor in a browser context of its own, with a new empty 2D game whose picture has been drawn. */
export async function openNew2D(browser: Browser, base: string, viewport?: Viewport): Promise<{ context: BrowserContext; ed: Ed }> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, viewport ? { viewport } : {});
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  await ed.until(() => document.querySelector<HTMLElement>('.vp-area')?.dataset.drawn !== undefined);
  return { context, ed };
}
