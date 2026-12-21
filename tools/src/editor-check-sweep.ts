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
 *   - the control has a name that a screen reader would say.
 * A dialog that holds the focus (a modal) is audited alone, because what lies under its backdrop is out of reach on purpose.
 */
import type { Browser } from 'puppeteer-core';
import { type Ed, openEditor, PHONE, type Report, SMALL_PHONE, shotPath, sleep } from './editor-kit.ts';

const A = 'phone sweep';

interface Audit {
  controls: number;
  small: string[];
  outside: string[];
  covered: string[];
  unnamed: string[];
  pageSideways: boolean;
  scrollers: string[];
}

/** Measures the screen as it is now. `scope` limits the controls to those inside it (a modal dialog). */
function audit(ed: Ed, scope: string | undefined): Promise<Audit> {
  return ed.page.evaluate((scopeSelector) => {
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
    const result: Audit = { controls: 0, small: [], outside: [], covered: [], unnamed: [], pageSideways: false, scrollers: [] };
    const seen = new Set<Element>();
    const list = [...root.querySelectorAll(selector)];
    if (root instanceof Element && root.matches(selector)) list.unshift(root);
    for (const e of list) {
      if (seen.has(e)) continue;
      seen.add(e);
      // The code editor's own text is a field the size of the screen and not a control; its extra keys are controls.
      if (e.closest('.cm-editor')) continue;
      // The viewport's drawing surface can be focused for the keyboard; it is a screen-sized area that a sheet or menu covers in part on purpose.
      if (e.classList.contains('vp-area')) continue;
      if (e.closest('[hidden], [inert], [aria-hidden="true"]')) continue;
      const style = getComputedStyle(e);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const first = e.getBoundingClientRect();
      if (first.width === 0 || first.height === 0) continue;
      // A file input that is hidden is not a control.
      if (e instanceof HTMLInputElement && e.type === 'file') continue;
      result.controls++;
      const name = label(e);
      if (first.width < 43.5 || first.height < 43.5) result.small.push(`${name} ${first.width.toFixed(0)}x${first.height.toFixed(0)}`);
      if (!named(e)) result.unnamed.push(name);
      // A control in a strip that scrolls sideways (the code editor's extra keys) is reached by scrolling the strip: look where it is afterwards.
      (e as HTMLElement).scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = e.getBoundingClientRect();
      if (r.left < -0.5 || r.right > width + 0.5) result.outside.push(`${name} at ${r.left.toFixed(0)}..${r.right.toFixed(0)}`);
      const x = Math.min(Math.max(r.left + r.width / 2, 0), width - 1);
      const y = Math.min(Math.max(r.top + r.height / 2, 0), height - 1);
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(hit === e || e.contains(hit) || hit.contains(e))) {
        result.covered.push(`${name} under ${hit ? label(hit) : 'nothing'}`);
      }
    }
    result.pageSideways = document.documentElement.scrollWidth > width;
    // Boxes that scroll sideways by themselves, listed for the reader (the code's lines do on purpose).
    for (const e of document.querySelectorAll('*')) {
      if (e.closest('.cm-editor')) continue;
      const s = getComputedStyle(e);
      if ((s.overflowX === 'auto' || s.overflowX === 'scroll') && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) result.scrollers.push(label(e));
    }
    return result;
  }, scope);
}

interface Screen {
  name: string;
  audit: Audit;
}

