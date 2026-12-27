/**
 * Checks of the languages of a game in a real browser (the `languages` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A
 * scripted person translates a small game, brings in a table that a translator filled and the recordings of two lines, and plays the game in French; then a
 * game with 5,000 texts, and the small one on a phone.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeWav } from '@retro32/runtime';
import type { Browser, Viewport } from 'puppeteer-core';
import { playedUntil } from './editor-check-templates.ts';
import { downloadsTo, EMPTY_2D, newDownload, rawZip, snapshot } from './editor-check-zip.ts';
import { type Ed, openEditor, PHONE, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'the languages of a game';

interface Languages {
  language?: string;
  translations?: { id: string; lines: Record<string, { of: string; text?: string; voice?: string }> }[];
  assets?: { id: string; group?: string }[];
}
const linesIn = (p: SavedProject | undefined, id = 'fr') => (p as Languages | undefined)?.translations?.find((t) => t.id === id)?.lines ?? {};

const rows = (ed: Ed): Promise<string[]> =>
  ed.page.$$eval('.lang-row', (l) => l.map((e) => (e as HTMLElement).innerText.replaceAll('\n', ' | ').replace(/\s+/g, ' ').trim()));
const tabs = (ed: Ed): Promise<string> =>
  ed.page.$$eval('.lang-tabs button', (l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')).join(', '));
const about = (ed: Ed): Promise<string> => ed.page.$eval('.lang-edit', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
const toasts = (ed: Ed): Promise<string> => ed.page.$$eval('.toast', (l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')).join(' / '));

async function openLanguages(ed: Ed): Promise<void> {
  await ed.page.keyboard.down('Alt');
  await ed.page.keyboard.press('l');
  await ed.page.keyboard.up('Alt');
  await ed.wait('.languages');
}
async function choose(ed: Ed, entry: string, paths: string[]): Promise<void> {
  await ed.click('.lang-bar .menu-box > button');
  const [chooser] = await Promise.all([ed.page.waitForFileChooser({ timeout: 10_000 }), ed.press('.lang-bar .menu button', entry)]);
  await chooser.accept(paths);
}

/** A game in which one person says three things and a script shows a text. */
function talking(): { name: string; data: string }[] {
  const project = structuredClone(EMPTY_2D) as unknown as Record<string, unknown> & { scenes: { entities: object[] }[]; assets?: object[] };
  project.name = 'The well';
  project.variables = [{ id: 'hero', type: 'text', start: 'Zoe' }];
  project.texts = { found: 'You found {n} coins.' };
  project.assets = [...(project.assets ?? []), { id: 'count', kind: 'script', source: 'scripts/count.ts' }];
  project.scenes[0]?.entities.push({ id: 900, name: 'Count', components: { Script: { script: 'count' } } });
  const say = (n: number, text: string): object => ({ type: 'say', id: `hello.${n}`, who: 'mia', text });
  project.story = {
    characters: [{ id: 'mia', name: 'Mia' }],
    dialogues: [{ id: 'hello', passages: [{ id: 'start', steps: [say(1, 'Good evening, {hero}.'), say(2, 'The well is deep.'), say(3, 'See you.')] }] }],
  };
  const script = `import { Behavior, log, texts } from 'retro32';\nexport default class extends Behavior {\n  onStart(): void {\n    log.info(texts.get('found', { n: 3 }));\n  }\n}\n`;
  return [
    { name: 'project.json', data: JSON.stringify(project) },
    { name: 'scripts/count.ts', data: script },
  ];
}

async function withGame(browser: Browser, base: string, files: { name: string; data: string }[], viewport?: Viewport) {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, viewport ? { viewport } : {});
  await ed.wait('.library');
  const dir = mkdtempSync(join(tmpdir(), 'r32-languages-'));
  const path = join(dir, 'game.zip');
  writeFileSync(path, rawZip(files.map((f) => ({ ...f, deflate: true }))));
  const [chooser] = await Promise.all([ed.page.waitForFileChooser({ timeout: 10_000 }), ed.press('button', 'Open a file')]);
  await chooser.accept([path]);
  await ed.wait('.editor .workspace');
  return { context, ed, dir };
}

