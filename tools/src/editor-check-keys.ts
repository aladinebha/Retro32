/**
 * Every place on a wide screen (the `keys` group of `editor-check.ts`): what the phone sweep measures, with the sizes a mouse needs, and the way with
 * the keyboard alone: Tab is pressed until it comes round, and every control that can be used has to have had the focus and to have shown it.
 */
import type { Browser } from 'puppeteer-core';
import { type Audit, audit } from './editor-check-sweep.ts';
import { type Ed, openEditor, type Report, shotPath, sleep } from './editor-kit.ts';

const A = 'keyboard and sizes on a wide screen';
/** The least size of a control for a mouse: what WCAG 2.2 asks for. The rows and buttons of the editor are 30 high. */
const LEAST = 24;
/** The most presses of Tab on one screen. */
const MOST = 400;

interface Round {
  /** Controls that Tab did not come to. */
  missed: string[];
  /** Controls that had the focus and did not show it. */
  dark: string[];
  controls: number;
  presses: number;
}

/** Goes through the page, or a dialog, with Tab. */
async function round(ed: Ed, scope: string): Promise<Round> {
  const controls = await ed.page.evaluate((within) => {
    const all = [...document.querySelectorAll<HTMLElement>(`${within} :is(button, input, select, textarea, summary, a[href], [tabindex="0"])`)].filter(
      (e) =>
        e.checkVisibility({ visibilityProperty: true }) &&
        !e.matches(':disabled, [tabindex="-1"], input[type=file], [hidden]') &&
        !e.closest('[inert], [hidden], .cm-editor') &&
        e.getClientRects().length > 0,
    );
    // One of a group of radio buttons, and one row of a list whose arrow keys go on from there, is enough.
    const groups = new Set<string>();
    let n = 0;
    for (const e of all) {
      if (e instanceof HTMLInputElement && e.type === 'radio') {
        if (groups.has(e.name)) continue;
        groups.add(e.name);
      }
      e.dataset.round = String(n++);
    }
    (document.activeElement as HTMLElement | null)?.blur();
    return n;
  }, scope);
  const seen = new Set<number>();
  const dark: string[] = [];
  let presses = 0;
  let idle = 0;
  for (; presses < MOST && seen.size < controls && idle < 40; presses++) {
    // A text editor keeps Tab for itself until Escape is pressed.
    if (await ed.page.evaluate(() => document.activeElement?.closest('.cm-editor') != null)) await ed.page.keyboard.press('Escape');
    await ed.page.keyboard.press('Tab');
    const now = await ed.page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return undefined;
      const s = getComputedStyle(e);
      // What is drawn around it, or around the box it stands for.
      const shown = [e, e.parentElement, e.closest('label')].some((x) => {
        if (!x) return false;
        const c = getComputedStyle(x);
        return (c.outlineStyle !== 'none' && Number.parseFloat(c.outlineWidth) >= 1) || (x !== e && c.boxShadow !== 'none' && x.matches(':focus-within'));
      });
      return {
        n: Number(e.dataset.round ?? -1),
        shown: shown || s.boxShadow !== 'none',
        name: e.getAttribute('aria-label') ?? e.textContent?.trim().slice(0, 30) ?? '',
      };
    });
    if (!now || now.n < 0 || seen.has(now.n)) {
      idle++;
      continue;
    }
    idle = 0;
    seen.add(now.n);
    if (!now.shown) dark.push(now.name);
  }
  const missed = await ed.page.evaluate(
    (got) => {
      const out: string[] = [];
      for (const e of document.querySelectorAll<HTMLElement>('[data-round]')) {
        if (!got.includes(Number(e.dataset.round)) && e.checkVisibility())
          out.push(`${e.localName}.${e.className} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 30)}"`);
        delete e.dataset.round;
      }
      return out;
    },
    [...seen],
  );
  return { missed, dark, controls, presses };
}

