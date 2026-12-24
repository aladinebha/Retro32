/**
 * The phone sweep (the `sweep` group of `editor-check.ts`): headless Chrome with a phone-sized emulated screen, 390 x 844 and
 * 360 x 640, walks through the editor's screens one after another and audits each of them. A program does the walking and the
 * measuring; it is not a person with a phone, and the report says so.
 *
 * What is audited on every screen, for every control that is on it (buttons, links, fields, switches, tabs, menu items; the text
 * of the code editor itself is left out, its extra keys are not):
 *   - the control is at least 44 x 44 CSS pixels;
 *   - the control lies inside the screen sideways, and the page does not scroll sideways;
 *   - the control can be reached: scrolled into view, the point at its middle belongs to it and not to something laid over it;
 *   - the control has a name that a screen reader would say;
 *   - the text on the screen has the contrast WCAG 2.2 asks for (4.5:1, 3:1 for large text) and a field or button has a boundary of 3:1
 *     against what is behind it. These two are computed from the colours the browser reports for each element, layer by layer; text over
 *     a picture or a gradient cannot be computed that way and is counted, not guessed.
 * A dialog that holds the focus (a modal) is audited alone, because what lies under its backdrop is out of reach on purpose.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodePng, type ImageData8 } from '@retro32/runtime';
import type { Browser } from 'puppeteer-core';
import { chooseFile } from './editor-check-zip.ts';
import { type Ed, entityNamed, openEditor, PHONE, type Report, SMALL_PHONE, shotPath, sleep } from './editor-kit.ts';

const A = 'phone sweep';

export interface Audit {
  controls: number;
  small: string[];
  outside: string[];
  covered: string[];
  unnamed: string[];
  pageSideways: boolean;
  scrollers: string[];
  /** Text below the contrast WCAG asks for, with the ratio found. */
  lowText: string[];
  /** Pieces of text measured, and how many could not be (a picture or a gradient behind them). */
  texts: number;
  textsUnknown: number;
  /** Fields and buttons whose edge or fill is less than 3:1 against what is behind them. */
  noBoundary: string[];
  /** Fields and buttons with an edge or a fill that were measured. */
  bounded: number;
  /** Fields and buttons that have neither a border nor a fill: their text or glyph is what shows them (counted, not failed). */
  bare: number;
}

/**
 * Measures the screen as it is now. `scope` limits the controls to those inside it (a modal dialog). `least` is how large a control has to be, in CSS
 * pixels: 44 for a finger.
 */