const closeSheet = async (ed: Ed): Promise<void> => {
  const close = await ed.page.$('.sheet .panel-head button');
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
  await tap(ed, '.tabs button', 'Scene');
  await ed.wait('.sheet');
  await look('Scene sheet, tree');
  await tap(ed, '.toolbar button.primary', 'Add');
  await look('Scene sheet, Add menu');
  await tap(ed, '.toolbar button.primary', 'Add');
  await ed.page.click('button[aria-label="Scene options"]');
  await look('Scene sheet, Scene options menu');
  await ed.page.click('button[aria-label="Scene options"]');
  await tap(ed, '.seg button', 'Assets');
  await ed.wait('.asset-list');
  await look('Assets tab, list');
  await tap(ed, '.asset-open', 'coin');
  await ed.wait('.asset-detail');
  await sleep(300);
  await look('Assets tab, an asset opened');
  await tap(ed, '.toolbar button.primary', 'Add asset');
  await ed.wait('.dialog li.builtin');
  await sleep(300);
  await look('Add asset dialog', '.dialog');
  await tap(ed, '.dialog button.primary', 'Done');
  await ed.until(() => document.querySelector('.dialog') === null, 5000, 'the dialog to close');
  await tap(ed, '.seg button', 'Scripts');
  await ed.wait('.script-list');
  await look('Scripts tab, list');
  await tap(ed, '.script-open', 'player');
  await ed.wait('.code .cm-content', 30_000);
  await sleep(500);
  await look('code editor, with its extra keys');
  await ed.page.click('.code button[aria-label="Close the script"]').catch(async () => {
    await tap(ed, '.code button', 'Close');
  });
  await ed.until(() => document.querySelector('.code') === null, 8000, 'the code editor to close');
  await closeSheet(ed);

  // -- the inspector ------------------------------------------------------------------------------------------------------
  await tap(ed, '.tabs button', 'Inspector');
  await ed.wait('.comp');
  await look('Inspector, nothing selected');
  await closeSheet(ed);
  await tap(ed, '.tabs button', 'Scene');
  await tap(ed, '.seg button', 'Scene');
  await tap(ed, '.tree .row-name', 'Player');
  await closeSheet(ed);
  await tap(ed, '.tabs button', 'Inspector');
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
  await tap(ed, '.tabs button', 'Console');
  await ed.wait('.sheet .console .line');
  await look('Play, the console sheet');
  await ed.page.click('.sheet button[aria-label="Close the console"]');
  await tap(ed, '.tabs button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');

  // -- a message with a button, and the question about a save that loses content -------------------------------------------
  const deleteCoin = async (n: number): Promise<void> => {
    await tap(ed, '.tabs button', 'Scene');
    await ed.wait('.sheet');
    await tap(ed, '.tree .row-name', `Coin ${n}`);
    await ed.page.click('button[aria-label="Delete the selected entity"]');
    await closeSheet(ed);
  };
  await deleteCoin(1);
  await ed.waitText('.toast', 'Deleted');
  await look('a message with Undo');
  for (let i = 2; i <= 8; i++) {
    await deleteCoin(i);
    await sleep(120);
  }
  // The save that follows loses the eight coins' content, so the command layer asks before it saves.
  const end = Date.now() + 25_000;
  let asked = await ed.find('.bar button', 'Save anyway');
  while (!asked && Date.now() < end) {
    await sleep(200);
    asked = await ed.find('.bar button', 'Save anyway');
  }
  await sleep(4000); // the messages of the deletions go
  if (asked) {
    await look('the question before a save that loses content');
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
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library');
  await ed.wait('.cards .card');
  const cards = await ed.page.$$eval('.cards .card', (c) => c.map((x) => (x as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
  const staleUndo = await ed.page.$$eval('.toast', (t) => t.filter((x) => /Undo/.test(x.textContent ?? '')).length);
  report.check(
    A,
    `${label}: leaving a project takes its messages with an Undo button away, and a sample copied a moment ago is listed with its size, not as "not saved yet"`,
    staleUndo === 0 && cards.length === 2 && cards.every((c) => !/not saved yet/.test(c)),
    `messages with Undo left: ${staleUndo}; cards: ${cards.join(' | ')}`,
  );
  await look('library, with projects');
  await ed.page.click('.card button[aria-label^="Delete"]');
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
      <button type="button" style="position:fixed;left:200px;top:600px;width:60px;height:60px">fine</button>`;
    document.body.append(box);
  });
  const found = await audit(ed, '#audit-probe');
  await context.close();
  report.check(
    A,
    'the audit finds what it looks for: on a page with a 20 px button, a button half off the screen, a button under another box and a field without a name, it reports each of them and nothing more',
    found.controls === 5 &&
      found.small.length === 1 &&
      /tiny/.test(found.small[0] ?? '') &&
      found.outside.length === 1 &&
      /aside/.test(found.outside[0] ?? '') &&
      found.covered.length === 1 &&
      /hidden/.test(found.covered[0] ?? '') &&
      found.unnamed.length === 1 &&
      /input/.test(found.unnamed[0] ?? ''),
    `controls ${found.controls}; small: ${found.small.join('; ')}; outside: ${found.outside.join('; ')}; covered: ${found.covered.join('; ')}; unnamed: ${found.unnamed.join('; ')}`,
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
        .map((s) => `[${s.name}] ${pick(s.audit).slice(0, 6).join('; ')}`)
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
    const scrollers = [...new Set(screens.flatMap((s) => s.audit.scrollers))];
    report.check(A, `${label}: boxes that scroll sideways by themselves are listed (information, not a failure)`, true, scrollers.join('; ') || 'none');
  }
  report.notVerified(
    A,
    'text that is cut off or too small to read, colour contrast, the soft keyboard covering a field, landscape orientation, the notch and home-bar areas of real phones, pinch-zoom of the page, a person\u2019s thumb reaching the controls',
    'the sweep measures boxes and hit points in emulated phone sizes; it cannot see how a screen looks to a person (screenshots were taken and are in the report folder, but looking at them was a person\u2019s job)',
  );
}
