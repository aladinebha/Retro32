/**
 * Checks of code that several scripts share, in a real browser (part of the `script` group of `editor-check.ts`): headless Chrome, the real build, the real
 * compiler and the real engine. A scripted person makes a script for others, uses a function of it in a second one with the help of the suggestions, plays,
 * breaks the shared one and finds out what that breaks, and cannot delete it by accident. `codeKit` is how these checks work with the code editor.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'puppeteer-core';
import { playedUntil } from './editor-check-templates.ts';
import { EMPTY_2D, rawZip } from './editor-check-zip.ts';
import { type Ed, openEditor, type Report, shotPath, sleep, waitFor } from './editor-kit.ts';

const A = 'shared code';

/** What the script checks read and do in the code editor, for a page. */
export function codeKit(ed: Ed) {
  const status = (): Promise<string> => ed.page.$eval('.code-status', (e) => (e as HTMLElement).innerText).catch(() => '');
  const waitStatus = (re: RegExp, ms = 20_000): Promise<string> => waitFor(status, (v) => re.test(v), ms, `the script's status to match ${re}`);
  /**
   * How many of a kind of thing the code editor draws, once it has drawn what it is going to: the status line is the page's own and shows the new
   * problem count a moment before CodeMirror has put its markers in the gutter (its gutters are drawn in the view's next measure). Gives the last
   * count it saw after three seconds, so that a row that is wrong fails with the number and does not stop the group.
   */
  const drawn = async (selector: string, want: (n: number) => boolean): Promise<number> => {
    const end = Date.now() + 3000;
    let n = await ed.page.$$eval(selector, (m) => m.length);
    while (!want(n) && Date.now() < end) {
      await sleep(50);
      n = await ed.page.$$eval(selector, (m) => m.length);
    }
    return n;
  };
  /** The text of the code editor, line by line as CodeMirror draws it (innerText would add a line break for every empty line). */
  const doc = (): Promise<string> => ed.page.$$eval('.cm-content .cm-line', (l) => l.map((x) => x.textContent ?? '').join('\n'));
  /** The text of the cursor's line before the cursor (so "where is the cursor" does not depend on how CodeMirror splits the line into pieces). */
  const caretBefore = (): Promise<string> =>
    ed.page.evaluate(() => {
      const sel = document.getSelection();
      const line = sel?.anchorNode?.parentElement?.closest('.cm-line');
      if (!sel?.anchorNode || !line) return '(no cursor in the text)';
      const r = document.createRange();
      r.setStart(line, 0);
      r.setEnd(sel.anchorNode, sel.anchorOffset);
      return r.toString();
    });
  const activeLine = (): Promise<string> => ed.page.$eval('.cm-activeLine', (e) => (e as HTMLElement).innerText).catch(() => '');
  const type = async (text: string): Promise<void> => {
    await ed.page.keyboard.type(text);
  };
  const key = async (k: Parameters<Ed['page']['keyboard']['press']>[0], mods: ('Control' | 'Shift')[] = []): Promise<void> => {
    for (const m of mods) await ed.page.keyboard.down(m);
    await ed.page.keyboard.press(k);
    for (const m of [...mods].reverse()) await ed.page.keyboard.up(m);
  };
  const focusInText = (): Promise<boolean> => ed.page.evaluate(() => document.activeElement?.closest('.cm-editor') != null);
  return { status, waitStatus, drawn, doc, caretBefore, activeLine, type, key, focusInText };
}

const SCENE_SCRIPT = `import { Behavior, log } from 'retro32';

export default class Hero extends Behavior {
  onStart(): void {
    log.info('ready');
  }
}
`;

/** A game with one thing that runs a script. */
function withHero(): { name: string; data: string }[] {
  const project = structuredClone(EMPTY_2D) as unknown as { name: string; scenes: { entities: object[] }[]; assets?: object[] };
  project.name = 'Two scripts';
  project.assets = [...(project.assets ?? []), { id: 'hero-script', kind: 'script', source: 'scripts/hero.ts' }];
  project.scenes[0]?.entities.push({ id: 900, name: 'Hero', components: { Transform2D: {}, Script: { script: 'hero-script' } } });
  return [
    { name: 'project.json', data: JSON.stringify(project) },
    { name: 'scripts/hero.ts', data: SCENE_SCRIPT },
  ];
}

