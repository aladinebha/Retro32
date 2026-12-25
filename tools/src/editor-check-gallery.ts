/**
 * Checks of the gallery in "New project" and of the first steps in a copied game, in a real browser (the `gallery` group of `editor-check.ts`):
 * headless Chrome, the real build, the real engine. A scripted person picks each game, goes wherever its first steps lead, and changes one.
 */
import type { Browser } from 'puppeteer-core';
import { EXAMPLE_INFO } from '../../editor/src/examples.ts';
import type { Place } from '../../editor/src/first-steps.ts';
import { openTemplate, playedUntil, tapGame } from './editor-check-templates.ts';
import { DESKTOP, type Ed, openEditor, PHONE, type Report, shotPath, sleep } from './editor-kit.ts';

const A = 'gallery';

/** What is wrong with the place that a step went to; nothing if the person can start right there. */
const wrongWith = (ed: Ed, go: Place, phone: boolean): Promise<string | undefined> =>
  ed.page.evaluate(
    (place: Record<string, unknown>, narrow: boolean) => {
      const shows = (e: Element | null | undefined): e is HTMLElement => {
        const r = e?.getBoundingClientRect();
        const top = r && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!top && (e === top || (e?.contains(top) ?? false));
      };
      if (document.scrollingElement?.scrollTop !== 0 || document.body.scrollTop !== 0) return 'the page itself was moved';
      if ('field' in place || 'character' in place) {
        const field = document.getElementById('field' in place ? `f-${place.field}` : `name-of-${place.character}`);
        if (!shows(field)) return field ? 'the field is hidden' : 'the field is not there';
        if (!field.closest('.field-row, li')?.classList.contains('pointed')) return 'the field is not marked';
        // On a phone the focus would open the keyboard over the words that say what to do.
        if ((document.activeElement === field) === narrow) return `the focus is on ${document.activeElement?.id || document.activeElement?.className}`;
        const row = document.querySelector('.tree [aria-selected="true"]') as HTMLElement | null;
        return narrow || 'character' in place || row?.innerText.includes(String(place.entity)) ? undefined : `selected is ${row?.innerText}`;
      }
      if ('pose' in place) {
        const open = document.querySelector('.timeline select[aria-label="Movement"]') as HTMLSelectElement | null;
        return shows(open) && open.value === place.clip ? undefined : `the movement is ${open?.value ?? 'closed'}`;
      }
      if ('show' in place) {
        // The view is close to something as small as a breeze, and what is in its middle is not covered.
        const view = document.querySelector('.vp-overlay') as HTMLElement | null;
        const numbers = (view?.dataset.view ?? '').split(',').map(Number);
        const near = numbers.length === 8 && Number(numbers[5]) < 12;
        const row = document.querySelector('.tree [aria-selected="true"]') as HTMLElement | null;
        if (!narrow && !row?.innerText.includes(String(place.show))) return `selected is ${row?.innerText}`;
        return shows(view) && near ? undefined : `the view is ${view ? `${numbers[5]} m away` : 'not there'}`;
      }
      if ('sheet' in place) {
        const name = document.querySelector('.sheet-editor .code-name') as HTMLElement | null;
        return shows(name) && name.title === place.sheet ? undefined : `the sheet is ${name?.title ?? 'closed'}`;
      }
      if ('part' in place) {
        const card = document.querySelector(`[data-part="${place.part}"]`);
        return shows(card) && card.getAttribute('aria-selected') === 'true'
          ? undefined
          : `the part is ${card ? 'there, but hidden or not selected' : 'not there'}`;
      }
      if ('dialogue' in place) {
        const text = document.querySelector('.story:not([hidden])') as HTMLElement | null;
        const name = text?.querySelector('.code-name') as HTMLElement | null;
        return shows(text?.querySelector('.cm-line')) && name?.innerText.includes(String(place.dialogue))
          ? undefined
          : `the text is ${name?.innerText ?? 'closed'}`;
      }
      return shows(document.querySelector('.tiles .tiles-canvas')) ? undefined : 'the tiles are not there';
    },
    go as unknown as Record<string, unknown>,
    phone,
  );

/** Presses a step and waits until its place is there; what is wrong if it does not come. */
async function follow(ed: Ed, phone: boolean, title: string, go: Place): Promise<string | undefined> {
  await ed.press('.first-steps button', title);
  let wrong: string | undefined;
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) {
    wrong = await wrongWith(ed, go, phone);
    if (wrong === undefined) break;
  }
  return wrong;
}

