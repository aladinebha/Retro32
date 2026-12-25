/**
 * Checks of the story editor in a real browser (the `story` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A
 * scripted person writes a dialogue as text, makes and mends a mistake, has plain pictures drawn, gives a character a colour and another
 * name, and plays the story from its middle: with mouse and keyboard, and on a phone-sized screen with a finger.
 */
import type { Browser } from 'puppeteer-core';
import { componentOf, type Ed, entityNamed, openNew2D, PHONE, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'stories';

interface Story {
  characters?: { id: string; name: string; color?: string; atlas?: string }[];
  dialogues?: { id: string; passages: { id: string; steps: { type: string; text?: string }[] }[] }[];
}
type Project = SavedProject & { story?: Story; assets?: { id: string; kind: string; clips?: object }[] };
const variablesIn = (p: SavedProject | undefined): object[] => (p as { variables?: object[] } | undefined)?.variables ?? [];
const storyIn = (p: SavedProject | undefined): Story => (p as Project | undefined)?.story ?? {};
const passagesOf = (p: SavedProject | undefined, id = 'intro') => storyIn(p).dialogues?.find((d) => d.id === id)?.passages ?? [];
const saysIn = (p: SavedProject | undefined, id = 'intro'): string[] =>
  passagesOf(p, id).flatMap((x) => x.steps.flatMap((s) => (s.type === 'say' ? [s.text ?? ''] : [])));

/** The text in the code editor (CodeMirror draws only the lines that are seen; these are few). */
const written = (ed: Ed): Promise<string> =>
  ed.page.$$eval('.story .cm-line', (lines) => lines.map((l) => (l.textContent ?? '').replace(/\u200b/g, '')).join('\n'));
const problems = (ed: Ed): Promise<string[]> =>
  ed.page.$$eval('.story .problems li', (list) => list.map((l) => (l as HTMLElement).innerText.replaceAll('\n', ' ').trim()));
const status = (ed: Ed): Promise<string> => ed.page.$eval('.story .code-status', (e) => (e as HTMLElement).innerText);

async function replaceAll(ed: Ed, text: string): Promise<void> {
  await ed.page.focus('.story .cm-content');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('a');
  await ed.page.keyboard.up('Control');
  await ed.page.keyboard.sendCharacter(text);
}

const TEXT = `[background garden]
[show mia left]
[show tom right]
Mia: You came! Tea?
Tom (happy): Yes, please.
- In the garden -> garden
- Inside
  [set place "inside"]
  Mia (happy): Here you are.

== garden
[set place "garden"]
[background garden rain]
Mia (sad): Oh. It rains.
Tom: I like the rain.
`;

interface Stage {
  phase: string;
  tick: number;
  place: string | undefined;
}
const stage = (ed: Ed): Promise<Stage> =>
  ed.page
    .$eval('.play-stage', (e) => {
      const d = (e as HTMLElement).dataset;
      const { place } = JSON.parse(d.status || '{}') as { place?: string };
      return { phase: d.phase ?? '', tick: Number(d.tick || -1), place };
    })
    .catch(() => ({ phase: 'none', tick: -1, place: undefined }));
async function stageUntil(ed: Ed, ok: (s: Stage) => boolean, timeout = 20_000): Promise<Stage> {
  const end = Date.now() + timeout;
  let last = await stage(ed);
  while (!ok(last) && Date.now() < end) {
    await sleep(60);
    last = await stage(ed);
  }
  return last;
}

/** Presses the button that takes a screen off the text, and gives the game time to go. */
const stop = async (ed: Ed): Promise<void> => {
  await ed.press('.topbar button, .tabs button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 10_000, 'the game to stop');
};
const line = (ed: Ed): Promise<string> => ed.page.$eval('.story .cm-activeLine', (e) => (e.textContent ?? '').trim());
const toast = (ed: Ed): Promise<string> =>
  ed.page.$$eval('.toast', (list) => list.map((t) => (t as HTMLElement).innerText.replaceAll('\n', ' ')).join(' | ')).catch(() => '');
/** Puts the cursor at the end of a line of the text. */
async function clickLine(ed: Ed, words: string): Promise<void> {
  const at = await ed.page.$$eval(
    '.story .cm-line',
    (lines, w) => {
      const l = lines.find((x) => x.textContent?.includes(w));
      l?.scrollIntoView({ block: 'center' });
      const r = l?.getBoundingClientRect();
      return r ? { x: r.right - 4, y: r.top + r.height / 2 } : undefined;
    },
    words,
  );
  if (!at) throw new Error(`there is no line with "${words}"`);
  await ed.page.mouse.click(at.x, at.y);
}

export async function story(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew2D(browser, base);

  // -- a new dialogue ---------------------------------------------------------------------------------------------
  await ed.place('story');
  await ed.press('.toolbar button', 'New dialogue');
  await ed.wait('.dialog input');
  await ed.page.keyboard.press('Enter');
  await ed.wait('.story .cm-content');
  await ed.until(() => document.activeElement?.classList.contains('cm-content') === true, 5000, 'the text to have the focus');
  const first = await ed.savedUntil((p) => passagesOf(p).length > 0);
  await ed.press('.story-hint button', 'On the whole screen');
  const shown = await ed.savedUntil((p) => componentOf(p, 'Dialogue', 'DialoguePlayer') !== undefined);
  await ed.until(() => document.querySelector('.story-hint') === null, 5000, 'the hint to go');
  report.check(
    A,
    'New dialogue asks for a name and opens a short example that is right as it is; one press makes the screen that shows it, with a place for everything',
    passagesOf(first).length === 2 &&
      storyIn(first).characters?.[0]?.name === 'Mia' &&
      componentOf(shown, 'Dialogue', 'DialoguePlayer')?.dialogue === 'intro' &&
      ['Background', 'Left', 'Middle', 'Right', 'Box', 'Name', 'Line', 'Choice 6'].every((n) => entityNamed(shown, n) !== undefined),
    `${JSON.stringify(passagesOf(first).map((x) => x.id))}; entities: ${shown?.scenes[0]?.entities.map((e) => e.name).join(', ')}`,
  );

  // -- writing, a mistake, a draft ----------------------------------------------------------------------------------
  await replaceAll(ed, TEXT.replace('[show tom right]', '[shwo tom right]'));
  await ed.until(() => (document.querySelector('.story .code-status') as HTMLElement).innerText.includes('mistake'), 8000, 'the mistake to be found');
  const [found, said] = [await problems(ed), await status(ed)];
  await ed.click('.story .problems li:nth-child(2) button');
  const wrongLine = await line(ed);
  await ed.page.screenshot({ path: shotPath('story-mistake.png') });
  await ed.click('.topbar button[aria-label^="Undo"]');
  await ed.wait('.toast.error');
  const undo = await toast(ed);
  const kept = await ed.saved();
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.place('story');
  await ed.wait('.script-open');
  const marked = await ed.page.$eval('.script-open', (e) => (e as HTMLElement).innerText.replaceAll('\n', ' '));
  await ed.click('.script-open');
  await ed.wait('.story .cm-content');
  await ed.until(() => document.querySelectorAll('.story .cm-line').length > 10, 5000, 'the draft');
  const draft = await written(ed);
  report.check(
    A,
    'a text with a mistake stays as a draft, also after the page was loaded again: the line is named with what to write instead, a press goes there, and Undo does not take back something else',
    found.some((x) => /^Line 3 .*show/.test(x)) &&
      /4 mistakes, kept as a draft/.test(said) &&
      wrongLine === '[shwo tom right]' &&
      /Line \d+ of intro has a mistake/.test(undo) &&
      saysIn(kept)[0]?.startsWith('Hello!') === true &&
      /has a mistake/.test(marked) &&
      draft === TEXT.replace('[show tom right]', '[shwo tom right]'),
    `"${said}": ${found.join(' / ')}; the press goes to "${wrongLine}"; Undo says: ${undo}; the project still says ${JSON.stringify(saysIn(kept)[0])}; in the list: ${marked}`,
  );

  // -- plain pictures ------------------------------------------------------------------------------------------------
  await replaceAll(ed, TEXT);
  await ed.press('.story .problems button', 'Declare place');
  await ed.until(() => /^2 mistakes/.test((document.querySelector('.story .code-status') as HTMLElement).innerText), 8000, 'the variable to be known');
  const afterwards = await problems(ed);
  const declared = (await ed.savedUntil((p) => variablesIn(p).length > 0)) as Project | undefined;
  report.check(
    A,
    'a text that uses a variable which nobody has declared says so, and one press declares it with the type that the text gives it',
    JSON.stringify(variablesIn(declared)) === '[{"id":"place","type":"text"}]' && !afterwards.some((x) => x.includes('variable')),
    `${JSON.stringify(variablesIn(declared))}; left: ${afterwards.join(' / ')}`,
  );
  await ed.press('.story .problems button', 'Draw plain pictures');
  const drawn = (await ed.savedUntil((p) => saysIn(p)[0] === 'You came! Tea?')) as Project | undefined;
  await ed.until(() => (document.querySelector('.story .code-status') as HTMLElement).innerText === 'No mistakes', 8000, 'no mistakes');
  const sheets = Object.fromEntries((drawn?.assets ?? []).flatMap((a) => (a.clips ? [[a.id, Object.keys(a.clips)]] : [])));
  report.check(
    A,
    'Draw plain pictures makes the people with the faces that they make in the text, and the places, and the text is right then',
    ['garden', 'mia', 'tom'].every((id) => sheets[id] !== undefined) &&
      sheets.mia?.includes('sad') === true &&
      sheets.tom?.includes('happy') === true &&
      sheets.garden?.includes('rain') === true &&
      storyIn(drawn).characters?.every((c) => c.atlas === c.id) === true,
    JSON.stringify(sheets),
  );

  // -- help while writing ----------------------------------------------------------------------------------------------
  await ed.until(() => document.activeElement?.classList.contains('cm-content') === true, 5000, 'the text to have the focus again');
  await ed.page.keyboard.type('To');
  await ed.wait('.cm-tooltip-autocomplete');
  await sleep(150);
  await ed.page.keyboard.press('Enter');
  await ed.page.keyboard.type('Bye.');
  await clickLine(ed, 'I like the rain');
  await ed.press('.story .keys button', 'Go to');
  await ed.wait('.cm-tooltip-autocomplete');
  const targets = await ed.page.$$eval('.cm-tooltip-autocomplete li', (l) => l.map((x) => (x as HTMLElement).innerText.replaceAll('\n', ' ')));
  await sleep(150);
  await ed.page.screenshot({ path: shotPath('story-suggest.png') });
  await ed.page.keyboard.press('ArrowDown');
  await ed.page.keyboard.press('Enter');
  const helped = await ed.savedUntil((p) => passagesOf(p)[1]?.steps.some((s) => s.type === 'go') === true);
  const end = (await written(ed)).split('\n').slice(-4);
  await ed.ctrl('z');
  await ed.ctrl('z');
  await ed.savedUntil((p) => passagesOf(p)[1]?.steps.every((s) => s.type !== 'go') === true);
  const colours = await ed.page.$$eval('.story .st-name', (list) => [...new Set(list.map((x) => `${x.textContent}: ${getComputedStyle(x).color}`))]);
  report.check(
    A,
    'names, passages and pictures are offered while writing; the buttons put whole lines into the text; names stand in the colours of the characters',
    end[2] === '-> garden' && end[3] === 'Tom: Bye.' && targets.length === 2 && new Set(colours.map((c) => c.split(': ')[1])).size === 2,
    `${JSON.stringify(end)}; offered: ${targets.join(', ')}; ${colours.join(', ')}; ${JSON.stringify(passagesOf(helped)[1]?.steps.at(-1))}`,
  );

  // -- characters ------------------------------------------------------------------------------------------------------
  const setColour = (value: string): Promise<void> =>
    ed.page.$eval(
      '.characters li:first-child input[type="color"]',
      (e, v) => {
        (e as HTMLInputElement).value = v;
        e.dispatchEvent(new Event('change', { bubbles: true }));
      },
      value,
    );
  await setColour('#00ff88');
  await ed.savedUntil((p) => storyIn(p).characters?.[0]?.color === '#00ff88');
  await ed.page.$eval('.characters li:first-child .character-name', (e) => (e as HTMLInputElement).select());
  await ed.page.keyboard.type('Amelia');
  await ed.page.keyboard.press('Enter');
  const named = await ed.savedUntil((p) => storyIn(p).characters?.[0]?.name === 'Amelia');
  await ed.until(() => document.querySelector('.story .st-name')?.textContent === 'Amelia', 5000, 'the new name in the text');
  const green = await ed.page.$eval('.story .st-name', (e) => getComputedStyle(e).color);
  report.check(
    A,
    'a character gets another colour and another name in one place, and the whole text follows',
    green === 'rgb(0, 255, 136)' && (await written(ed)).includes('Amelia (sad): Oh. It rains.') && storyIn(named).characters?.[0]?.id === 'mia',
    `${green}; ${JSON.stringify(storyIn(named).characters?.[0])}`,
  );

  // -- in the scene ----------------------------------------------------------------------------------------------------
  await ed.place('scene');
  await ed.place('scene');
  await ed.frames(6);
  const sky = async (): Promise<number[]> => {
    const at = await ed.vpPoint(160, 8);
    return (await ed.pixels()).at(at.x, at.y);
  };
  const still = await sky();
  await ed.page.screenshot({ path: shotPath('story-scene.png') });
  const box = async (): Promise<number[]> => {
    const at = await ed.vpPoint(160, 70);
    return (await ed.pixels()).at(at.x, at.y);
  };
  const without = await box();
  await ed.press('.tree-row, .tree [role="treeitem"]', 'Choice 3');
  await ed.frames(6);
  const withChoice = await box();
  await ed.page.screenshot({ path: shotPath('story-choices.png') });
  report.check(
    A,
    'the scene shows the dialogue as it is when the first line is said; the choices are seen while one of them is selected',
    (still[2] ?? 0) > 180 && (still[0] ?? 0) < 180 && JSON.stringify(without) !== JSON.stringify(withChoice),
    `the sky at the top: ${still}; where a choice stands: ${without}, with one selected ${withChoice}`,
  );

  // -- playing from the middle ---------------------------------------------------------------------------------------------
  await ed.place('story');
  await ed.click('.script-open');
  await ed.wait('.story .cm-content');
  await ed.until(() => document.querySelectorAll('.story .cm-line').length > 10, 5000, 'the text');
  await clickLine(ed, 'Oh. It rains.');
  await ed.press('.story button', 'Play from here');
  const middle = await stageUntil(ed, (s) => s.phase === 'running' && s.place !== undefined);
  await sleep(900);
  await ed.page.screenshot({ path: shotPath('story-playing.png') });
  await stop(ed);
  await ed.wait('.story:not([hidden]) .cm-content');
  const back = await line(ed);
  await ed.press('.topbar button', 'Play');
  const start = await stageUntil(ed, (s) => s.phase === 'running' && s.tick > 40);
  await stop(ed);
  report.check(
    A,
    'Play from here begins at the passage with the cursor, and the text is back where it was when the game stops; Play begins at the start',
    middle.place === 'garden' && back === 'Amelia (sad): Oh. It rains.' && start.phase === 'running' && start.place === undefined,
    `from the middle: ${JSON.stringify(middle)}; then the cursor is in "${back}"; from the start: ${JSON.stringify(start)}`,
  );

  // -- names ------------------------------------------------------------------------------------------------------------
  await ed.click('button[aria-label="Rename intro"]');
  await ed.wait('.dialog input');
  await ed.page.keyboard.type('Tea time');
  await ed.page.keyboard.press('Enter');
  const renamed = await ed.savedUntil((p) => passagesOf(p, 'tea-time').length > 0);
  await ed.until(() => (document.querySelector('.story .code-name') as HTMLElement | null)?.innerText === 'tea-time', 5000, 'the renamed dialogue');
  await ed.click('button[aria-label="Delete tea-time"]');
  await ed.wait('.toast.error');
  const refused = await toast(ed);
  report.check(
    A,
    'a dialogue gets another name everywhere, and one that is shown in a scene is not deleted: the message says by what',
    componentOf(renamed, 'Dialogue', 'DialoguePlayer')?.dialogue === 'tea-time' &&
      /used by/.test(refused) &&
      passagesOf(await ed.saved(), 'tea-time').length === 2,
    refused,
  );

  // -- the list of variables ---------------------------------------------------------------------------------------------
  await ed.wait('.story-list .variables li');
  await ed.type('.story-list .variables input[aria-label="What place is at the start"]', 'nowhere');
  await ed.savedUntil((p) => JSON.stringify(variablesIn(p)).includes('nowhere'));
  await ed.page.select('.story-list .variables select.keep', 'always');
  await ed.savedUntil((p) => JSON.stringify(variablesIn(p)).includes('"keep":"always"'));
  await ed.type('.story-list .variables input[aria-label="Name of the variable place"]', 'the place');
  const called = await ed.savedUntil((p) => JSON.stringify(variablesIn(p)).includes('the_place'));
  await ed.click('.story-list .variables li button');
  await ed.wait('.toast.error');
  const used = await toast(ed);
  await ed.page.$eval('.story-list .variables', (e) => e.scrollIntoView({ block: 'center' }));
  await ed.page.screenshot({ path: shotPath('story-variables.png') });
  const sets = passagesOf(called, 'tea-time').flatMap((x) => x.steps.filter((s) => s.type === 'set'));
  report.check(
    A,
    'the story panel lists the variables: one gets a start, stays when a new game begins and gets another name, which the dialogue follows, and one that is used is not deleted',
    JSON.stringify(variablesIn(called)) === '[{"id":"the_place","type":"text","start":"nowhere","keep":"always"}]' &&
      JSON.stringify(sets).includes('"the_place"') &&
      /the_place" is used by .*tea-time/.test(used),
    `${JSON.stringify(variablesIn(called))}; ${used}`,
  );
  report.check(A, 'no errors on the page', ed.problems.length === 0, clean(ed));
  await context.close();
}

/** The same with a finger, on a screen of a phone. */
export async function storyOnPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew2D(browser, base, PHONE);
  await ed.place('story');
  await ed.list();
  await ed.page.screenshot({ path: shotPath('story-phone-list.png') });
  await ed.press('.toolbar button', 'New dialogue');
  await ed.wait('.dialog input');
  await ed.press('.dialog button', 'Create');
  await ed.wait('.story .cm-content');
  await ed.savedUntil((p) => passagesOf(p).length > 0);
  await ed.press('.story-hint button', 'On the whole screen');
  await ed.savedUntil((p) => componentOf(p, 'Dialogue', 'DialoguePlayer') !== undefined);
  await clickLine(ed, 'told by nobody');
  await ed.press('.story .keys button', 'Choice');
  await ed.page.keyboard.type('Stay');
  const typed = await ed.savedUntil((p) => JSON.stringify(passagesOf(p)).includes('"Stay"'));
  await ed.page.screenshot({ path: shotPath('story-phone-text.png') });
  const sizes = await ed.page.$$eval(
    '.story button, .story select',
    (list) => list.map((b) => b.getBoundingClientRect()).filter((r) => r.width > 0 && (r.width < 43.5 || r.height < 43.5)).length,
  );
  const wide = await ed.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await ed.press('.story .problems button', 'Draw plain pictures').catch(() => undefined);
  await ed.click('.story button.story-play');
  const played = await stageUntil(ed, (s) => s.phase === 'running' && s.tick > 90);
  await ed.page.screenshot({ path: shotPath('story-phone-play.png') });
  await stop(ed);
  await ed.wait('.story:not([hidden]) .cm-content');
  report.check(
    A,
    'on a phone: a dialogue is made, a button puts a choice into it, it is played from there, and the text is back afterwards',
    passagesOf(typed)[1]?.steps.some((s) => s.type === 'choose') === true && played.phase === 'running' && sizes === 0 && wide <= 0,
    `${JSON.stringify(passagesOf(typed)[1]?.steps.map((s) => s.type))}; ${JSON.stringify(played)}; ${sizes} controls smaller than a finger; ${wide} pixels too wide`,
  );
  report.check(A, 'no errors on the page of the phone', ed.problems.length === 0, clean(ed));
  await context.close();
}