export function audit(ed: Ed, scope: string | undefined, least = 44): Promise<Audit> {
  return ed.page.evaluate(
    (scopeSelector, smallest) => {
      const width = document.documentElement.clientWidth;
      const height = innerHeight;
      const root: ParentNode = scopeSelector ? (document.querySelector(scopeSelector) ?? document) : document;
      const selector =
        'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=switch], [role=checkbox], [role=slider], [contenteditable=true], [tabindex]:not([tabindex="-1"])';
      const label = (e: Element): string => {
        const text = (e.getAttribute('aria-label') ?? e.textContent ?? (e as HTMLInputElement).placeholder ?? '').trim().replace(/\s+/g, ' ').slice(0, 28);
        return `${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? `.${e.className.split(' ')[0]}` : ''} "${text}"`;
      };
      const named = (e: Element): boolean => {
        if (e.getAttribute('aria-label')?.trim() || e.getAttribute('aria-labelledby') || e.getAttribute('title')?.trim()) return true;
        if ((e.textContent ?? '').trim() !== '') return true;
        const field = e as HTMLInputElement;
        if (field.labels && field.labels.length > 0) return true;
        return false;
      };
      const result: Audit = {
        controls: 0,
        small: [],
        outside: [],
        covered: [],
        unnamed: [],
        pageSideways: false,
        scrollers: [],
        lowText: [],
        texts: 0,
        textsUnknown: 0,
        noBoundary: [],
        bounded: 0,
        bare: 0,
      };
      const seen = new Set<Element>();
      const list = [...root.querySelectorAll(selector)];
      if (root instanceof Element && root.matches(selector)) list.unshift(root);
      for (const e of list) {
        if (seen.has(e)) continue;
        seen.add(e);
        // The code editor's own text is a field the size of the screen and not a control; its extra keys are controls.
        if (e.closest('.cm-editor')) continue;
        // The viewport's drawing surface can be focused for the keyboard; it is a screen-sized area that a sheet or menu covers in part on purpose.
        if (e.matches('.vp-area, .sheet-area')) continue;
        if (e.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
        const style = getComputedStyle(e);
        // What a closed fold holds has a size, but it is not on the screen (the walk opens the folds that hold controls).
        if (style.visibility === 'hidden' || style.display === 'none' || !e.checkVisibility()) continue;
        const first = e.getBoundingClientRect();
        if (first.width === 0 || first.height === 0) continue;
        // A file input that is hidden is not a control.
        if (e instanceof HTMLInputElement && e.type === 'file') continue;
        result.controls++;
        const name = label(e);
        if (first.width < smallest - 0.5 || first.height < smallest - 0.5) result.small.push(`${name} ${first.width.toFixed(0)}x${first.height.toFixed(0)}`);
        if (!named(e)) result.unnamed.push(name);
        // A control in a strip that scrolls sideways (the code editor's extra keys) is reached by scrolling the strip: look where it is afterwards.
        (e as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
        // That also moves boxes that a person cannot scroll, because what sticks out of them is cut off: whatever is only seen then is not on the screen.
        let cut = false;
        for (let p = e.parentElement; p; p = p.parentElement) {
          const moved = getComputedStyle(p);
          if ((p.scrollLeft !== 0 && !/auto|scroll/.test(moved.overflowX)) || (p.scrollTop !== 0 && !/auto|scroll/.test(moved.overflowY))) {
            p.scrollLeft = 0;
            p.scrollTop = 0;
            result.outside.push(`${name} is cut off by ${label(p).slice(0, 40)}`);
            cut = true;
          }
        }
        if (cut) continue;
        const r = e.getBoundingClientRect();
        if (r.left < -0.5 || r.right > width + 0.5) result.outside.push(`${name} at ${r.left.toFixed(0)}..${r.right.toFixed(0)}`);
        const x = Math.min(Math.max(r.left + r.width / 2, 0), width - 1);
        const y = Math.min(Math.max(r.top + r.height / 2, 0), height - 1);
        const hit = document.elementFromPoint(x, y);
        // An open list and an open panel lie over the work on purpose: a tap beside them, or their button, puts them away.
        const over = hit?.closest('.menu.pop, .panel.sheet');
        if (over && !over.contains(e) && (over.matches('.menu') || e.closest('.stage-col'))) continue;
        if (!hit || !(hit === e || e.contains(hit) || hit.contains(e))) {
          result.covered.push(`${name} under ${hit ? label(hit) : 'nothing'}`);
        }
      }

      // -- colour -----------------------------------------------------------------------------------------------------------------------------
      type Rgb = [number, number, number];
      const parse = (css: string): [number, number, number, number] | undefined => {
        const m = /^rgba?\(([^)]*)\)$/.exec(css.trim());
        if (!m) return undefined;
        const n = (m[1] ?? '')
          .split(/[\s,/]+/)
          .filter(Boolean)
          .map(Number);
        if (n.length < 3 || n.some((x) => Number.isNaN(x))) return undefined;
        return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n[3] ?? 1];
      };
      const mix = (top: [number, number, number, number], under: Rgb): Rgb =>
        [0, 1, 2].map((i) => (top[i] ?? 0) * top[3] + (under[i] ?? 0) * (1 - top[3])) as Rgb;
      const relative = (c: Rgb): number => {
        const [r = 0, g = 0, b = 0] = c.map((v) => {
          const x = v / 255;
          return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a: Rgb, b: Rgb): number => {
        const [hi, lo] = [relative(a), relative(b)].sort((x, y) => y - x);
        return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
      };
      /** What is behind an element's own box (layers of background-color up to the first opaque one); `known` is false when a picture or gradient is in the way. */
      const behind = (start: Element | null, includeSelf: boolean): { rgb: Rgb; known: boolean } => {
        const layers: [number, number, number, number][] = [];
        let known = true;
        for (let n = includeSelf ? start : (start?.parentElement ?? null); n; n = n.parentElement) {
          const st = getComputedStyle(n);
          if (st.backgroundImage !== 'none') known = false;
          const c = parse(st.backgroundColor);
          if (!c) {
            known = false;
            continue;
          }
          if (c[3] > 0) layers.push(c);
          if (c[3] >= 1) break;
        }
        let rgb: Rgb = [255, 255, 255];
        for (const layer of layers.reverse()) rgb = mix(layer, rgb);
        return { rgb, known };
      };
      const opacityOf = (e: Element): number => {
        let o = 1;
        for (let n: Element | null = e; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity);
        return o;
      };
      const visible = (e: Element): boolean => {
        if (e.closest('[hidden], [aria-hidden="true"], .cm-editor')) return false;
        const st = getComputedStyle(e);
        if (st.visibility === 'hidden' || st.display === 'none') return false;
        const box = e.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };
      const off = (e: Element): boolean =>
        e.closest('button:disabled, input:disabled, select:disabled, textarea:disabled, fieldset:disabled, [aria-disabled="true"]') !== null;

      // Text: every element that holds text of its own, and every field that shows a value or a hint.
      const texty = [...root.querySelectorAll('*')];
      if (root instanceof Element) texty.unshift(root);
      for (const e of texty) {
        if (['SCRIPT', 'STYLE', 'OPTION', 'OPTGROUP', 'SVG', 'CANVAS'].includes(e.tagName.toUpperCase()) || e instanceof SVGElement) continue;
        const field = e as HTMLInputElement;
        const isField = e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement;
        const hasText = [...e.childNodes].some((c) => c.nodeType === 3 && (c.textContent ?? '').trim() !== '');
        const shownValue =
          isField &&
          (e instanceof HTMLSelectElement ||
            (field.type !== 'color' && field.type !== 'range' && field.type !== 'checkbox' && field.type !== 'radio' && field.value !== ''));
        const hint = isField && !(e instanceof HTMLSelectElement) && field.value === '' && (field.placeholder ?? '') !== '';
        if (!hasText && !shownValue && !hint) continue;
        if (!visible(e) || off(e)) continue;
        const st = getComputedStyle(e, hint ? '::placeholder' : null);
        const fg = parse(st.color);
        const bg = behind(e, true);
        if (!fg || !bg.known) {
          result.textsUnknown++;
          continue;
        }
        const alpha = fg[3] * opacityOf(e);
        const text = mix([fg[0], fg[1], fg[2], alpha], bg.rgb);
        const size = Number.parseFloat(getComputedStyle(e).fontSize);
        const bold = Number.parseInt(getComputedStyle(e).fontWeight, 10) >= 700;
        const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
        const got = ratio(text, bg.rgb);
        result.texts++;
        if (got < need) result.lowText.push(`${label(e)} ${got.toFixed(2)}:1 (needs ${need}:1)`);
      }

      // Boundaries: a field or a button is found by its edge or its fill. A control with neither is found by its text or glyph, and is counted.
      for (const e of list) {
        if (!seen.has(e) || e.closest('.cm-editor, [hidden], [inert], [aria-hidden="true"]') || !visible(e) || off(e)) continue;
        if (
          !(
            e instanceof HTMLButtonElement ||
            e instanceof HTMLSelectElement ||
            e instanceof HTMLTextAreaElement ||
            (e instanceof HTMLInputElement && e.type !== 'file' && e.type !== 'checkbox' && e.type !== 'radio' && e.type !== 'range')
          )
        )
          continue;
        if (e.matches('.vp-area, .sheet-area')) continue;
        // A button is found by its words or its sign, which have to be readable (above); a field has nothing but its edge or its fill while it is empty.
        if (e instanceof HTMLButtonElement && (e.textContent?.trim() || e.querySelector('svg, img, canvas'))) {
          result.bare++;
          continue;
        }
        const st = getComputedStyle(e);
        const outside = behind(e, false);
        const fill = parse(st.backgroundColor);
        const edge = parse(st.borderTopColor);
        const hasEdge = Number.parseFloat(st.borderTopWidth) > 0 && st.borderTopStyle !== 'none' && edge !== undefined && edge[3] > 0;
        const hasFill = fill !== undefined && fill[3] > 0;
        if (!hasEdge && !hasFill) {
          result.bare++;
          continue;
        }
        result.bounded++;
        if (!outside.known) continue;
        const fillRatio = hasFill ? ratio(mix(fill as [number, number, number, number], outside.rgb), outside.rgb) : 0;
        const edgeRatio = hasEdge ? ratio(mix(edge as [number, number, number, number], outside.rgb), outside.rgb) : 0;
        if (Math.max(fillRatio, edgeRatio) < 3) result.noBoundary.push(`${label(e)} edge ${edgeRatio.toFixed(2)}:1, fill ${fillRatio.toFixed(2)}:1`);
      }
      result.pageSideways = document.documentElement.scrollWidth > width;
      // Boxes that scroll sideways by themselves, listed for the reader (the code's lines do on purpose).
      for (const e of document.querySelectorAll('*')) {
        if (e.closest('.cm-editor')) continue;
        const s = getComputedStyle(e);
        if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) result.scrollers.push(label(e));
      }
      return result;
    },
    scope,
    least,
  );
}

interface Screen {
  name: string;
  audit: Audit;
}

const closeSheet = async (ed: Ed): Promise<void> => {
  const close = await ed.page.$('.sheet .panel-head button[aria-label^="Close"]');
  if (close) {
    await close.click();
    await ed.until(() => document.querySelector('.sheet') === null, 5000, 'the sheet to close');
  }
};

/** Taps (a real touch) the first visible element with this text. */
async function tap(ed: Ed, selector: string, text: string): Promise<void> {
  const end = Date.now() + 8000;
  for (;;) {
    const h = await ed.find(selector, text);
    if (h) {
      await h.tap();
      return;
    }
    if (Date.now() > end) throw new Error(`nothing to tap: ${selector} "${text}"`);
    await sleep(50);
  }
}

/** Taps a pixel of the picture in the sprite editor. */
async function tapSheet(ed: Ed, x: number, y: number): Promise<void> {
  await ed.frames(3);
  const [px, py] = await ed.page.$eval(
    '.sheet-area canvas',
    (c, at) => (c as HTMLCanvasElement & { sheetPoint(x: number, y: number): [number, number] }).sheetPoint(...at),
    [x, y] as [number, number],
  );
  await ed.page.touchscreen.tap(px, py);
  await ed.frames(2);
}

/** A sheet of 600 colours on white paper: the window shows every choice it has. */
function paperSheet(): ImageData8 {
  const data = new Uint8Array(512 * 128 * 4).fill(255);
  for (let f = 0; f < 4; f++) for (let y = 20; y < 110; y++) for (let x = 30; x < 100; x++) data.set([x * 2, y * 2, f * 40, 255], (y * 512 + f * 128 + x) * 4);
  return { width: 512, height: 128, data };
}

async function walk(browser: Browser, base: string, viewport: typeof PHONE, label: string, report: Report, clean: (ed: Ed) => string): Promise<Screen[]> {
  const screens: Screen[] = [];
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { viewport });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  let n = 0;
  const look = async (name: string, scope?: string): Promise<void> => {
    await ed.frames(2);
    n++;
    // The picture is taken first: the audit scrolls each control into view, which moves lists that the person would have found where they were.
    await ed.page.screenshot({ path: shotPath(`sweep-${label}-${String(n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`) });
    screens.push({ name, audit: await audit(ed, scope) });
  };

  // -- the library -------------------------------------------------------------------------------------------------
  await ed.wait('.library');
  await look('library, no projects');
  await tap(ed, 'button', 'New project');
  await ed.wait('.dialog');
  await look('New project dialog', '.dialog');
  await tap(ed, '.dialog button.choice', 'Coin Run');
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await ed.frames(3);

  // -- the 2D editor ------------------------------------------------------------------------------------------------------
  await look('2D editor, viewport and bottom bar');
  await ed.page.click('.vp-zoom');
  await look('2D viewport, View menu');
  await ed.page.click('.vp-zoom');
  await ed.page.click('.vp-bar button[aria-label^="Paint tiles"]');
  await ed.page.waitForSelector('.tiles-canvas[data-drawn]', { timeout: 10_000 });
  await ed.frames(3);
  await look('painting tiles, the tools and the tiles');
  await ed.page.click('.tiles button[aria-label="Layers"]');
  await look('painting tiles, Layers menu');
  await ed.page.click('.tiles button[aria-label="Layers"]');
  await tap(ed, '.vp-bar button', 'Done');
  await ed.until(() => document.querySelector('.tiles') === null, 5000, 'the tiles to close');
  // The new, empty level goes again: the rest of the walk is about the game as it was.
  await ed.page.click('button[aria-label^="Undo"]');
  await ed.list();
  await ed.wait('.sheet');
  await look('Scene sheet, tree');
  await tap(ed, 'button[aria-label="Add a thing"]', '');
  await ed.wait('.palette');
  await look('Add a thing', '.palette');
  await tap(ed, '.palette .key', '');
  await ed.page.click('button[aria-label="Scene options"]');
  await look('Scene sheet, Scene options menu');
  await ed.page.click('button[aria-label="Scene options"]');
  await ed.assets();
  await ed.wait('.asset-list');
  await look('Assets tab, list');
  await tap(ed, '.asset-open', 'coin');
  await ed.wait('.asset-detail');
  await sleep(300);
  await look('Assets tab, an asset opened');
  await tap(ed, '.asset-detail button', 'Edit frames and clips');
  await ed.page.waitForSelector('.sheet-area canvas[data-drawn="yes"]', { timeout: 10_000 });
  await look('sprite editor, frames');
  await tapSheet(ed, 24, 8);
  await ed.wait('#frame-x');
  await look('sprite editor, a picked frame');
  await tap(ed, '.letters summary', 'Write texts with this sheet');
  await ed.until(() => document.querySelector<HTMLDetailsElement>('.letters')?.open === true, 5000, 'the letters to unfold');
  await look('sprite editor, the letters');
  await tap(ed, '.code-head .seg button', 'Clips');
  await ed.wait('.clip-list');
  await tap(ed, '.clip-list button', 'New clip');
  await ed.wait('.dialog input');
  await look('sprite editor, New clip dialog', '.dialog');
  await ed.page.keyboard.press('Enter');
  await ed.wait('.clip-strip li button');
  await (await ed.wait('.clip-strip li button')).tap();
  await look('sprite editor, a clip with a picked frame');
  await ed.place('scene');
  await ed.until(() => !document.querySelector<HTMLElement>('.sheet-editor')?.offsetParent, 5000, 'the sprite editor to close');
  await ed.assets();
  await ed.wait('.asset-list');
  await tap(ed, '.toolbar button', 'Add asset');
  await ed.wait('.dialog li.builtin');
  await sleep(300);
  await look('Add asset dialog', '.dialog');
  const dir = mkdtempSync(join(tmpdir(), 'r32-sweep-'));
  const photo = join(dir, 'sheet.png');
  writeFileSync(photo, encodePng(paperSheet()));
  await chooseFile(ed, () => tap(ed, '.dialog button', 'Choose a picture'), photo);
  await ed.wait('.picture-form');
  await ed.frames(4);
  await look('Bring in a picture window', '.dialog');
  await tap(ed, '.picture-form button', 'Cancel');
  await ed.until(() => document.querySelector('.dialog') === null, 5000, 'the dialog to close');
  await ed.place('code');
  await ed.list();
  await ed.wait('.script-list');
  await look('Scripts tab, list');
  await tap(ed, '.script-open', 'player');
  await ed.wait('.code .cm-content', 30_000);
  await sleep(500);
  await look('code editor, with its extra keys');
  await ed.place('scene');
  await ed.until(() => !document.querySelector<HTMLElement>('.code')?.offsetParent, 8000, 'the code editor to close');
  await closeSheet(ed);

  // -- the inspector ------------------------------------------------------------------------------------------------------
  await ed.side();
  await ed.wait('.comp');
  await look('Inspector, nothing selected');
  await tap(ed, '.controls summary', 'All controls as JSON');
  await ed.until(() => document.querySelector<HTMLDetailsElement>('.controls details')?.open === true, 5000, 'the controls to unfold');
  await look('Inspector, the controls as JSON');
  await closeSheet(ed);
  await ed.place('scene');
  await ed.list();
  await ed.seekThing('Player');
  await tap(ed, '.tree .row-name', 'Player');
  await closeSheet(ed);
  await ed.side();
  await ed.wait('#entity-name');
  await look('Inspector, the player');
  await ed.page.click('.add-component > button');
  await look('Inspector, Add component menu');
  await ed.page.click('.add-component > button');
  await closeSheet(ed);

  // -- play and the console -----------------------------------------------------------------------------------------
  await tap(ed, '.tabs button', 'Play');
  await ed.page.waitForFunction(() => document.querySelector('.play-stage')?.getAttribute('data-phase') === 'running', { timeout: 30_000 });
  await sleep(500);
  await look('Play, the game running');
  await tap(ed, '.strip button', 'Console');
  await ed.wait('.sheet .console .line');
  await look('Play, the console sheet');
  await ed.page.click('.sheet button[aria-label="Close the console"]');
  await tap(ed, '.tabs button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');

  // -- a message with a button, and the question about a save over what another tab stored -----------------------------------
  const deleteCoin = async (n: number): Promise<void> => {
    await ed.list();
    await ed.wait('.sheet');
    await ed.seekThing(`Coin ${n}`);
    await tap(ed, '.tree .row-name', `Coin ${n}`);
    await closeSheet(ed);
    await ed.side();
    await ed.thingMenu('Delete');
    await closeSheet(ed);
  };
  await deleteCoin(1);
  await ed.waitText('.toast', 'Deleted');
  await look('a message with Undo');
  await ed.until(() => document.querySelector('.save-status')?.textContent?.startsWith('Saved') === true, 15_000, 'the save');
  // Another tab stores the project under another name; the next change here would write over that, so the command layer asks.
  await ed.writeFile('project.json', (await ed.readFile('project.json')).replace(/"name": *"[^"]*"/, '"name": "From another tab"'));
  await deleteCoin(2);
  const end = Date.now() + 25_000;
  let asked = await ed.find('.bar button', 'Save anyway');
  while (!asked && Date.now() < end) {
    await sleep(200);
    asked = await ed.find('.bar button', 'Save anyway');
  }
  await sleep(4000); // the messages of the deletions go
  if (asked) {
    await look('the question before a save that writes over what another tab stored');
    const answer = await ed.find('.bar button', 'Save anyway');
    if (answer) await answer.tap();
    await ed.until(() => document.querySelector('.save-status')?.textContent?.startsWith('Saved') === true, 15_000, 'the save');
  }
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library');

  // -- a 3D project and the library with projects ----------------------------------------------------------------------
  await tap(ed, 'button', 'New project');
  await ed.wait('.dialog');
  await tap(ed, '.dialog button.choice', 'Gem Garden');
  try {
    await ed.wait('.editor .workspace', 30_000);
  } catch (e) {
    const seen = await ed.page.evaluate(() => ({
      hash: location.hash,
      dialog: (document.querySelector('.dialog') as HTMLElement | null)?.innerText.slice(-400),
      disabled: [...document.querySelectorAll('.dialog button')].filter((b) => (b as HTMLButtonElement).disabled).length,
      busy: document.querySelector('.bar.info')?.textContent,
    }));
    throw new Error(`the 3D project did not open: ${JSON.stringify(seen)} (${e instanceof Error ? e.message.slice(0, 40) : e})`);
  }
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
  await ed.frames(3);
  await look('3D editor, viewport and bottom bar');
  await ed.page.click('.vp-zoom').catch(() => undefined);
  await look('3D viewport, View menu');
  await ed.page.click('.vp-zoom').catch(() => undefined);

  // -- a character, and animating it ----------------------------------------------------------------------------------------
  await ed.list();
  await ed.wait('.sheet');
  await ed.addThing('Person');
  await ed.savedUntil((p) => entityNamed(p, 'Person') !== undefined);
  await closeSheet(ed);
  await ed.side();
  await ed.waitText('.sheet button', 'Pose and animate');
  await look('Inspector, a character');
  await tap(ed, '.sheet button', 'Pose and animate');
  await ed.wait('.timeline');
  await ed.frames(6);
  await look('character editor, the figure and its timeline');
  await tap(ed, '.timeline button[aria-label="More about this movement"]', '');
  await ed.wait('.tl-menu');
  await look('character editor, more about a movement', '.tl-menu');
  await tap(ed, '.timeline button[aria-label="More about this movement"]', '');
  await ed.side();
  await ed.wait('.sheet');
  await look('Inspector, a character that is animated', '.sheet');
  await closeSheet(ed);
  await tap(ed, '.vp-bar button', 'Done');

  // -- a story -----------------------------------------------------------------------------------------------------------
  await ed.place('story');
  await ed.list();
  await tap(ed, '.toolbar button', 'New character');
  await ed.wait('.dialog input');
  await tap(ed, '.dialog button', 'Create');
  await ed.waitText('.characters', 'Mia');
  await look('Story tab, a character');
  await tap(ed, '.toolbar button', 'New dialogue');
  await ed.wait('.dialog input');
  await tap(ed, '.dialog button', 'Create');
  await ed.wait('.story .cm-content');
  await ed.savedUntil((p) => ((p as { story?: { dialogues?: unknown[] } }).story?.dialogues?.length ?? 0) > 0);
  await look('dialogue editor, a new dialogue');
  await tap(ed, '.story button[aria-label="How to write a dialogue"]', '');
  await look('dialogue editor, how to write');
  await ed.place('scene');
  await ed.place('story');
  await ed.list();
  await tap(ed, '.script-list button', '');
  await ed.wait('.story .cm-content');
  await ed.place('scene');
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library');
  await ed.wait('.card');
  const cards = await ed.page.$$eval('.card', (c) => c.map((x) => (x as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
  const staleUndo = await ed.page.$$eval('.toast', (t) => t.filter((x) => /Undo/.test(x.textContent ?? '')).length);
  report.check(
    A,
    `${label}: leaving a project takes its messages with an Undo button away, and a sample copied a moment ago is listed with its size, not as "not saved yet"`,
    staleUndo === 0 && cards.length === 2 && cards.every((c) => !/not saved yet/.test(c)),
    `messages with Undo left: ${staleUndo}; cards: ${cards.join(' | ')}`,
  );
  await look('library, with projects');
  await ed.click('.card button[aria-label^="More for"]');
  await look('library, what can be done with a project', '.menu');
  await tap(ed, '.menu button', 'Delete');
  await ed.wait('.dialog');
  await look('Delete dialog', '.dialog');
  report.check(A, `${label}: the walk reached every screen without a script error or a stuck step`, true, `${screens.length} screens audited`);
  report.check(
    A,
    `${label}: the walk was clean: no console errors or warnings, no failed requests, no policy violations`,
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
  return screens;
}

/** The audit must be able to fail: plant what it looks for on a page, and see that it finds each of them (and nothing else). */
async function selfTest(browser: Browser, base: string, report: Report): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { viewport: PHONE });
  await ed.wait('.library');
  await ed.page.evaluate(() => {
    const box = document.createElement('div');
    box.id = 'audit-probe';
    box.innerHTML = `
      <button type="button" style="position:fixed;left:10px;top:200px;width:20px;height:20px;min-width:0;min-height:0">tiny</button>
      <button type="button" style="position:fixed;left:360px;top:300px;width:60px;height:60px">aside</button>
      <button type="button" style="position:fixed;left:10px;top:400px;width:60px;height:60px">hidden</button>
      <div style="position:fixed;left:0;top:390px;width:100px;height:80px;z-index:9999"></div>
      <input style="position:fixed;left:10px;top:500px;width:120px;height:50px">
      <button type="button" style="position:fixed;left:200px;top:600px;width:60px;height:60px">fine</button>
      <div style="position:fixed;left:200px;top:200px;width:100px;height:60px;overflow:hidden"><button type="button" style="margin-left:80px;width:60px;height:60px">cut off</button></div>
      <p style="position:fixed;left:10px;top:70px;margin:0;color:#4a4a6a;background:#1b1b2b">faint words</p>
      <p style="position:fixed;left:10px;top:100px;margin:0;color:#e8e8f4;background:#1b1b2b">clear words</p>
      <input type="text" aria-label="faint field" style="position:fixed;left:200px;top:700px;width:120px;height:50px;background:#14141f;border:1px solid #1b1b2b">`;
    document.body.append(box);
  });
  const found = await audit(ed, '#audit-probe');
  await context.close();
  report.check(
    A,
    'the audit finds what it looks for: on a page with a 20 px button, a button half off the screen, a button that a box cuts off, a button under another box, a field without a name, grey words on a dark panel and a field whose edge fades into its surroundings, it reports each of them and nothing more',
    found.controls === 7 &&
      found.small.length === 1 &&
      /tiny/.test(found.small[0] ?? '') &&
      found.outside.length === 2 &&
      /aside/.test(found.outside[0] ?? '') &&
      /cut off/.test(found.outside[1] ?? '') &&
      found.covered.length === 1 &&
      /hidden/.test(found.covered[0] ?? '') &&
      found.unnamed.length === 1 &&
      /input/.test(found.unnamed[0] ?? '') &&
      found.lowText.length === 1 &&
      /faint words/.test(found.lowText[0] ?? '') &&
      found.noBoundary.length === 1 &&
      /faint field/.test(found.noBoundary[0] ?? ''),
    `controls ${found.controls}; small: ${found.small.join('; ')}; outside: ${found.outside.join('; ')}; covered: ${found.covered.join('; ')}; unnamed: ${found.unnamed.join('; ')}; low text: ${found.lowText.join('; ')}; no boundary: ${found.noBoundary.join('; ')}`,
  );
}

export async function sweep(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  await selfTest(browser, base, report);
  for (const [label, viewport] of [
    ['390x844', PHONE],
    ['360x640', SMALL_PHONE],
  ] as const) {
    const screens = await walk(browser, base, viewport, label, report, clean);
    const sum = (pick: (a: Audit) => unknown[]): number => screens.reduce((t, s) => t + pick(s.audit).length, 0);
    const listing = (pick: (a: Audit) => string[]): string =>
      screens
        .filter((s) => pick(s.audit).length > 0)
        .map((s) => `[${s.name}] ${pick(s.audit).slice(0, 12).join('; ')}`)
        .join(' / ') || 'none';
    const total = screens.reduce((t, s) => t + s.audit.controls, 0);
    const where = `${screens.length} screens, ${total} controls measured`;
    report.check(
      A,
      `${label}: every control on every screen is at least 44 x 44 CSS pixels (${where})`,
      sum((a) => a.small) === 0,
      `smaller: ${listing((a) => a.small)}`,
    );
    report.check(
      A,
      `${label}: every control lies inside the screen sideways, and no screen makes the page scroll sideways`,
      sum((a) => a.outside) === 0 && !screens.some((s) => s.audit.pageSideways),
      `outside: ${listing((a) => a.outside)}; sideways scroll on: ${
        screens
          .filter((s) => s.audit.pageSideways)
          .map((s) => s.name)
          .join(', ') || 'none'
      }`,
    );
    report.check(
      A,
      `${label}: every control can be reached: scrolled into view, nothing is laid over the point at its middle`,
      sum((a) => a.covered) === 0,
      `covered: ${listing((a) => a.covered)}`,
    );
    report.check(A, `${label}: every control has a name a screen reader can say`, sum((a) => a.unnamed) === 0, `unnamed: ${listing((a) => a.unnamed)}`);
    const texts = screens.reduce((t, s) => t + s.audit.texts, 0);
    const unknown = screens.reduce((t, s) => t + s.audit.textsUnknown, 0);
    const bare = screens.reduce((t, s) => t + s.audit.bare, 0);
    const bounded = screens.reduce((t, s) => t + s.audit.bounded, 0);
    report.check(
      A,
      `${label}: the text on every screen has the contrast WCAG 2.2 asks for, 4.5:1 (3:1 for large text), computed from the colours in the CSS (${texts} pieces of text; ${unknown} over a picture or a gradient not computed)`,
      sum((a) => a.lowText) === 0 && texts > 100,
      `below: ${listing((a) => a.lowText)}`,
    );
    report.check(
      A,
      `${label}: every field, and every button without words or a sign, shows its edge or its fill at 3:1 or more against what is behind it (${bounded} measured; ${bare} have neither and are found by their text or glyph)`,
      sum((a) => a.noBoundary) === 0,
      `weak: ${listing((a) => a.noBoundary)}`,
    );
    const scrollers = [...new Set(screens.flatMap((s) => s.audit.scrollers))];
    report.check(A, `${label}: boxes that scroll sideways by themselves are listed (information, not a failure)`, true, scrollers.join('; ') || 'none');
  }
  report.notVerified(
    A,
    'text that is cut off or too small to read, the colour contrast of text over a picture or a gradient and of the code editor\u2019s own text, how the colours look on a real screen, the soft keyboard covering a field, landscape orientation, the notch and home-bar areas of real phones, pinch-zoom of the page, a person\u2019s thumb reaching the controls',
    'the sweep measures boxes and hit points in emulated phone sizes; it cannot see how a screen looks to a person (screenshots were taken and are in the report folder, but looking at them was a person\u2019s job)',
  );
}
