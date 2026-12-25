/**
 * Checks of the map of a story in a real browser (the `map` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A scripted person
 * makes chapters, a quest and an ending, finds out what the ending lacks, puts that right in a dialogue, and plays the game from the second chapter; then the
 * same map on a phone, and one with 300 parts.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'puppeteer-core';
import { openTemplate, playedUntil } from './editor-check-templates.ts';
import { chooseFile, EMPTY_2D, rawZip } from './editor-check-zip.ts';
import { type Ed, openEditor, openNew2D, PHONE, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'the map of a story';

interface Part {
  id: string;
  kind: string;
  in?: string;
  label?: string;
  needs?: object;
  done?: object;
  start?: { scene: string; at?: string };
}
const partsIn = (p: SavedProject | undefined): Part[] => (p as { progress?: Part[] } | undefined)?.progress ?? [];

const cards = (ed: Ed): Promise<string[]> =>
  ed.page.$$eval('.map-part', (l) => l.map((e) => (e as HTMLElement).innerText.replaceAll('\n', ' ').replace(/\s+/g, ' ').trim()));
const details = (ed: Ed): Promise<string> => ed.page.$eval('.story-part', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
const chosen = (ed: Ed): Promise<string> => ed.page.$$eval('.map-part[aria-selected="true"]', (l) => l.map((e) => (e as HTMLElement).dataset.part).join());
const toastText = (ed: Ed): Promise<string> => ed.page.$$eval('.toast', (l) => l.map((e) => (e as HTMLElement).innerText).join(' | '));

async function add(ed: Ed, kind: string, name: string): Promise<void> {
  await ed.click('.map-add, .story-map .menu-box > button');
  await ed.press('.story-map .menu button', kind);
  await named(ed, name);
}
/** Answers the window that asks for a name. */
async function named(ed: Ed, name: string): Promise<void> {
  await ed.wait('.dialog input');
  await ed.type('.dialog input', name);
  await ed.page.waitForFunction((n: string) => document.querySelector('.story-part h3')?.textContent === n, { timeout: 8000 }, name);
}
export async function map(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew2D(browser, base);

  // -- from nothing -------------------------------------------------------------------------------------------------
  await ed.page.keyboard.down('Alt');
  await ed.page.keyboard.press('m');
  await ed.page.keyboard.up('Alt');
  await ed.press('.story-map button', 'Add a chapter');
  await named(ed, 'The gate');
  await ed.press('.toolbar button', 'New dialogue');
  await ed.wait('.dialog input');
  await ed.page.keyboard.press('Enter');
  await ed.wait('.story .cm-content');
  const left = await ed.page.$('.story-map');
  await ed.press('.toolbar button', 'Map');
  await ed.wait('.map-part');
  await ed.click('[data-part="the-gate"]');
  await add(ed, 'Quest', 'Find the key');
  await add(ed, 'Chapter', 'The hill');
  await add(ed, 'Ending', 'A good end');
  const made = await ed.savedUntil((p) => partsIn(p).length === 4);
  const [gate, key, hill, end] = partsIn(made);
  report.check(
    A,
    'Alt+M opens it, and a name is enough for a part: the quest is in the chapter that was selected, and a chapter and an ending come after the last chapter',
    left === null &&
      gate?.id === 'the-gate' &&
      gate.start?.scene === 'main' &&
      key?.in === 'the-gate' &&
      JSON.stringify(hill?.needs) === '{"node":"the-gate","is":"done"}' &&
      JSON.stringify(end?.done) === '{"node":"the-hill","is":"done"}',
    (await cards(ed)).join(' / '),
  );
  const places = await ed.page.$$eval('.map-part', (l) => l.map((e) => [(e as HTMLElement).dataset.part, Math.round(e.getBoundingClientRect().left)] as const));
  const x = Object.fromEntries(places) as Record<string, number>;
  const arrows = await ed.page.$$eval('.map-arrows > path', (l) => l.length);
  report.check(
    A,
    'what waits for another one stands to the right of it, with an arrow',
    (x['the-gate'] ?? 0) < (x['the-hill'] ?? 0) && (x['the-hill'] ?? 0) < (x['a-good-end'] ?? 0) && arrows === 2,
    `${arrows} arrows; ${JSON.stringify(x)}`,
  );

  // -- what is missing ------------------------------------------------------------------------------------------------
  await ed.press('.map-gaps', 'gap');
  const before = await details(ed);
  await ed.page.screenshot({ path: shotPath('map-gaps.png') });
  await ed.press('.story-part button', 'The chapter "The hill" can never begin');
  await ed.wait('#part-done');
  await ed.type('#part-done', 'trust >');
  await ed.until(() => document.querySelector('.toast') !== null, 5000, 'the mistake to be told');
  const refused = await toastText(ed);
  const kept = await ed.page.$eval('#part-done', (e) => (e as HTMLInputElement).value);
  report.check(
    A,
    'the gaps are listed and a press goes to the part; a condition with a mistake is refused with the reason, and what was typed stays to be mended',
    before.includes('The quest "Find the key" is never done') && kept === 'trust >' && refused !== '',
    `${before.slice(0, 260)} // ${refused}`,
  );
  await ed.type('#part-done', 'has_lantern');
  await ed.press('.story-part button', 'Declare has_lantern');
  await ed.savedUntil((p) => partsIn(p)[2]?.done !== undefined);
  await ed.page.select('select[aria-label="Done when: add something"]', 'find-the-key is done');
  const both = await ed.savedUntil((p) => JSON.stringify(partsIn(p)[2]?.done ?? {}).includes('find-the-key'));
  await ed.click('[data-part="find-the-key"]');
  await ed.type('#part-done', 'has_key');
  await ed.press('.story-part button', 'Declare has_key');
  await ed.savedUntil((p) => partsIn(p)[1]?.done !== undefined);
  await ed.click('[data-part="a-good-end"]');
  const waits = await details(ed);
  await ed.press('.story-part [aria-label="What it waits for"] button', 'The hill');
  await ed.until(() => document.querySelector('.story-part h3')?.textContent === 'The hill', 4000, 'the chapter to be selected');
  const deeper = await details(ed);
  report.check(
    A,
    'what unlocks an ending is found by following "What it waits for": the chapter, and then the variable that nothing sets yet',
    waits.includes('What it waits for The hill') &&
      deeper.includes('has_lantern is set by nothing yet') &&
      JSON.stringify(partsIn(both)[2]).includes('has_lantern'),
    `${deeper.slice(0, 300)} // ${JSON.stringify(partsIn(both))}`,
  );

  // -- put right in a dialogue ----------------------------------------------------------------------------------------
  await ed.press('.script-open', 'intro');
  await ed.wait('.story .cm-content');
  await ed.page.focus('.story .cm-content');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('a');
  await ed.page.keyboard.up('Control');
  await ed.page.keyboard.sendCharacter('Mia: Here is the key.\n[set has_key]\n[set has_lantern]\n[if the-gate is done]\n  Mia: The gate is behind us.\n');
  await ed.press('.toolbar button', 'Map');
  await ed.click('[data-part="the-hill"]');
  await ed.until(
    () => (document.querySelector('.story-part') as HTMLElement | null)?.innerText.replace(/\s+/g, ' ').includes('is set by Dialogue intro, start') === true,
    5000,
    'the setter',
  );
  const now = await details(ed);
  await ed.page.screenshot({ path: shotPath('map-wide.png') });
  await ed.press('.story-part [aria-label="What it waits for"] button', 'Dialogue intro, start');
  const there = await ed.wait('.story .cm-content').then(() => ed.page.$('.story-map'));
  report.check(
    A,
    'a dialogue that sets the variable closes the gap, and the map names it: a press goes to its text',
    now.includes('has_lantern is set by Dialogue intro, start') && there === null,
    now.slice(0, 300),
  );

  // -- test from here --------------------------------------------------------------------------------------------------
  await ed.press('.toolbar button', 'Map');
  await ed.click('[data-part="the-hill"]');
  await ed.press('.story-part button', 'Test from here');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5);
  const lines = await ed.page.$$eval('.console-list .line-text', (l) => l.map((e) => e.textContent ?? ''));
  await ed.page.keyboard.down('Alt');
  await ed.page.keyboard.press('m');
  await ed.page.keyboard.up('Alt');
  await ed.press('.topbar button, .places button', 'Story').catch(() => undefined);
  await ed.until(() => document.querySelector('.map-part .state') !== null, 8000, 'the states of the running game');
  const states = await cards(ed);
  await ed.page.screenshot({ path: shotPath('map-running.png') });
  report.check(
    A,
    '"Test from here" begins the game at the second chapter and says what was assumed; the map shows how the running game stands',
    lines.some((l) => l.startsWith('Begins at the chapter "The hill", as if') && l.includes('has_key = true')) &&
      states.some((s) => s.startsWith('The gate') && s.endsWith('done')) &&
      states.some((s) => s.startsWith('The hill') && s.endsWith('open')) &&
      states.some((s) => s.startsWith('A good end') && s.endsWith('not reached yet')),
    `${states.join(' / ')} // ${lines.at(-2)}`,
  );
  await ed.press('.topbar button', 'Stop');

  // -- with the keyboard -------------------------------------------------------------------------------------------------
  await ed.page.focus('.map-part[aria-selected="true"]');
  await ed.page.keyboard.press('Home');
  await sleep(80);
  await ed.page.keyboard.press('ArrowRight');
  await sleep(80);
  const inside = [await chosen(ed), await ed.page.evaluate(() => (document.activeElement as HTMLElement).dataset.part)].join(' ');
  await ed.page.keyboard.press('ArrowLeft');
  await sleep(80);
  await ed.page.keyboard.press('Delete');
  await sleep(400);
  const why = await toastText(ed);
  await ed.page.keyboard.press('End');
  await sleep(80);
  await ed.page.keyboard.press('Delete');
  await ed.savedUntil((p) => partsIn(p).length === 3);
  await ed.press('.toast button', 'Undo');
  const back = await ed.savedUntil((p) => partsIn(p).length === 4);
  report.check(
    A,
    'the arrow keys go through the parts, Delete refuses a chapter that others wait for and says who, and an ending that was deleted comes back with Undo',
    inside === 'find-the-key find-the-key' && why.includes('is asked for by') && partsIn(back)[3]?.id === 'a-good-end',
    `${inside} // ${why}`,
  );
  await ed.click('[data-part="the-hill"]');
  await ed.type('#part-id', 'hill');
  const renamed = await ed.savedUntil((p) => partsIn(p)[2]?.id === 'hill');
  await ed.click('button[aria-label="Move The hill earlier"]');
  const moved = await ed.savedUntil((p) => partsIn(p)[0]?.id === 'hill');
  report.check(
    A,
    'another name goes everywhere that the part is asked for, and a part can be moved among those beside it',
    JSON.stringify(partsIn(renamed)[3]?.done).includes('"hill"') &&
      partsIn(moved)
        .map((n) => n.id)
        .join() === 'hill,the-gate,find-the-key,a-good-end',
    partsIn(moved)
      .map((n) => n.id)
      .join(),
  );

  // -- found, and kept -------------------------------------------------------------------------------------------------
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.map-part');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('k');
  await ed.page.keyboard.up('Control');
  await ed.wait('.palette');
  await ed.page.keyboard.type('good end');
  await ed.press('.palette-row', 'A good end');
  await ed.until(() => document.querySelector('.story-part h3')?.textContent === 'A good end', 5000, 'the ending to be selected');
  report.check(A, 'the project opens again on the map, and "Find or do" finds its parts', (await chosen(ed)) === 'a-good-end', await chosen(ed));
  report.check(A, 'no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

function large(): string {
  const progress: object[] = [];
  for (let c = 0; c < 30; c++) {
    if (c % 10 === 0) progress.push({ id: `act-${c / 10}`, kind: 'act', label: `Act ${c / 10 + 1}` });
    progress.push({
      id: `c${c}`,
      kind: 'chapter',
      in: `act-${Math.floor(c / 10)}`,
      label: `Chapter ${c + 1}`,
      start: { scene: 'main' },
      ...(c > 0 ? { needs: { node: `c${c - 1}`, is: 'done' } } : {}),
    });
    for (let q = 0; q < 8; q++)
      progress.push({ id: `q${c}-${q}`, kind: 'quest', in: `c${c}`, label: `Quest ${c + 1}.${q + 1}`, done: { var: `v${c}`, gte: q + 1 } });
  }
  while (progress.length < 300)
    progress.push({ id: `end-${progress.length}`, kind: 'ending', label: `Ending ${progress.length}`, done: { node: 'c29', is: 'done' } });
  const variables = Array.from({ length: 30 }, (_, c) => ({ id: `v${c}`, type: 'int', start: 0 }));
  return JSON.stringify({ ...structuredClone(EMPTY_2D), variables, progress });
}

/** 300 parts: only what is seen is drawn, and choosing one stays quick. */
export async function mapLarge(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const path = join(mkdtempSync(join(tmpdir(), 'r32-map-')), 'large.zip');
  writeFileSync(path, rawZip([{ name: 'project.json', data: large(), deflate: true }]));
  await chooseFile(ed, () => ed.press('button', 'Open a file'), path);
  await ed.wait('.editor .workspace');
  const begun = Date.now();
  await ed.page.keyboard.down('Alt');
  await ed.page.keyboard.press('m');
  await ed.page.keyboard.up('Alt');
  await ed.wait('.map-part');
  const opened = Date.now() - begun;
  const drawn = (): Promise<number> => ed.page.$$eval('.map-part', (l) => l.length);
  const first = await drawn();
  const all = await ed.page.$eval('.map-scale', (e) => Number((e as HTMLElement).dataset.parts));
  await ed.page.focus('.map-part');
  await ed.page.keyboard.press('End');
  await ed.until(() => document.querySelector('.story-part h3') !== null, 5000, 'the last one');
  await sleep(200);
  const last = await chosen(ed);
  const seen = await ed.page.$eval('.map-part.chosen', (e) => {
    const [r, v] = [e.getBoundingClientRect(), (e.closest('.map-view') as HTMLElement).getBoundingClientRect()];
    return r.top >= v.top && r.bottom <= v.bottom && r.left >= v.left && r.right <= v.right;
  });
  // From a key to the next picture, twenty times.
  const times = await ed.page.evaluate(async () => {
    const out: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));
      out.push(performance.now() - t);
    }
    return out.sort((a, b) => a - b);
  });
  const second = await drawn();
  await ed.page.screenshot({ path: shotPath('map-large.png') });
  report.check(
    A,
    'with 300 parts only those in sight are drawn, and the last one is brought into sight when it is chosen',
    all === 300 && first < 150 && second < 150 && last === 'end-299' && seen,
    `${first} and ${second} of ${all} drawn; ${last}${seen ? '' : ' not in sight'}`,
  );
  report.check(
    A,
    'with 300 parts the map opens within two seconds, and a step with the arrow keys takes less than a tenth of a second, on this machine',
    opened < 2000 && (times[10] ?? 999) < 100,
    `opened in ${opened} ms; a step takes ${Math.round(times[10] ?? 0)} ms in the middle and ${Math.round(times[19] ?? 0)} ms at most`,
  );
  report.check(A, 'with 300 parts: no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

export async function mapOnPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew2D(browser, base, PHONE);
  await ed.press('.tabs button', 'Story');
  await ed.press('.strip button', 'Dialogues');
  await ed.press('.toolbar button', 'Map');
  await ed.until(() => document.querySelector('.panel.list') === null, 4000, 'the list to make way for the map');
  await ed.press('.story-map button', 'Add a chapter');
  await ed.wait('.dialog input');
  await ed.type('.dialog input', 'The gate');
  await ed.wait('[data-part="the-gate"]');
  await ed.page.tap('[data-part="the-gate"]');
  await ed.wait('.panel.side .story-part h3');
  await ed.page.screenshot({ path: shotPath('map-phone-details.png') });
  const wide = await ed.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const tiny = await ed.page.$$eval('.story-part :is(button, select, input:not([role="switch"]), textarea, .switch)', (l) =>
    l
      .map((e) => ({ r: e.getBoundingClientRect(), t: e.id || e.textContent || '' }))
      .filter(({ r }) => r.height < 44 || r.width < 44 || r.right > innerWidth)
      .map(({ t, r }) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  await ed.click('.panel.side .panel-head button');
  for (const [kind, name] of [
    ['Quest', 'Find the key'],
    ['Ending', 'A good end'],
  ] as const) {
    await ed.click('.story-map .menu-box > button');
    await ed.press('.story-map .menu button', kind);
    await ed.wait('.dialog input');
    await ed.type('.dialog input', name);
    await ed.page.waitForFunction((n: string) => [...document.querySelectorAll('.map-part .name')].some((e) => e.textContent === n), { timeout: 8000 }, name);
  }
  await sleep(200);
  await ed.page.screenshot({ path: shotPath('map-phone.png') });
  const small = await ed.page.$$eval('.story-map button', (l) =>
    l
      .map((e) => ({ r: e.getBoundingClientRect(), t: e.textContent ?? '' }))
      .filter(({ r }) => r.height < 44 || r.width < 44 || r.right > innerWidth)
      .map(({ t, r }) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  const words = await cards(ed);
  report.check(
    A,
    'on a phone the cards stand below each other with words for the arrows, a tap opens the details, and every control fits a finger',
    wide && small.length + tiny.length === 0 && words.some((w) => w.startsWith('A good end') && w.includes('After The gate')),
    `${words.join(' / ')} ${[...small, ...tiny].join(' / ')}`,
  );
  report.check(A, 'on a phone: no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

/** The way through the map of a finished game: from an ending to the thing that decides it, and into its second chapter. */
export async function mapOfTheMoon(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const ed = await openTemplate(browser, base, 'Moon Under the Hill', false);
  const go = (name: string) => ed.press('.story-part .part-links button', name);
  await ed.press('.places button', 'Story');
  await ed.wait('[data-part="the-toad-sings"]');
  await sleep(200);
  await ed.page.screenshot({ path: shotPath('map-moon.png') });
  const cut = await ed.page.$eval(
    '[data-part="the-toad-sings"]',
    (e) => e.getBoundingClientRect().right - (document.querySelector('.panel.side')?.getBoundingClientRect().left ?? 0),
  );
  await ed.click('[data-part="the-toad-sings"]');
  const ending = await details(ed);
  await go('Quiet nights');
  await ed.until(() => document.querySelector('.story-part h3')?.textContent === 'Quiet nights', 5000, 'the quest');
  const quest = await details(ed);
  await ed.click('[data-part="open-the-hill"]');
  await go('Door');
  await ed.until(() => document.querySelector('.tree [aria-selected="true"]')?.textContent?.includes('Door') === true, 8000, 'the door to be selected');
  report.check(
    A,
    'Moon Under the Hill is seen whole; an ending names the quest that it waits for, the quest which script counts the slimes, and what opens the hill is the door, one press away',
    cut <= 0 && ending.includes('Quiet nights quest') && quest.includes('slimes is set by Script slime.ts'),
    `${cut} px past the edge; ${ending.slice(0, 160)} / ${quest.slice(0, 160)}`,
  );
  await ed.press('.places button', 'Story');
  await ed.click('[data-part="under-the-hill"]');
  await ed.press('.story-part button', 'Test from here');
  const game = await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 20, 30_000);
  const [scene, key, slimes] = [game.vars.fires, game.vars.key, game.vars.slimes];
  report.check(
    A,
    'its second chapter can be tried at once: the mouse stands in the cave with the key, and no slime is counted yet',
    scene === 4 && key === true && slimes === 0 && game.vars['progress:under-the-hill'] === 'open',
    JSON.stringify(game.vars).slice(0, 300),
  );
  report.check(A, 'Moon Under the Hill: no errors on the page', ed.problems.length === 0, clean(ed));
  await ed.page.browserContext().close();
}
