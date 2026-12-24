/** Several things at once, and prefabs (the `several` group of `editor-check.ts`). */
import type { Browser } from 'puppeteer-core';
import { type Ed, entityNamed, openEditor, openNew2D, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'several things';

type Prefabs = { prefabs?: { id: string; name: string; components: Record<string, Record<string, unknown>> }[] };
const chosen = (ed: Ed): Promise<string[]> => ed.page.$$eval('.tree .selected .name', (l) => l.map((e) => e.textContent ?? ''));
const placeOf = (p: SavedProject | undefined, name: string): number[] =>
  (entityNamed(p, name)?.components.Transform2D as { position?: number[] } | undefined)?.position ?? [0, 0];
const names = (p: SavedProject | undefined): string[] => p?.scenes[0]?.entities.map((e) => e.name) ?? [];

async function withKey(ed: Ed, key: 'Control' | 'Shift', act: () => Promise<unknown>): Promise<void> {
  await ed.page.keyboard.down(key);
  await act();
  await ed.page.keyboard.up(key);
  await ed.frames(3);
}

async function drag(ed: Ed, a: { x: number; y: number }, b: { x: number; y: number }): Promise<void> {
  await ed.page.mouse.move(a.x, a.y);
  await ed.page.mouse.down();
  await ed.page.mouse.move(b.x, b.y, { steps: 8 });
  await ed.page.mouse.up();
  await ed.frames(3);
}

export async function several(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const { context, ed } = await openNew2D(browser, base);
  // Three words at places that are easy to say.
  for (const [i, x] of [60, 160, 260].entries()) {
    await ed.addThing('Text');
    await ed.wait('#entity-name');
    await ed.type('#entity-name', `Word ${i + 1}`);
    await ed.type('input[aria-label="Position x"]', String(x));
    await ed.type('input[aria-label="Position y"]', '60');
  }
  await ed.savedUntil((p) => placeOf(p, 'Word 3').join() === '260,60');

  // -- choosing --
  await ed.pickThing('Word 1');
  await withKey(ed, 'Shift', () => ed.pickThing('Word 3'));
  const range = await chosen(ed);
  await ed.pickThing('Word 1');
  await withKey(ed, 'Control', () => ed.pickThing('Word 3'));
  const two = await chosen(ed);
  await drag(ed, await ed.vpPoint(20, 30), await ed.vpPoint(200, 100));
  const framed = await chosen(ed);
  const shot = shotPath('several-chosen.png');
  await ed.page.screenshot({ path: shot });
  report.check(
    A,
    'several things are chosen: a range with Shift, one more with Ctrl, and those inside a frame drawn in the scene',
    range.join() === 'Word 1,Word 2,Word 3' && two.join() === 'Word 1,Word 3' && framed.join() === 'Word 1,Word 2',
    `Shift: ${range.join(', ')}; Ctrl: ${two.join(', ')}; frame: ${framed.join(', ')}`,
  );

  // -- moving them together: one change --
  const from = await ed.vpPoint(60, 60);
  const { zoom } = await ed.vp();
  await drag(ed, from, { x: from.x + 40 * zoom, y: from.y + 50 * zoom });
  const moved = await ed.savedUntil((p) => placeOf(p, 'Word 1').join() !== '60,60');
  const after = ['Word 1', 'Word 2', 'Word 3'].map((n) => placeOf(moved, n).join());
  await ed.ctrl('z');
  const undone = await ed.savedUntil((p) => placeOf(p, 'Word 1').join() === '60,60');
  const [m1, m2] = [placeOf(moved, 'Word 1'), placeOf(moved, 'Word 2')] as [number[], number[]];
  const [dx, dy] = [(m1[0] as number) - 60, (m1[1] as number) - 60];
  report.check(
    A,
    'dragging one of two chosen things moves both by the same distance, the third stays, and one undo takes it back',
    Math.abs(dx - 40) <= 1 &&
      Math.abs(dy - 50) <= 1 &&
      m2[0] === 160 + dx &&
      m2[1] === 60 + dy &&
      after[2] === '260,60' &&
      placeOf(undone, 'Word 2').join() === '160,60',
    `after the drag: ${after.join(' | ')}; after one undo: ${['Word 1', 'Word 2'].map((n) => placeOf(undone, n).join()).join(' | ')}`,
  );
  // The way without dragging: the arrow keys.
  await ed.page.focus('.vp-area');
  await ed.page.keyboard.press('ArrowRight');
  const nudged = await ed.savedUntil((p) => placeOf(p, 'Word 1').join() !== '60,60');
  const step = (placeOf(nudged, 'Word 1')[0] as number) - 60;
  report.check(
    A,
    'an arrow key moves both, too',
    step > 0 && placeOf(nudged, 'Word 2')[0] === 160 + step,
    `by ${step}: ${placeOf(nudged, 'Word 1').join()} | ${placeOf(nudged, 'Word 2').join()}`,
  );
  await ed.ctrl('z');
  await ed.savedUntil((p) => placeOf(p, 'Word 1').join() === '60,60');

  // -- copying, pasting, grouping, deleting --
  const key = async (k: 'c' | 'v' | 'g'): Promise<void> => withKey(ed, 'Control', () => ed.page.keyboard.press(k));
  await key('c');
  await key('v');
  const pasted = await ed.savedUntil((p) => names(p).length === 6);
  const fresh = await chosen(ed);
  await key('g');
  await ed.type('.dialog input[type=text]', 'Signs');
  const grouped = await ed.savedUntil((p) => names(p).length === 7);
  const group = grouped?.scenes[0]?.entities.find((e) => !names(pasted).includes(e.name));
  const inside = grouped?.scenes[0]?.entities.filter((e) => e.parent === group?.id).map((e) => e.name) ?? [];
  await ed.page.focus('.vp-area');
  await ed.page.keyboard.press('Delete');
  const gone = await ed.savedUntil((p) => names(p).length === 4);
  report.check(
    A,
    'Ctrl+C and Ctrl+V make copies, which are chosen; Ctrl+G puts them into a group with a name; Delete takes the group and what is in it away',
    fresh.length === 2 && inside.length === 2 && names(gone).join() === 'Camera,Word 1,Word 2,Word 3',
    `pasted ${fresh.join(', ')}; in "${group?.name}": ${inside.join(', ')}; after Delete: ${names(gone).join(', ')}`,
  );

  // -- a prefab --
  await ed.pickThing('Word 2');
  await ed.thingMenu('Turn into a prefab');
  await ed.type('.dialog input[type=text]', 'Sign');
  await ed.savedUntil((p) => ((p as Prefabs).prefabs ?? []).length === 1);
  await ed.press('.toast button', 'Open it');
  await ed.wait('#prefab-name');
  await ed.type('#prefab-name', 'Road sign');
  await ed.click('[id="f-Text2D.text"]');
  await ed.page.$eval('[id="f-Text2D.text"]', (e) => (e as HTMLTextAreaElement).select());
  await ed.page.keyboard.type('North');
  await withKey(ed, 'Control', () => ed.page.keyboard.press('Enter'));
  const made = (await ed.savedUntil((p) => (p as Prefabs).prefabs?.[0]?.components.Text2D?.text === 'North')) as (SavedProject & Prefabs) | undefined;
  await ed.page.screenshot({ path: shotPath('several-prefab.png') });
  await ed.addThing('Road sign');
  const placed = await ed.savedUntil((p) => entityNamed(p, 'Road sign') !== undefined);
  const words = (entityNamed(placed, 'Road sign')?.components.Text2D as { text?: string } | undefined)?.text;
  const source = (entityNamed(placed, 'Word 2')?.components.Text2D as { text?: string } | undefined)?.text;
  report.check(
    A,
    'a thing becomes a prefab, which is opened, renamed and changed, and put into the scene as it is now; the thing it was made from stays as it was',
    made?.prefabs?.[0]?.name === 'Road sign' && words === 'North' && source === 'Text',
    `prefab "${made?.prefabs?.[0]?.name}" says "${made?.prefabs?.[0]?.components.Text2D?.text}"; the new thing says "${words}", the first one "${source}"`,
  );
  report.check(A, 'the run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();

  // -- the same in 3D --
  const space = await browser.createBrowserContext();
  const e3 = await openEditor(space, base);
  await e3.wait('.library');
  await e3.press('.start', 'Gem Garden');
  await e3.wait('.vp-area[data-drawn]', 40_000);
  await sleep(300);
  await e3.pickThing('Crate 1');
  await withKey(e3, 'Control', () => e3.pickThing('Crate 2'));
  const at = (p: SavedProject | undefined, n: string): number[] =>
    (entityNamed(p, n)?.components.Transform3D as { position?: number[] } | undefined)?.position ?? [];
  const before = await e3.savedUntil((p) => at(p, 'Crate 2').length === 3);
  await e3.page.focus('.vp-area');
  await e3.page.keyboard.press('ArrowRight');
  const shifted = await e3.savedUntil((p) => at(p, 'Crate 1').join() !== at(before, 'Crate 1').join());
  const by = (n: string): string =>
    at(shifted, n)
      .map((v, i) => (v - (at(before, n)[i] as number)).toFixed(3))
      .join();
  report.check(
    A,
    'in 3D, too, an arrow key moves two chosen things by the same distance',
    by('Crate 1') === by('Crate 2') && by('Crate 1') !== '0.000,0.000,0.000',
    `Crate 1 by ${by('Crate 1')}, Crate 2 by ${by('Crate 2')}`,
  );
  report.check(A, 'the 3D run was clean', e3.problems.length === 0 && (await e3.violations()).length === 0, clean(e3));
  await space.close();
}