export async function languages(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed, dir } = await withGame(browser, base, talking());

  // -- by hand --------------------------------------------------------------------------------------------------------
  await openLanguages(ed);
  await ed.page.select('#lang-own', 'en');
  await ed.savedUntil((p) => (p as Languages).language === 'en');
  await ed.page.select('.lang-add', 'fr');
  await ed.savedUntil((p) => (p as Languages).translations?.length === 1);
  await ed.wait('.lang-row');
  const begun = `${await tabs(ed)}: ${(await rows(ed)).join(' / ')}`;
  await ed.page.screenshot({ path: shotPath('languages-new.png') });
  await ed.click('.lang-row');
  await ed.click('#lang-words');
  const french = ['Le puits', 'Mia', 'Bonsoir, {hero}.', 'Le puits est profond.', 'À bientôt.', 'Tu as trouvé {n} pièces.', 'La cour'];
  const asked: string[] = [];
  for (const words of french) {
    await ed.page.waitForFunction(() => (document.activeElement as HTMLTextAreaElement).id === 'lang-words' && document.activeElement?.textContent === '', {
      timeout: 5000,
    });
    asked.push(await ed.page.$eval('.lang-text', (e) => e.textContent ?? ''));
    await ed.page.keyboard.type(words);
    await ed.page.keyboard.down('Control');
    await ed.page.keyboard.press('Enter');
    await ed.page.keyboard.up('Control');
    await sleep(150);
  }
  const filled = await ed.savedUntil((p) => Object.values(linesIn(p)).filter((l) => l.text !== undefined).length === 7);
  report.check(
    A,
    'Alt+L opens it: the language of the game is said, French is added, and the keyboard alone goes from one text to the next until all are done',
    linesIn(filled)['hello.1']?.text === 'Bonsoir, {hero}.' &&
      linesIn(filled)['@text/found']?.text === 'Tu as trouvé {n} pièces.' &&
      linesIn(filled)['@game']?.of === 'The well' &&
      (await tabs(ed)) === 'English, French done',
    `${begun} // ${asked.join(' / ')} // ${await tabs(ed)}`,
  );
  await ed.page.screenshot({ path: shotPath('languages-done.png') });

  // -- the original changes ------------------------------------------------------------------------------------------
  await ed.press('.script-open', 'hello');
  await ed.wait('.story .cm-content');
  await ed.page.focus('.story .cm-content');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('End');
  await ed.page.keyboard.up('Control');
  await ed.page.keyboard.press('ArrowUp');
  await ed.page.keyboard.press('End');
  await ed.page.keyboard.type(' Come soon.');
  await ed.savedUntil((p) => JSON.stringify(p).includes('Come soon.'));
  await openLanguages(ed);
  await ed.wait('.lang-row');
  const left = await rows(ed);
  await ed.click('.lang-row');
  const old = await about(ed);
  await ed.page.screenshot({ path: shotPath('languages-changed.png') });
  await ed.press('.lang-edit button', 'still right');
  const right = await ed.savedUntil((p) => linesIn(p)['hello.3']?.of === 'See you. Come soon.' || linesIn(p)['hello.2']?.of.includes('Come soon.') === true);
  report.check(
    A,
    'a line that says something else now is the only one to do again, with the words it was translated from, and one press says that the translation holds',
    left.length === 1 && old.includes('It was translated from other words') && right !== undefined && (await tabs(ed)) === 'English, French done',
    `${left.join(' / ')} // ${old} // ${await tabs(ed)}`,
  );

  // -- a table for a translator ----------------------------------------------------------------------------------------
  await downloadsTo(browser, context, dir);
  await ed.page.select('.lang-add', 'pt');
  await ed.savedUntil((p) => (p as Languages).translations?.length === 2);
  const before = snapshot(dir);
  await ed.click('.lang-bar .menu-box > button');
  await ed.press('.lang-bar .menu button', 'Save a table for a translator');
  const saved = await newDownload(dir, before);
  const table = readFileSync(saved, 'utf8');
  const lines = table.trimEnd().split('\r\n');
  const separator = lines[0]?.includes(';') ? ';' : ',';
  const answer = lines.map((l) =>
    l.includes('Good evening') ? `${l}"Boa noite, {hero}."` : l.includes('The well is deep') ? `${l}"O poço é ""fundo"", sim"` : l,
  );
  answer.push(['nobody.1', '', '', 'Gone', 'Foi-se'].join(separator));
  const back = join(dir, 'filled.csv');
  writeFileSync(back, `${answer.join('\r\n')}\r\n`);
  await choose(ed, 'Bring in a table', [back]);
  const brought = await ed.savedUntil((p) => linesIn(p, 'pt')['hello.2']?.text !== undefined);
  await ed.waitText('.toast', 'came into');
  const said = await toasts(ed);
  report.check(
    A,
    'a table goes out and comes back filled in: what is in it is in the language, and a row that belongs to nothing is told',
    linesIn(brought, 'pt')['hello.1']?.text === 'Boa noite, {hero}.' &&
      linesIn(brought, 'pt')['hello.2']?.text === 'O poço é "fundo", sim' &&
      said.includes('2 texts of filled.csv came into Portuguese') &&
      said.includes('1 row belongs to no text'),
    `${lines[0]} // ${lines[1]} // ${said} // ${JSON.stringify(linesIn(brought, 'pt'))}`,
  );

  // -- recordings --------------------------------------------------------------------------------------------------------
  await ed.press('.lang-tabs button', 'French');
  const paths = ['hello.1.wav', 'HELLO.2.wav', 'laugh.wav'].map((name, i) => {
    const path = join(dir, name);
    writeFileSync(path, encodeWav([new Float32Array(16_000).map((_, n) => Math.sin(n / (8 + 4 * i)) / 2)], 32_000));
    return path;
  });
  await choose(ed, 'Bring in recordings', paths);
  const heard = await ed.savedUntil((p) => linesIn(p)['hello.2']?.voice !== undefined);
  await ed.waitText('.toast', 'No line is called like');
  const told = await toasts(ed);
  await ed.press('.lang-bar .seg button', 'All');
  await ed.press('.lang-row', 'Good evening');
  await ed.wait('.lang-edit .lang-actions');
  await ed.page.screenshot({ path: shotPath('languages-voices.png') });
  const sounds = ((heard as Languages | undefined)?.assets ?? []).filter((a) => a.group === 'voice');
  report.check(
    A,
    'recordings find their lines by the names of their files, in this language alone, and a file that is called like no line is told',
    sounds.length === 2 &&
      linesIn(heard)['hello.1']?.voice === sounds[0]?.id &&
      linesIn(heard, 'pt')['hello.1']?.voice === undefined &&
      told.includes('2 lines have their recording now') &&
      told.includes('laugh.wav') &&
      (await about(ed)).includes(String(sounds[0]?.id)),
    `${sounds.map((s) => s.id).join()} // ${told} // ${await about(ed)}`,
  );
  await ed.press('.lang-edit button', 'Remove it');
  const less = await ed.savedUntil((p) => ((p as Languages).assets ?? []).filter((a) => a.group === 'voice').length === 1);
  await ed.ctrl('z');
  const again = await ed.savedUntil((p) => ((p as Languages).assets ?? []).filter((a) => a.group === 'voice').length === 2);
  report.check(
    A,
    'a recording that is taken from its line leaves the project too, and Undo brings both back',
    linesIn(less)['hello.1']?.voice === undefined && linesIn(less)['hello.1']?.text === 'Bonsoir, {hero}.' && linesIn(again)['hello.1']?.voice !== undefined,
    JSON.stringify(linesIn(less)['hello.1']),
  );

  // -- played -------------------------------------------------------------------------------------------------------------
  await ed.press('.lang-bar button', 'Play in French');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5);
  const shown = await ed.page.$$eval('.console-list .line-text', (l) => l.map((e) => e.textContent ?? ''));
  await ed.page.screenshot({ path: shotPath('languages-played.png') });
  await ed.press('.topbar button', 'Stop');
  await ed.press('.topbar button', 'Play');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5);
  const usual = await ed.page.$$eval('.console-list .line-text', (l) => l.map((e) => e.textContent ?? ''));
  report.check(
    A,
    '"Play in French" plays the game in French, and the usual Play in its own language',
    shown.some((l) => l === 'Tu as trouvé 3 pièces.') && usual.some((l) => l === 'You found 3 coins.'),
    `${shown.join(' / ')} // ${usual.join(' / ')}`,
  );
  await ed.press('.topbar button', 'Stop');

  // -- found, and kept ----------------------------------------------------------------------------------------------------
  await openLanguages(ed);
  await sleep(300);
  await ed.page.reload({ waitUntil: 'load' });
  await ed.wait('.languages .lang-tabs');
  const kept = await tabs(ed);
  await ed.click('.lang-tabs button');
  const own = await ed.page.$eval('.languages', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
  await ed.page.screenshot({ path: shotPath('languages-own.png') });
  report.check(
    A,
    'the project opens again on the languages; its own language has only what is said, for the recordings',
    kept.startsWith('English, French done, Portuguese 2 of 7') && own.includes('The game is written in') && own.includes('Without a recording 3'),
    `${kept} // ${own}`,
  );
  report.check(A, 'no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

/** A game with 5,000 lines, half of them translated: only what is seen is drawn, and a text is there at once. */
export async function languagesLarge(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const project = { ...structuredClone(EMPTY_2D), language: 'en' } as unknown as Record<string, unknown>;
  const lines: Record<string, object> = {};
  const dialogues = Array.from({ length: 50 }, (_, d) => ({
    id: `talk-${d}`,
    passages: Array.from({ length: 10 }, (_, p) => ({
      id: `p${p}`,
      steps: Array.from({ length: 10 }, (_, s) => {
        const id = `talk-${d}.${p}x${s}`;
        const text = `Line ${s + 1} of part ${p + 1} of talk ${d + 1}, as long as a line in a game usually is.`;
        if (s % 2 === 0) lines[id] = { of: text, text: `Ligne ${s + 1} de la partie ${p + 1} de la conversation ${d + 1}.` };
        return { type: 'say', id, who: 'mia', text };
      }),
    })),
  }));
  project.story = { characters: [{ id: 'mia', name: 'Mia' }], dialogues };
  project.translations = [{ id: 'fr', lines }];
  const { context, ed } = await withGame(browser, base, [{ name: 'project.json', data: JSON.stringify(project) }]);
  const begun = Date.now();
  await openLanguages(ed);
  await ed.wait('.lang-row');
  const opened = Date.now() - begun;
  await ed.press('.lang-bar .seg button', 'All');
  await ed.page.focus('.lang-rows');
  await ed.page.keyboard.press('End');
  await ed.waitText('.lang-edit .lang-text', 'Main');
  await ed.wait('.lang-row.selected');
  const last = await ed.page.$eval('.lang-row.selected', (e) => {
    const [r, v] = [e.getBoundingClientRect(), (e.closest('.lang-rows') as HTMLElement).getBoundingClientRect()];
    return r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
  });
  const drawn = (await rows(ed)).length;
  // From a key to the next picture, twenty times.
  const times = await ed.page.evaluate(async () => {
    const out: number[] = [];
    for (let i = 0; i < 20; i++) {
      const t = performance.now();
      document.querySelector('.lang-rows')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      await new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));
      out.push(performance.now() - t);
    }
    return out.sort((a, b) => a - b);
  });
  await ed.page.focus('.lang-rows');
  await ed.page.keyboard.press('End');
  await ed.waitText('.lang-edit .lang-text', 'Main');
  await ed.page.keyboard.press('Enter');
  await ed.page.keyboard.type('Une cour.');
  const kept = Date.now();
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('Enter');
  await ed.page.keyboard.up('Control');
  await ed
    .until(() => document.querySelector('.lang-tabs button:nth-child(3)')?.textContent?.includes('2501 of 5003') === true, 8000, 'the text to be counted')
    .catch(() => undefined);
  const took = Date.now() - kept;
  await ed.page.screenshot({ path: shotPath('languages-large.png') });
  const all = await ed.page.$$eval('.lang-bar .seg button', (l) => (l.at(-1) as HTMLElement).innerText.replace(/\s+/g, ' '));
  report.check(
    A,
    'with 5,000 lines only the rows in sight are drawn, and the last one is brought into sight when it is chosen',
    /^All 500\d$/.test(all) && drawn < 80 && last,
    `${all}, ${drawn} drawn${last ? '' : ', not in sight'}`,
  );
  report.check(
    A,
    'with 5,000 lines it opens within two seconds, a step takes less than a tenth of a second, and a text is kept within a second, on this machine',
    opened < 2000 && (times[10] ?? 999) < 100 && took < 1000,
    `opened in ${opened} ms; a step takes ${Math.round(times[10] ?? 0)} ms in the middle and ${Math.round(times[19] ?? 0)} ms at most; a text is kept in ${took} ms; ${await tabs(ed)}`,
  );
  report.check(A, 'with 5,000 lines: no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

export async function languagesOnPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await withGame(browser, base, talking(), PHONE);
  await ed.press('.tabs button', 'Story');
  await ed.press('.strip button', 'Dialogues');
  await ed.press('.toolbar button', 'Languages');
  await ed.until(() => document.querySelector('.panel.list') === null, 4000, 'the list to make way for the languages');
  await ed.wait('.lang-add');
  await ed.page.select('.lang-add', 'fr');
  await ed.wait('.lang-row');
  await ed.page.tap('.lang-row:nth-child(3)');
  await ed.wait('#lang-words');
  await ed.page.tap('#lang-words');
  await ed.page.keyboard.type('Bonsoir, {hero}.');
  await ed.press('.lang-edit button', 'Next');
  const kept = await ed.savedUntil((p) => linesIn(p)['hello.1']?.text !== undefined);
  await sleep(200);
  await ed.page.screenshot({ path: shotPath('languages-phone.png') });
  const wide = await ed.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const small = await ed.page.$$eval('.languages :is(button, select, input, textarea, .lang-row)', (l) =>
    l
      .map((e) => ({ r: e.getBoundingClientRect(), t: e.id || e.textContent || '' }))
      .filter(({ r }) => r.height < 44 || r.width < 44 || r.right > innerWidth || r.left < 0)
      .map(({ t, r }) => `${t} ${Math.round(r.width)}x${Math.round(r.height)}`),
  );
  const visible = await ed.page.$eval('.lang-rows', (e) => e.getBoundingClientRect().height);
  report.check(
    A,
    'on a phone a text is translated with taps, the list stays in sight beside the field, and every control fits a finger',
    wide && small.length === 0 && kept !== undefined && visible >= 96,
    `the list is ${Math.round(visible)} px high ${small.join(' / ')}`,
  );
  report.check(A, 'on a phone: no errors on the page', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}
