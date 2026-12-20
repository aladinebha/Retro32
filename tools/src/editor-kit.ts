/**
 * What the editor's browser checks share: starting Chrome, opening the editor in a clean browser context, collecting
 * everything that would show a problem (console errors and warnings, uncaught errors, failed requests, error responses,
 * Content Security Policy violations), and the table of results.
 *
 * "A scripted person": the checks press buttons and type into fields the way a person would, by what they say on the
 * screen, and read the result from the screen and from the browser's own storage. That is a program driving the interface,
 * not a human trying it, and the report says so.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer, { type Browser, type BrowserContext, type ElementHandle, type KeyInput, type Page, type Viewport } from 'puppeteer-core';
import { CHROME_ARGS, chromePath } from './chrome.ts';

export const root = fileURLToPath(new URL('../../', import.meta.url));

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

  check(area: string, name: string, ok: boolean, detail: string): boolean {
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

  /** Waits until an element with that text exists, then presses it. */
  async press(selector: string, text: string, timeout = 10_000): Promise<void> {
    const end = Date.now() + timeout;
    for (;;) {
      const h = await this.find(selector, text);
      if (h) {
        await h.click();
        return;
      }
      if (Date.now() > end) throw new Error(`nothing to press: ${selector} containing "${text}"`);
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

  /** The project as stored in the browser's private file system, read with the raw API and not through the editor; undefined while nothing is stored. */
  async saved(): Promise<SavedProject | undefined> {
    const id = new URL(this.page.url()).hash.replace('#/p/', '');
    const text = await this.page.evaluate(async (pid: string) => {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await (await (await root.getDirectoryHandle('retro32-editor')).getDirectoryHandle('projects')).getDirectoryHandle(pid);
        return await (await (await dir.getFileHandle('project.json')).getFile()).text();
      } catch {
        return undefined;
      }
    }, id);
    return text === undefined ? undefined : (JSON.parse(text) as SavedProject);
  }

  /** Waits until the stored project satisfies `ok`; returns it, or the last one read when the time runs out (so a check can say what it saw). */
  async savedUntil(ok: (p: SavedProject) => boolean, timeout = 5000): Promise<SavedProject | undefined> {
    const end = Date.now() + timeout;
    let last: SavedProject | undefined;
    do {
      last = await this.saved();
      if (last && ok(last)) return last;
      await sleep(40);
    } while (Date.now() < end);
    return last;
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

/** Opens the editor in a new page of `context`. */
export async function openEditor(context: BrowserContext, base: string, opts: OpenOptions = {}): Promise<Ed> {
  const page = await context.newPage();
  const ed = new Ed(page);
  await page.setViewport(opts.viewport ?? DESKTOP);
  await page.evaluateOnNewDocument(`
    globalThis.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => globalThis.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
    ${opts.before ?? ''}
  `);
  await page.goto(`${base}${opts.path ?? '/editor/'}`, { waitUntil: 'load' });
  return ed;
}