export async function keys(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const screens: { name: string; audit: Audit; round: Round }[] = [];
  const look = async (name: string, scope?: string): Promise<void> => {
    await ed.calm();
    await ed.frames(3);
    await ed.page.screenshot({ path: shotPath(`wide-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`) });
    // The walk first: the measuring scrolls things about.
    const way = await round(ed, scope ?? 'body');
    screens.push({ name, audit: await audit(ed, scope, LEAST), round: way });
  };

  await look('start page, empty');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await look('New project', '.dialog');
  await ed.press('.dialog button.choice', 'Moon Under');
  await ed.wait('.editor .workspace');
  await sleep(1500);
  await ed.place('story');
  await ed.wait('.map-part');
  await look('Story, the map');
  await ed.press('.panel.list button', 'island');
  await ed.wait('.story .cm-content', 30_000);
  await look('Story');
  await ed.place('scene');
  await look('Scene, nothing selected');
  await ed.assets();
  await look('Scene, the assets');
  await ed.press('.bottombar button', 'Assets');
  await ed.click('.find');
  await ed.wait('.palette');
  await look('Find or do', '.palette');
  await ed.page.keyboard.press('Escape');
  await ed.press('.topbar button', 'Play');
  await ed.page.waitForFunction(() => document.querySelector('.play-stage')?.getAttribute('data-phase') === 'running', { timeout: 30_000 });
  await look('Play');
  await ed.press('.topbar button', 'Stop');
  await ed.wait('.editor:not(.at-play)');
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library .hero');
  await sleep(300);
  await look('start page, with a game');
  await ed.press('.start', 'Coin Run');
  await ed.wait('.vp-area[data-drawn]', 30_000);
  await ed.pickThing('Player');
  await look('Scene, a thing selected');
  await ed.place('code');
  await ed.press('.script-open', 'player');
  await ed.wait('.code .cm-content', 30_000);
  await sleep(500);
  await look('Code');
  await ed.place('animate');
  await ed.page.waitForSelector('.sheet-area canvas[data-drawn="yes"]', { timeout: 10_000 });
  await look('Animate, a sheet');
  await ed.page.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library .hero');
  await ed.press('.start', 'Gem Garden');
  await ed.wait('.vp-area[data-drawn]', 40_000);
  await ed.place('animate');
  await sleep(800);
  await look('Animate, a figure');

  const list = (pick: (s: (typeof screens)[number]) => string[]): string =>
    screens
      .filter((s) => pick(s).length > 0)
      .map((s) => `[${s.name}] ${pick(s).slice(0, 12).join('; ')}`)
      .join(' / ') || 'none';
  const none = (pick: (s: (typeof screens)[number]) => string[]): boolean => screens.every((s) => pick(s).length === 0);
  const total = (pick: (s: (typeof screens)[number]) => number): number => screens.reduce((t, s) => t + pick(s), 0);
  report.check(
    A,
    `every control of ${screens.length} screens is at least ${LEAST} x ${LEAST} CSS pixels, has a name, is inside the page and is not covered (${total((s) => s.audit.controls)} controls)`,
    none((s) => [...s.audit.small, ...s.audit.unnamed, ...s.audit.outside, ...s.audit.covered]),
    `small: ${list((s) => s.audit.small)}; without a name: ${list((s) => s.audit.unnamed)}; outside: ${list((s) => s.audit.outside)}; covered: ${list((s) => s.audit.covered)}`,
  );
  report.check(
    A,
    `the text of every screen has a contrast of 4.5:1 or more, 3:1 when it is large (${total((s) => s.audit.texts)} pieces of text)`,
    none((s) => s.audit.lowText),
    list((s) => s.audit.lowText),
  );
  report.check(
    A,
    `Tab comes to every control that can be used (${total((s) => s.round.controls)} of them, ${total((s) => s.round.presses)} presses)`,
    none((s) => s.round.missed),
    `not reached: ${list((s) => s.round.missed)}`,
  );
  report.check(
    A,
    'whatever has the keyboard shows it',
    none((s) => s.round.dark),
    `without a sign: ${list((s) => s.round.dark)}`,
  );
  report.check(A, 'the run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}