export async function gallery(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  for (const phone of [false, true]) {
    const where = phone ? 'phone' : 'desktop';
    const context = await browser.createBrowserContext();
    const ed = await openEditor(context, base, { viewport: phone ? PHONE : DESKTOP });
    await ed.press('button', 'New project');
    await ed.wait('.dialog .choice.game img');
    const cards = await ed.page.$$eval('.dialog .choice.game', async (all) => {
      const seen: { title: string; picture: number; wide: number; cut: boolean }[] = [];
      for (const e of all as HTMLElement[]) {
        e.scrollIntoView();
        const img = e.querySelector('img') as HTMLImageElement;
        await img.decode();
        const cut = [...e.querySelectorAll('strong, span')].some((t) => t.scrollWidth > t.clientWidth + 1 && getComputedStyle(t).display !== 'inline');
        seen.push({ title: e.querySelector('strong')?.innerText ?? '', picture: img.naturalWidth, wide: Math.round(e.clientWidth), cut });
      }
      (all[0] as HTMLElement | undefined)?.closest('.dialog')?.scrollTo(0, 0);
      return seen;
    });
    await ed.page.screenshot({ path: shotPath(`gallery-${where}.png`) });
    report.check(
      A,
      `New project shows every game with its picture, readable on a ${where}`,
      cards.length === EXAMPLE_INFO.length && cards.every((c, i) => c.title === EXAMPLE_INFO[i]?.title && c.picture === 512 && c.wide >= 140 && !c.cut),
      cards.map((c) => `${c.title} ${c.wide} px${c.cut ? ', cut off' : ''}`).join('; '),
    );

    // -- a game of one's own name, and one change ----------------------------------------------------------------------
    await ed.click('.dialog input');
    await ed.page.keyboard.type('Wolf Dash');
    await ed.press('.dialog button.choice', 'Fox Dash');
    await ed.wait('.editor .workspace');
    await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
    const name = (await ed.saved())?.name;
    const wrong = await follow(ed, phone, 'More hearts', { entity: 'Fox', field: 'Script.props.hearts' });
    if (phone) await ed.click('#f-Script\\.props\\.hearts');
    await ed.page.screenshot({ path: shotPath(`gallery-first-step-${where}.png`) });
    await ed.page.keyboard.press('Backspace');
    if (phone) await ed.page.keyboard.press('Delete');
    await ed.page.keyboard.type('5');
    await ed.page.keyboard.press('Enter');
    await ed.savedUntil((p) => JSON.stringify(p).includes('"hearts":5'));
    await ed.press(phone ? '.tabs button' : '.topbar button', 'Play');
    await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 10, 30_000);
    const barWhilePlaying = (await ed.page.$('.first-steps')) !== null;
    await tapGame(ed, phone);
    const run = await playedUntil(ed, (s) => s.vars.state === 'run');
    await ed.press(phone ? '.tabs button' : '.topbar button', 'Stop');
    await ed.wait('.first-steps');
    report.check(
      A,
      `a copy has the name that was typed; its first step goes to the number that says it, and the game is played with the new one (${where})`,
      name === 'Wolf Dash' && wrong === undefined && run.vars.hearts === 5 && barWhilePlaying !== phone,
      `"${name}"; ${wrong ?? 'the step went there'}; ${run.vars.state} with ${run.vars.hearts} hearts; the steps are ${barWhilePlaying ? 'shown' : 'hidden'} while it plays`,
    );

    // -- the steps can be closed ----------------------------------------------------------------------------------------
    await ed.click('.first-steps button[aria-label="Close the first steps"]');
    await ed.until(() => document.querySelector('.first-steps') === null, 5000, 'the steps to go');
    await ed.page.reload({ waitUntil: 'load' });
    await ed.wait('.editor .workspace');
    await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 40_000 });
    const back = (await ed.page.$('.first-steps')) !== null;
    report.check(A, `the first steps can be closed and stay closed (${where})`, !back, back ? 'they are back' : 'gone after loading the page again');
    report.check(A, `no errors on the page (${where})`, ed.problems.length === 0, clean(ed));
    await context.close();

    // -- where every step of every game leads ----------------------------------------------------------------------------
    const lost: string[] = [];
    let count = 0;
    for (const game of EXAMPLE_INFO) {
      const at = await openTemplate(browser, base, game.title, phone);
      for (const step of game.steps) {
        const bad = await follow(at, phone, step.title, step.go);
        count++;
        if (bad === undefined) continue;
        lost.push(`${game.title}, ${step.title}: ${bad}`);
        await at.page.screenshot({ path: shotPath(`gallery-lost-${game.id}-${count}-${where}.png`) });
      }
      if (at.problems.length > 0) lost.push(`${game.title}: ${clean(at)}`);
      await at.page.browserContext().close();
    }
    report.check(
      A,
      `every first step of every game leads to its place, one after the other (${where})`,
      lost.length === 0,
      lost.join('; ') || `${count} steps`,
    );
  }
}
