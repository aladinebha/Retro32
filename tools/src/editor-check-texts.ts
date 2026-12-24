/**
 * Checks of texts and of games that are tapped, in a real browser (the `texts` group of `editor-check.ts`): headless Chrome, the real build, the real
 * engine. A scripted person adds a text, types in it, moves it with the mouse, changes the letters, switches the pointer on, and plays a game with a
 * button on the screen: with the mouse, and on a phone-sized screen with a finger.
 */
import type { Browser } from 'puppeteer-core';
import { componentOf, type Ed, entityNamed, openNew2D, PHONE, type Pixels, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'texts and taps';

interface TextJson {
  atlas?: string;
  text?: string;
  align?: string;
  space?: string;
}
const textOf = (p: SavedProject | undefined, name = 'Text'): TextJson | undefined => componentOf(p, name, 'Text2D') as TextJson | undefined;
const placeOf = (p: SavedProject | undefined, name = 'Text'): number[] | undefined =>
  (componentOf(p, name, 'Transform2D') as { position?: number[] } | undefined)?.position;
type Settings = SavedProject & { settings?: { input?: { pointer?: boolean; actions?: Record<string, { pointer?: boolean; keys?: string[] }> } } };
type Assets = SavedProject & { assets?: { id: string; source: string; font?: { chars: string; spacing?: number } }[] };

/** How many almost white pixels a part of the screen has. */
function white(p: Pixels, x: number, y: number, w: number, h: number): number {
  let n = 0;
  for (let j = Math.round(y); j < y + h; j++) for (let i = Math.round(x); i < x + w; i++) if (p.at(i, j).every((c) => c > 235)) n++;
  return n;
}

/** Counts the white pixels of the viewport around a place in the game's picture, `w` by `h` game pixels large. */
async function whiteAround(ed: Ed, [cx, cy]: readonly [number, number], w: number, h: number): Promise<number> {
  await ed.frames(4);
  const a = await ed.vpPoint(cx - w / 2, cy - h / 2);
  const b = await ed.vpPoint(cx + w / 2, cy + h / 2);
  return white(await ed.pixels(), a.x, a.y, b.x - a.x, b.y - a.y);
}

const addText = async (ed: Ed): Promise<void> => {
  await ed.addThing('Text');
  await ed.wait('[id="f-Text2D.text"]');
};
const selected = (ed: Ed): Promise<string> => ed.page.$eval('#entity-name', (e) => (e as HTMLInputElement).value).catch(() => '');

export async function texts(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew2D(browser, base);
  const middle = [160, 112] as const;
  const before = await whiteAround(ed, middle, 60, 20);
  await addText(ed);
  const made = (await ed.savedUntil((p) => textOf(p) !== undefined)) as Assets | undefined;
  // The letters are a picture that is fetched when the first text needs it.
  const asked = Date.now();
  let shown = await whiteAround(ed, middle, 60, 20);
  while (shown === 0 && Date.now() - asked < 2000) shown = await whiteAround(ed, middle, 60, 20);
  const after = Date.now() - asked;
  report.check(
    A,
    'Add, Text puts a word in the middle of the picture, brings the engine’s own letters along, and selects it: the word is seen in the scene at once',
    textOf(made)?.text === 'Text' &&
      textOf(made)?.space === 'screen' &&
      made?.assets?.some((a) => a.source === 'builtin:letters' && (a.font?.chars.length ?? 0) > 200) === true &&
      (await selected(ed)) === 'Text' &&
      before === 0 &&
      shown > 40,
    `${JSON.stringify(textOf(made))}; almost white pixels in the middle: ${before} before, ${shown} after, seen ${after} ms after the project was saved`,
  );

  // -- words ----------------------------------------------------------------------------------------------------
  const box = '[id="f-Text2D.text"]';
  await ed.click(box);
  await ed.page.$eval(box, (e) => (e as HTMLTextAreaElement).select());
  await ed.page.keyboard.type('Press');
  await ed.page.keyboard.press('Enter');
  await ed.page.keyboard.type('start, Ł');
  const waiting = textOf(await ed.saved())?.text;
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('Enter');
  await ed.page.keyboard.up('Control');
  const typed = textOf(await ed.savedUntil((p) => textOf(p)?.text !== 'Text'))?.text;
  const lines = await whiteAround(ed, middle, 80, 40);
  await ed.page.screenshot({ path: shotPath('texts-typed.png') });
  await ed.page.focus('.vp-area');
  await ed.ctrl('z');
  const back = textOf(await ed.savedUntil((p) => textOf(p)?.text === 'Text'))?.text;
  report.check(
    A,
    'the words are typed in a box of several lines: Enter makes a new line, Ctrl and Enter (or leaving the box) takes them, and it is one change to undo',
    waiting === 'Text' && typed === 'Press\nstart, Ł' && lines > shown * 2 && back === 'Text',
    `while typing: ${JSON.stringify(waiting)}; then ${JSON.stringify(typed)} (${lines} almost white pixels); after undo ${JSON.stringify(back)}`,
  );

  // -- picking and moving -----------------------------------------------------------------------------------------
  await ed.page.keyboard.press('Escape');
  await ed.until(() => document.querySelector('#entity-name') === null, 5000, 'nothing to be selected');
  const beside = await ed.vpPoint(160, 140);
  await ed.page.mouse.click(beside.x, beside.y);
  await ed.frames(3);
  const nothing = await selected(ed);
  const at = await ed.vpPoint(152, 113);
  await ed.page.mouse.click(at.x, at.y);
  await ed.wait('#entity-name');
  const picked = await selected(ed);
  const g = await ed.vp();
  await ed.page.mouse.move(at.x, at.y);
  await ed.page.mouse.down();
  await ed.page.mouse.move(at.x - 64 * g.zoom, at.y - 48 * g.zoom, { steps: 6 });
  await ed.page.mouse.up();
  const moved = placeOf(await ed.savedUntil((p) => (placeOf(p)?.[0] ?? 160) < 150));
  const [left, stays] = [await whiteAround(ed, [moved?.[0] ?? 0, moved?.[1] ?? 0], 60, 20), await whiteAround(ed, middle, 60, 20)];
  report.check(
    A,
    'a text is picked where its letters are, not beside them, and dragged like a sprite; its picture goes along',
    nothing === '' && picked === 'Text' && Math.abs((moved?.[0] ?? 0) - 96) <= 8 && Math.abs((moved?.[1] ?? 0) - 64) <= 8 && left > 40 && stays === 0,
    `a click 28 pixels below selects ${JSON.stringify(nothing)}, one on the word ${JSON.stringify(picked)}; moved from 160, 112 to ${moved}; white there ${left}, in the middle ${stays}`,
  );

  // -- the letters ------------------------------------------------------------------------------------------------
  await ed.assets();
  await ed.wait('.asset-list > li[data-asset="letters"]');
  if ((await ed.page.$('.asset-detail')) === null) await ed.click('.asset-list > li[data-asset="letters"] .asset-open');
  await ed.press('.asset-detail button', 'Edit frames');
  await ed.wait('.sheet-editor .letters');
  const letters = await ed.page.$eval('.letters', (d) => ({
    open: (d as HTMLDetailsElement).open,
    chars: (d.querySelector('#sheet-chars') as HTMLTextAreaElement).value,
  }));
  await ed.page.$eval('#sheet-letter-gap', (e) => e.scrollIntoView({ block: 'center' }));
  await ed.click('#sheet-letter-gap');
  await ed.page.$eval('#sheet-letter-gap', (e) => (e as HTMLInputElement).select());
  await ed.page.keyboard.type('4');
  await ed.page.keyboard.press('Enter');
  const wide = (await ed.savedUntil((p) => (p as Assets).assets?.[0]?.font?.spacing === 4)) as Assets | undefined;
  await ed.press('.letters button', 'Not for texts');
  await ed.wait('.toast.error');
  const refused = await ed.page.$eval('.toast.error', (e) => (e as HTMLElement).innerText);
  await ed.page.screenshot({ path: shotPath('texts-letters.png') });
  report.check(
    A,
    'the sprite editor says which characters the frames of a sheet show, changes the room between them, and does not take them from a sheet that a text is written with',
    letters.open &&
      letters.chars.startsWith(' !"#') &&
      letters.chars.includes('ł') &&
      wide?.assets?.[0]?.font?.spacing === 4 &&
      /keeps its letters while a text is written with it: entity \d+ "Text"/.test(refused),
    `${[...letters.chars].length} characters; spacing ${wide?.assets?.[0]?.font?.spacing}; "Not for texts" says: ${refused.replaceAll('\n', ' ').slice(0, 160)}`,
  );
  await ed.place('scene');
  await ed.wait('.vp-area');

  // -- the controls -------------------------------------------------------------------------------------------------
  await ed.page.focus('.vp-area');
  await ed.page.keyboard.press('Escape');
  await ed.wait('#p-settings-title');
  if ((await ed.page.$('.controls')) === null) await ed.click('#p-settings-title');
  await ed.wait('.controls');
  await ed.page.$eval('.controls', (e) => e.scrollIntoView({ block: 'center' }));
  await ed.press('.controls label', 'Played with the mouse and fingers');
  const on = (await ed.savedUntil((p) => (p as Settings).settings?.input?.pointer === true)) as Settings | undefined;
  await ed.press('.controls label', 'A tap is jump too');
  const jump = (await ed.savedUntil((p) => (p as Settings).settings?.input?.actions?.jump?.pointer === true)) as Settings | undefined;
  await ed.press('.controls summary', 'All controls as JSON');
  await ed.page.screenshot({ path: shotPath('texts-controls.png') });
  const json = '.controls textarea.json';
  const text = await ed.page.$eval(json, (e) => (e as HTMLTextAreaElement).value);
  const without = JSON.parse(text) as { actions: Record<string, unknown> };
  delete without.actions.pause;
  await ed.page.$eval(json, (e) => (e as HTMLTextAreaElement).select());
  await ed.page.keyboard.sendCharacter(JSON.stringify(without));
  await ed.page.$eval(json, (e) => (e as HTMLTextAreaElement).blur());
  const less = (await ed.savedUntil((p) => (p as Settings).settings?.input?.actions?.pause === undefined)) as Settings | undefined;
  const actions = less?.settings?.input?.actions ?? {};
  report.check(
    A,
    'the game’s controls are switches: played with the mouse and fingers, and a tap that is a button too; what is taken out of their JSON is gone from the project',
    on?.settings?.input?.pointer === true &&
      jump?.settings?.input?.actions?.jump?.keys?.includes('Space') === true &&
      actions.pause === undefined &&
      actions.jump?.pointer === true &&
      Object.keys(actions).length === Object.keys(jump?.settings?.input?.actions ?? {}).length - 1,
    `pointer ${on?.settings?.input?.pointer}; jump ${JSON.stringify(jump?.settings?.input?.actions?.jump)}; buttons left: ${Object.keys(actions).join(', ')}`,
  );
  report.check(A, 'no errors on the page', ed.problems.length === 0, clean(ed));
  await context.close();
}

/** A game with a button on the screen that counts, and tells whether the pointer is on it. */
const SCRIPT = `import { Behavior, input, vars } from 'retro32';

export default class Button extends Behavior {
  onStart(): void {
    vars.set('taps', 0);
    vars.set('jumps', 0);
    vars.set('there', false);
  }
  onUpdate(): void {
    const { pointer } = input;
    const there = pointer.over(this.entity);
    vars.set('there', there);
    if (there && pointer.pressed) vars.set('taps', Number(vars.get('taps')) + 1);
    if (input.pressed('jump')) vars.set('jumps', Number(vars.get('jumps')) + 1);
  }
}
`;

interface Stage {
  phase: string;
  tick: number;
  vars: { taps: number | undefined; jumps: number | undefined; there: boolean | undefined };
}
const stage = (ed: Ed): Promise<Stage> =>
  ed.page.$eval('.play-stage', (e) => {
    const d = (e as HTMLElement).dataset;
    // The game's variables are part of its status.
    const { taps, jumps, there } = JSON.parse(d.status || '{}') as Stage['vars'];
    return { phase: d.phase ?? '', tick: Number(d.tick || -1), vars: { taps, jumps, there } };
  });

async function until(ed: Ed, ok: (s: Stage) => boolean, timeout = 10_000): Promise<Stage> {
  const end = Date.now() + timeout;
  let last = await stage(ed);
  while (!ok(last) && Date.now() < end) {
    await sleep(60);
    last = await stage(ed);
  }
  return last;
}

/** Plays the game with the button, with the mouse and then with a finger. */
export async function tapped(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  for (const phone of [false, true]) {
    const { context, ed } = await openNew2D(browser, base, phone ? PHONE : undefined);
    if (phone) {
      await ed.list();
      await ed.wait('.sheet');
    }
    await addTextAnywhere(ed);
    const project = (await ed.savedUntil((p) => textOf(p) !== undefined)) as SavedProject & Record<string, unknown>;
    // What the person would do next by hand is written into the stored project here: the words, a second text, a script and the pointer.
    const button = entityNamed(project, 'Text') as unknown as { components: Record<string, unknown> };
    button.components.Text2D = { ...textOf(project), text: 'TAP ME' };
    button.components.Transform2D = { position: [160, 60], scale: [2, 2] };
    button.components.Script = { script: 'button' };
    const count = { id: 90, name: 'Count', components: { Transform2D: { position: [160, 120] }, Text2D: { ...textOf(project), text: 'Taps: {taps:2}' } } };
    (project.scenes[0] as unknown as { entities: unknown[] }).entities.push(count);
    (project.assets as unknown[]).push({ id: 'button', kind: 'script', source: 'scripts/button.ts' });
    project.variables = [
      { id: 'taps', type: 'int' },
      { id: 'jumps', type: 'int' },
      { id: 'there', type: 'bool' },
    ];
    const settings = project.settings as Record<string, unknown>;
    settings.input = { pointer: true, actions: { jump: { keys: ['Space'], pointer: true } } };
    await ed.writeFile('scripts/button.ts', SCRIPT);
    await ed.writeFile('project.json', `${JSON.stringify(project, null, 2)}\n`);
    await ed.page.reload({ waitUntil: 'load' });
    await ed.wait('.editor .workspace');
    await ed.press(phone ? '.tabs button' : '.topbar button', 'Play');
    await until(ed, (s) => s.phase === 'running' && s.tick > 10, 30_000);
    const frame = ed.page.frames().find((f) => !f.detached && f.url().includes('/run.html'));
    const inside = await ed.page.$eval('iframe.play-frame', (f) => {
      const r = f.getBoundingClientRect();
      return { x: r.left, y: r.top };
    });
    const canvas = await frame?.evaluate(() => {
      const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth - a.clientWidth)[0] as HTMLCanvasElement;
      const r = c.getBoundingClientRect();
      const controls = [...document.querySelectorAll('[class*="stick"], [class*="touch"] button, .controls button')].filter(
        (e) => (e as HTMLElement).getBoundingClientRect().width > 0,
      ).length;
      return { x: r.left, y: r.top, w: r.width, h: r.height, controls };
    });
    if (!canvas) throw new Error('the game has no picture');
    // The picture is 320 by 224 on a 4:3 screen, as large as whole pixels allow; the words show where it is, so the middle of the canvas is the middle of it.
    const picture = await ed.pixels({ x: inside.x + canvas.x, y: inside.y + canvas.y, width: canvas.w, height: canvas.h });
    const k = picture.width / canvas.w;
    let [minX, maxX, minY, maxY] = [picture.width, 0, picture.height, 0];
    for (let y = 0; y < picture.height / 2; y++)
      for (let x = 0; x < picture.width; x++)
        if (picture.at(x, y).every((c) => c > 235)) [minX, maxX, minY, maxY] = [Math.min(minX, x), Math.max(maxX, x), Math.min(minY, y), Math.max(maxY, y)];
    const on = { x: inside.x + canvas.x + (minX + maxX) / 2 / k, y: inside.y + canvas.y + (minY + maxY) / 2 / k };
    const off = { x: on.x, y: inside.y + canvas.y + canvas.h * 0.75 };
    const tap = async (p: { x: number; y: number }): Promise<void> => (phone ? ed.page.touchscreen.tap(p.x, p.y) : ed.page.mouse.click(p.x, p.y));
    const start = await stage(ed);
    if (!phone) await ed.page.mouse.move(on.x, on.y);
    const hover = await until(ed, (s) => s.vars.there === true, phone ? 300 : 5000);
    await tap(on);
    const one = await until(ed, (s) => (s.vars.taps ?? 0) >= 1, 5000);
    await tap(off);
    const beside = await until(ed, (s) => (s.vars.jumps ?? 0) >= 2, 5000);
    await tap(on);
    const two = await until(ed, (s) => (s.vars.taps ?? 0) >= 2, 5000);
    await ed.page.screenshot({ path: shotPath(`texts-tapped-${phone ? 'finger' : 'mouse'}.png`) });
    report.check(
      A,
      phone
        ? 'on a phone-sized screen a finger presses the button in the game, a tap beside it does not, and every tap is a jump too; no stick or buttons lie over the picture'
        : 'in Play the mouse presses the button in the game, a click beside it does not, and every click is a jump too; the game knows that the mouse is there before it clicks',
      start.vars.taps === 0 &&
        one.vars.taps === 1 &&
        beside.vars.taps === 1 &&
        beside.vars.jumps === 2 &&
        two.vars.taps === 2 &&
        two.vars.jumps === 3 &&
        (phone ? hover.vars.there === false && canvas.controls === 0 : hover.vars.there === true),
      `taps/jumps: ${[start, one, beside, two].map(({ vars }) => `${vars.taps}/${vars.jumps}`).join(', ')}; hover ${hover.vars.there}; controls over the picture ${canvas.controls}; words at ${minX}-${maxX}, ${minY}-${maxY} of ${picture.width} x ${picture.height}`,
    );
    report.check(A, `no errors on the page (${phone ? 'finger' : 'mouse'})`, ed.problems.length === 0, clean(ed));
    await context.close();
  }
}

async function addTextAnywhere(ed: Ed): Promise<void> {
  await ed.addThing('Text');
}