export async function sharedCode(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const path = join(mkdtempSync(join(tmpdir(), 'r32-shared-')), 'game.zip');
  writeFileSync(path, rawZip(withHero().map((f) => ({ ...f, deflate: true }))));
  const [chooser] = await Promise.all([ed.page.waitForFileChooser({ timeout: 10_000 }), ed.press('button', 'Open a file')]);
  await chooser.accept([path]);
  await ed.wait('.editor .workspace');
  const { status, waitStatus, doc, activeLine, caretBefore, type, key } = codeKit(ed);
  const list = (): Promise<string[]> => ed.page.$$eval('.script-list li', (l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
  const heardNow = (): Promise<string[]> => ed.page.$$eval('.console .line', (l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')));
  /** Puts the cursor in front of a line that begins with these words. */
  const goTo = async (line: string): Promise<void> => {
    const n = (await doc()).split('\n').findIndex((l) => l.trimStart().startsWith(line));
    if (n < 0) throw new Error(`there is no line "${line}"`);
    const at = await ed.page.$$eval(
      '.cm-content .cm-line',
      (l, i) => {
        l[i]?.scrollIntoView({ block: 'nearest' });
        const r = l[i]?.getBoundingClientRect();
        return { x: (r?.left ?? 0) + 8, y: (r?.top ?? 0) + 8 };
      },
      n,
    );
    await ed.page.mouse.click(at.x, at.y);
    await key('Home');
  };
  const stop = async (): Promise<void> => {
    await ed.press('.topbar button', 'Stop');
    await ed.until(() => document.querySelector('.play') === null, 5000, 'the game screen to go');
  };

  // -- making one -----------------------------------------------------------------------------------------------------
  await ed.place('code');
  await ed.press('.toolbar button', 'Shared');
  await ed.wait('.dialog');
  const asks = await ed.page.$eval('.dialog h2', (e) => e.textContent);
  await ed.type('.dialog input[type=text]', 'Rules');
  await ed.wait('.code .cm-content', 20_000);
  await waitFor(doc, (t) => t.includes('export function distance'), 8000, 'the new script');
  await waitStatus(/No problems/);
  const made = await list();
  const project = await ed.savedUntil(() => true);
  report.check(
    A,
    '"Shared code" asks for a name and makes a script for other scripts: it compiles as it is, the list says what it is for, and it is no asset, so no thing of the game can be given it',
    asks === 'Code for several scripts' &&
      made[1] === 'rules 13 lines · for other scripts, not used yet' &&
      (await doc()).includes('export function distance') &&
      !JSON.stringify(project).includes('scripts/rules.ts') &&
      (await ed.find('.script-list button', 'Make asset')) === undefined,
    `${asks}: ${made.join(' / ')}`,
  );

  // -- using it -------------------------------------------------------------------------------------------------------
  await ed.press('.script-open', 'hero');
  await waitFor(doc, (t) => t.includes('class Hero'), 8000, 'the script of the hero');
  await waitStatus(/No problems/);
  await goTo("log.info('ready')");
  await key('End');
  await key('Enter');
  await type("log.info('far: ' + String(dis");
  await ed.page.waitForSelector('.cm-tooltip-autocomplete li', { timeout: 8000 });
  const offered = await ed.page.$$eval('.cm-tooltip-autocomplete li', (l) => l.map((e) => (e.textContent ?? '').trim()));
  await ed.page.screenshot({ path: shotPath('shared-code-names.png') });
  await sleep(150);
  await key('Enter');
  await type('({ x: 0, y: 0 }, { x: 3, y: 4 })));');
  const text = await doc();
  const right = await waitStatus(/No problems|problem/);
  report.check(
    A,
    'while the person types, the names of the other script are offered with where they are from, and choosing one writes the import as well; the script has no problem',
    offered.some((o) => o.startsWith('distance') && o.endsWith('./rules')) &&
      text.split('\n')[1] === "import { distance } from './rules';" &&
      text.includes("log.info('far: ' + String(distance({ x: 0, y: 0 }, { x: 3, y: 4 })));") &&
      right === 'No problems',
    `offered: ${offered.join(' | ').slice(0, 160)}; line 2: ${text.split('\n')[1]}; ${right}`,
  );
  await goTo('import { distance }');
  await key('End');
  await key('Enter');
  await type("import './");
  await ed.page.waitForSelector('.cm-tooltip-autocomplete li', { timeout: 8000 });
  const files = await ed.page.$$eval('.cm-tooltip-autocomplete li', (l) => l.map((e) => (e.textContent ?? '').trim()));
  await key('Escape');
  await key('End');
  await key('Home', ['Shift']);
  await key('Backspace');
  await key('Backspace');
  await waitStatus(/No problems/);
  report.check(
    A,
    'where an import says from which file, the other scripts are offered',
    files.join() === './rules' && (await doc()).startsWith("import { Behavior, log } from 'retro32';\nimport { distance } from './rules';\n\nexport"),
    `offered: ${files.join(' | ')}`,
  );

  await ed.press('.topbar button', 'Play');
  await playedUntil(ed, (s) => s.phase === 'running', 30_000);
  const heard = await waitFor(heardNow, (l) => l.some((x) => x.includes('far: 5')), 10_000, 'the line of the script').catch(heardNow);
  report.check(
    A,
    'the game runs with it: the function of the other script says 5',
    heard.some((l) => l.includes('far: 5')),
    heard.join(' | ').slice(0, 160),
  );
  await stop();

  // -- breaking it ----------------------------------------------------------------------------------------------------
  await ed.place('code');
  const used = (await list())[1];
  await ed.press('.script-open', 'rules');
  await waitFor(doc, (t) => t.includes('export const NEAR'), 8000, 'the shared script');
  await waitStatus(/No problems/);
  await goTo('export function distance');
  for (let i = 0; i < 'export function '.length; i++) await key('ArrowRight');
  await key('Delete', ['Control']);
  await type('howFar');
  const broken = await waitStatus(/problem in/);
  const row = await ed.page.$eval('.problems li button', (b) => (b as HTMLElement).innerText.replace(/\s+/g, ' '));
  await ed.page.screenshot({ path: shotPath('shared-code-broken.png') });
  await ed.click('.problems li button');
  await waitFor(doc, (t) => t.includes('class Hero'), 8000, 'the script that is broken now');
  const caret = await waitFor(caretBefore, (t) => t === 'import { ', 8000, 'the cursor to be on the name').catch(caretBefore);
  report.check(
    A,
    'giving the function another name says at once which script that breaks, although it is not open, and a press on it goes to the place',
    used === 'rules 13 lines · used by the script hero' &&
      broken === '1 problem in scripts that use it' &&
      /^hero 2:10 .*distance.* TS2305$/.test(row) &&
      caret === 'import { ',
    `${used}; ${broken}; ${row}; the cursor is after "${caret}" on "${await activeLine()}"`,
  );
  await ed.page.click('.topbar button[aria-label^="Undo"]');
  await waitStatus(/No problems/);

  // -- an error while the game runs -----------------------------------------------------------------------------------
  await ed.press('.script-open', 'rules');
  await waitFor(doc, (t) => t.includes('export function distance'), 8000, 'the shared script');
  await goTo('const [x, y]');
  await type("throw new Error('no way there');");
  await key('Enter');
  await ed.press('.topbar button', 'Play');
  const errors = (): Promise<string[]> => ed.page.$$eval('.console .line.error', (l) => l.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')));
  const thrown = await waitFor(errors, (l) => l.some((x) => x.includes('no way there')), 30_000, 'the error').catch(errors);
  await ed.press('.console .line.error button', 'scripts/rules.ts');
  await ed.wait('.code .cm-content');
  await waitFor(activeLine, (l) => l.includes('no way there'), 8000, 'the cursor to be on the line').catch(() => undefined);
  report.check(
    A,
    'an error in the shared script while the game runs names that script, its line, and who called it, and a press on it opens the place',
    thrown.some((l) => l.includes('scripts/rules.ts:11:') && l.includes('onStart') && l.includes('scripts/hero.ts:7:')) &&
      (await activeLine()).includes("throw new Error('no way there')"),
    thrown.join(' | ').slice(0, 260),
  );
  await stop().catch(() => undefined);

  // -- deleting -------------------------------------------------------------------------------------------------------
  await ed.place('code');
  await ed.page.click('button[aria-label="Delete rules"]');
  await ed.wait('.toast.error');
  const said = await ed.page.$$eval('.toast.error', (l) => l.map((e) => (e as HTMLElement).innerText).join(' / '));
  report.check(
    A,
    'it cannot be deleted while a script takes something from it, and the message says which',
    said.includes('hero uses code of rules. Change that first, then delete it.') && (await list()).length === 2,
    said.replace(/\s+/g, ' '),
  );

  const violations = await ed.violations();
  report.check(
    A,
    'nothing went wrong in the page',
    violations.length === 0 && ed.problems.filter((p) => !p.includes('no way there')).length === 0,
    `${violations.length} policy violations; ${clean(ed)}; ${await status()}`,
  );
  await context.close();
}
