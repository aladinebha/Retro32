/**
 * Checks of the character editor in a real browser (the `characters` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A
 * scripted person adds a ready-made person, drags its arm, makes keys and plays its movements; builds a character of their own from a body, bones and
 * shapes, animates it and starts the game; and does the same with a finger on a phone-sized screen. What a drag amounts to is worked out here from
 * where the joints are on the screen and where the pointer was, and compared with the project as the browser has stored it.
 */
import type { Browser } from 'puppeteer-core';
import { playedUntil } from './editor-check-templates.ts';
import { componentOf, type Ed, entityNamed, openEditor, PHONE, type Report, type SavedProject, shotPath, sleep } from './editor-kit.ts';

type Pt = { x: number; y: number };
interface SavedTrack {
  target?: string;
  property: string;
  keys: [number, number][];
}
interface SavedClip {
  over?: string;
  duration: number;
  loop?: boolean | 'pingpong';
  next?: string;
  tracks: SavedTrack[];
}

const near = (a: number, b: number, eps: number): boolean => Math.abs(a - b) <= eps;
const fix = (n: number, p = 2): string => String(Math.round(n * 10 ** p) / 10 ** p);
const angle = (from: Pt, to: Pt): number => (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
/** How far apart two directions are, in degrees. */
const apart = (a: number, b: number): number => Math.abs(((((a - b + 180) % 360) + 360) % 360) - 180);

const clipOf = (p: SavedProject | undefined, who: string, clip: string): SavedClip | undefined =>
  (componentOf(p, who, 'AnimationPlayer')?.clips as Record<string, SavedClip> | undefined)?.[clip];
const keysOf = (c: SavedClip | undefined, bone?: string): number[] =>
  [...new Set((c?.tracks ?? []).filter((t) => bone === undefined || t.target === bone).flatMap((t) => t.keys.map(([at]) => at)))].sort((a, b) => a - b);
const valueAt = (c: SavedClip | undefined, bone: string, property: string, time: number): number | undefined =>
  c?.tracks.find((t) => t.target === bone && t.property === property)?.keys.find(([at]) => near(at, time, 1e-6))?.[1];

/** What the scene view says about itself: the movement and the moment that it shows, and where every joint is on the page. */
async function shown(ed: Ed): Promise<{ posing: string; time: number; tool: string; view: string; bones: Map<string, { joint: Pt; end: Pt }>; box: DOMRect }> {
  const raw = await ed.page.evaluate(() => {
    const area = document.querySelector<HTMLElement>('.vp-area');
    const over = document.querySelector<HTMLElement>('.vp-overlay');
    const r = over?.getBoundingClientRect();
    return {
      posing: area?.dataset.posing ?? '',
      tool: area?.dataset.tool ?? '',
      view: over?.dataset.view ?? '',
      bones: over?.dataset.bones ?? '{}',
      box: r?.toJSON() as DOMRect,
    };
  });
  const lines = JSON.parse(raw.bones) as Record<string, [number, number, number, number]>;
  const at = (x: number, y: number): Pt => ({ x: raw.box.left + x, y: raw.box.top + y });
  return {
    ...raw,
    time: Number(raw.posing.split('@')[1]?.split(' ')[0] ?? Number.NaN),
    bones: new Map(Object.entries(lines).map(([name, [x1, y1, x2, y2]]) => [name, { joint: at(x1, y1), end: at(x2, y2) }])),
  };
}
type Shown = Awaited<ReturnType<typeof shown>>;

const bone = (s: Shown, name: string): { joint: Pt; end: Pt } => {
  const b = s.bones.get(name);
  if (!b) throw new Error(`there is no bone "${name}" on the screen, only ${[...s.bones.keys()].join(', ')}`);
  return b;
};
const along = (b: { joint: Pt; end: Pt }, part: number): Pt => ({ x: b.joint.x + (b.end.x - b.joint.x) * part, y: b.joint.y + (b.end.y - b.joint.y) * part });
/** The most that any joint or end is away from where it was. */
const moved = (a: Shown, b: Shown): number =>
  Math.max(
    ...[...a.bones].flatMap(([name, x]) => {
      const y = bone(b, name);
      return [Math.hypot(x.joint.x - y.joint.x, x.joint.y - y.joint.y), Math.hypot(x.end.x - y.end.x, x.end.y - y.end.y)];
    }),
  );

/** Waits until the view has nothing more to draw. */
async function settle(ed: Ed): Promise<void> {
  let last = '';
  let same = 0;
  const end = Date.now() + 6000;
  while (same < 2 && Date.now() < end) {
    await ed.frames(3);
    await sleep(90);
    const now = await ed.page.evaluate(() => {
      const area = document.querySelector<HTMLElement>('.vp-area');
      return `${area?.dataset.drawn} ${area?.dataset.posing} ${document.querySelector<HTMLElement>('.vp-overlay')?.dataset.bones}`;
    });
    same = now === last ? same + 1 : 0;
    last = now;
  }
}

async function openNew3D(browser: Browser, base: string, viewport?: typeof PHONE) {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, viewport ? { viewport } : {});
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.wait('.dialog');
  await ed.press('.dialog button.choice', 'Empty 3D game');
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await settle(ed);
  return { context, ed };
}

/** What a person does with the character editor, however they point. */
function hands(ed: Ed) {
  const api = {
    async add(what: string): Promise<void> {
      await ed.addThing(what);
      await settle(ed);
    },
    /** Selects something by its line in the tree. */
    async pick(name: string): Promise<void> {
      if (await ed.shown('.editor.at-animate')) await ed.press('.panel.list .script-open', name);
      else await ed.pickThing(name);
      await settle(ed);
    },
    /** Opens a block of the inspector if it is closed. */
    async block(title: string): Promise<void> {
      const head = await ed.find('button.comp-title', title);
      if (head && (await head.evaluate((e) => e.getAttribute('aria-expanded'))) === 'false') await head.click();
    },
    async tl(label: string): Promise<void> {
      await ed.click(`.timeline button[aria-label="${label}"]`);
      await settle(ed);
    },
    async movement(name: string): Promise<void> {
      await ed.page.select('.timeline select[aria-label="Movement"]', name);
      await settle(ed);
    },
    /** Where a moment is on the page: on the ruler, or on one of the lanes. */
    async at(part: number, lane?: number): Promise<Pt> {
      return ed.page.evaluate(
        (p, l) => {
          const e = document.querySelector(l === undefined ? '.tl-ruler' : `.tl-lane[data-lane="${l}"]`);
          const r = e?.getBoundingClientRect() as DOMRect;
          return { x: r.left + 16 + (r.width - 32) * p, y: r.top + r.height * (l === undefined ? 0.4 : 0.58) };
        },
        part,
        lane as number,
      );
    },
    undoLabel: (): Promise<string> => ed.page.$eval('button[aria-label^="Undo"]', (e) => e.getAttribute('aria-label') ?? ''),
    async undo(): Promise<void> {
      await ed.click('button[aria-label^="Undo"]');
      await settle(ed);
    },
    /** A field of the inspector, by what is written over it (Turn, Move, Size) and its place in the row. */
    async number(name: string, index: number): Promise<number> {
      return Number(await ed.page.$eval(field(name, index), (e) => (e as HTMLInputElement).value));
    },
  };
  return api;
}

/** One of the numbers of a field in the inspector. */
const field = (name: string, index = 0): string => `[id="f-${name}${index === 0 ? '' : `-${index}`}"]`;

const blocks = (ed: Ed): Promise<string[]> => ed.page.$$eval('button.comp-title', (l) => l.map((e) => e.textContent?.trim() ?? ''));

export async function characters(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'characters';
  const { context, ed } = await openNew3D(browser, base);
  const h = hands(ed);
  const { mouse, keyboard } = ed.page;
  const overview = await shown(ed);

  // -- a ready-made person -----------------------------------------------------------------------------------------
  await h.add('Person');
  const first = await ed.savedUntil((p) => entityNamed(p, 'Person') !== undefined);
  const clips = Object.keys((componentOf(first, 'Person', 'AnimationPlayer')?.clips as object | undefined) ?? {});
  const inside = first?.scenes[0]?.entities.length ?? 0;
  const label = await h.undoLabel();
  report.check(
    A,
    'Person in the Add menu makes a whole body with bones, shapes and six movements, in one change; the inspector lists the movements',
    clips.join(' ') === 'idle walk run jump fall wave' &&
      inside > 30 &&
      (await ed.page.$$eval('.cp-moves button', (l) => l.map((b) => b.textContent?.trim()).join(' '))) === clips.join(' '),
    `movements ${clips.join(', ')}; ${inside} entities in the scene; ${label}`,
  );

  await ed.press('button.primary', 'Pose and animate');
  await ed.wait('.timeline');
  await settle(ed);
  const start = await shown(ed);
  const ys = [...start.bones.values()].flatMap((b) => [b.joint.y, b.end.y]);
  const xs = [...start.bones.values()].flatMap((b) => [b.joint.x, b.end.x]);
  const tall = (Math.max(...ys) - Math.min(...ys)) / start.box.height;
  report.check(
    A,
    'Pose and animate opens the timeline under the scene with the first movement at its start, turns the view to the character so that all of it is seen and fills it, takes the Rotate tool, and shows the bones',
    start.posing === 'idle@0' &&
      start.tool === 'rotate' &&
      start.bones.size === 13 &&
      tall > 0.45 &&
      Math.min(...ys) > start.box.top &&
      Math.max(...ys) < start.box.bottom &&
      Math.min(...xs) > start.box.left &&
      Math.max(...xs) < start.box.right,
    `${start.posing}, tool ${start.tool}, ${start.bones.size} bones, ${fix(tall * 100, 0)} % of the view's height`,
  );
  await ed.page.screenshot({ path: shotPath('characters.png') });

  // -- an arm is dragged -------------------------------------------------------------------------------------------
  const before = clipOf(await ed.saved(), 'Person', 'idle');
  const arm = bone(start, 'left arm');
  const from = along(arm, 0.75);
  const reach = Math.hypot(from.x - arm.joint.x, from.y - arm.joint.y);
  // To the side and a little up, as far from the shoulder as it was taken.
  const outward = arm.joint.x < bone(start, 'right arm').joint.x ? -1 : 1;
  const to = { x: arm.joint.x + outward * reach * Math.cos(0.35), y: arm.joint.y - reach * Math.sin(0.35) };
  await mouse.move(from.x, from.y);
  await mouse.down();
  await mouse.move(from.x + outward * 6, from.y - 2);
  await mouse.move(to.x, to.y, { steps: 6 });
  await ed.frames(3);
  const during = await shown(ed);
  await mouse.up();
  await settle(ed);
  const after = await shown(ed);
  const dragged = clipOf(await ed.savedUntil((p) => JSON.stringify(clipOf(p, 'Person', 'idle')) !== JSON.stringify(before)), 'Person', 'idle');
  const now = bone(after, 'left arm');
  const missed = apart(angle(now.joint, now.end), angle(arm.joint, to));
  const still = Math.hypot(now.joint.x - arm.joint.x, now.joint.y - arm.joint.y);
  const others = [...start.bones.keys()].filter((n) => !n.startsWith('left arm') && !n.startsWith('left forearm') && !n.startsWith('left hand'));
  const moves = Math.max(...others.map((n) => Math.hypot(bone(start, n).end.x - bone(after, n).end.x, bone(start, n).end.y - bone(after, n).end.y)));
  report.check(
    A,
    'dragging an arm with the mouse turns it at the shoulder: it points where the pointer is while it is dragged and afterwards, the shoulder stays where it is, and nothing but the arm moves',
    missed < 1.5 &&
      apart(angle(bone(during, 'left arm').joint, bone(during, 'left arm').end), angle(arm.joint, to)) < 1.5 &&
      still < 0.6 &&
      moves < 0.6 &&
      apart(angle(arm.joint, arm.end), angle(arm.joint, to)) > 60,
    `the arm is ${fix(missed)} degrees off the pointer after a turn of ${fix(apart(angle(arm.joint, arm.end), angle(arm.joint, to)), 0)}; the shoulder moved ${fix(still)} px, the rest at most ${fix(moves)} px`,
  );
  const keyed = ['x', 'y', 'z'].map((a) => valueAt(dragged, 'left arm', `rotation.${a}`, 0));
  const written = await Promise.all([0, 1, 2].map((i) => h.number('pose.degrees', i)));
  report.check(
    A,
    'the drag is one change: a key of the arm at this moment. The inspector shows the same turn in degrees that the project has in radians, and the timeline has a lane for the arm',
    keyed.every((r, i) => r !== undefined && near((r * 180) / Math.PI, written[i] as number, 0.02)) &&
      (await ed.page.$eval('.tl-names', (e) => [...e.children].map((c) => c.textContent).join('|'))) === '|Whole body|left arm',
    `stored ${keyed.map((r) => fix(((r ?? Number.NaN) * 180) / Math.PI)).join(', ')} degrees; the inspector says ${written.join(', ')}; ${await h.undoLabel()}`,
  );
  await h.undo();
  const undone = await shown(ed);
  report.check(
    A,
    'one undo takes the drag back: the movement is as it was, and the arm hangs down again',
    JSON.stringify(clipOf(await ed.savedUntil((p) => JSON.stringify(clipOf(p, 'Person', 'idle')) === JSON.stringify(before)), 'Person', 'idle')) ===
      JSON.stringify(before) && moved(start, undone) < 0.3,
    `the joints are at most ${fix(moved(start, undone))} px from where they were`,
  );

  // -- a number, the keyboard ----------------------------------------------------------------------------------------
  await h.pick('left arm');
  await ed.type(field('pose.degrees'), '90');
  await settle(ed);
  const typed = clipOf(
    await ed.savedUntil((p) => near(valueAt(clipOf(p, 'Person', 'idle'), 'left arm', 'rotation.x', 0) ?? 0, Math.PI / 2, 1e-4)),
    'Person',
    'idle',
  );
  const typedAt = valueAt(typed, 'left arm', 'rotation.x', 0);
  await h.undo();
  await ed.page.focus('.vp-area');
  const beforeKeys = await shown(ed);
  for (let i = 0; i < 4; i++) await keyboard.press('ArrowRight');
  await settle(ed);
  const turnedKeys = await shown(ed);
  const byKeys = apart(
    angle(bone(turnedKeys, 'left arm').joint, bone(turnedKeys, 'left arm').end),
    angle(bone(beforeKeys, 'left arm').joint, bone(beforeKeys, 'left arm').end),
  );
  report.check(
    A,
    'a turn can be typed as a number (90 degrees is a quarter of a turn in the project), and the arrow keys turn the selected limb: four presses are 20 degrees on the screen',
    typedAt !== undefined && near(typedAt, Math.PI / 2, 1e-4) && near(byKeys, 20, 1.5),
    `stored ${fix(typedAt ?? Number.NaN, 4)}; the keys turned it by ${fix(byKeys)} degrees`,
  );
  while (JSON.stringify(clipOf(await ed.saved(), 'Person', 'idle')) !== JSON.stringify(before) && (await h.undoLabel()).includes('pose')) await h.undo();

  // -- moments and keys ---------------------------------------------------------------------------------------------------
  await h.movement('walk');
  const walk = clipOf(await ed.saved(), 'Person', 'walk') as SavedClip;
  const old = keysOf(walk);
  const [k0, k1] = [old[1] as number, old[2] as number];
  const between = Math.round(((k0 + k1) / 2) * 50) / 50;
  const press = await h.at(between / walk.duration);
  await mouse.click(press.x, press.y);
  await settle(ed);
  const atMoment = await shown(ed);
  const noKey = await ed.page.$eval('.timeline button[aria-label="Delete the key"]', (b) => (b as HTMLButtonElement).disabled);
  await h.tl('Key here');
  const added = await ed.savedUntil((p) => keysOf(clipOf(p, 'Person', 'walk')).length === old.length + 1);
  const addedKeys = keysOf(clipOf(added, 'Person', 'walk'));
  const withKey = await shown(ed);
  report.check(
    A,
    'a press on the ruler goes to that moment; Key here writes the pose of the whole body down there, and the figure looks the same as before',
    near(atMoment.time, between, walk.duration / 150) && noKey && addedKeys.some((k) => near(k, atMoment.time, 1e-6)) && moved(atMoment, withKey) < 0.4,
    `pressed at ${between}, shows ${atMoment.posing}; keys ${addedKeys.map((k) => fix(k, 3)).join(' ')}; joints moved ${fix(moved(atMoment, withKey))} px`,
  );
  // The new key is dragged along its lane, nearly to the next one: to a round moment, as the hand of a person does it.
  await h.pick('Person');
  const goal = Math.round((between + (k1 - between) * 0.6) * 50) / 50;
  const grip = await h.at(atMoment.time / walk.duration, 0);
  const drop = await h.at(goal / walk.duration, 0);
  await mouse.move(grip.x, grip.y);
  await mouse.down();
  await mouse.move(grip.x + 5, grip.y);
  await mouse.move(drop.x, drop.y, { steps: 5 });
  await mouse.up();
  await settle(ed);
  const slid = await ed.savedUntil((p) => !keysOf(clipOf(p, 'Person', 'walk')).some((k) => near(k, atMoment.time, 1e-6)));
  const slidKeys = keysOf(clipOf(slid, 'Person', 'walk'));
  const landed = slidKeys.find((k) => k > k0 + 1e-6 && k < k1 - 1e-6);
  const follows = (await shown(ed)).time;
  await h.tl('Delete the key');
  const gone = await ed.savedUntil((p) => keysOf(clipOf(p, 'Person', 'walk')).length === old.length);
  report.check(
    A,
    'a key is dragged to another moment on its lane, the view goes along with it, and Delete the key takes it away again: the moments with keys are those of the beginning',
    landed !== undefined &&
      near(landed, goal, 1e-6) &&
      near(follows, landed, 1e-6) &&
      JSON.stringify(keysOf(clipOf(gone, 'Person', 'walk'))) === JSON.stringify(old),
    `dragged from ${atMoment.time} to ${goal}: landed at ${landed}; keys afterwards ${keysOf(clipOf(gone, 'Person', 'walk')).length} of ${old.length}`,
  );

  // The moments that the ready-made walk came with, not only one that was put there by this check: they need not lie on round times.
  await ed.page.focus('.vp-area');
  for (let i = 0; i < old.length && (await shown(ed)).time > 1e-6; i++) await h.tl('Key before');
  const reached: string[] = [];
  for (let i = 1; i < old.length - 1; i++) {
    await h.tl('Key after');
    const at = (await shown(ed)).time;
    const free = await ed.page.$eval('.timeline button[aria-label="Delete the key"]', (b) => !(b as HTMLButtonElement).disabled);
    if (!free || !near(at, old[i] as number, 1e-6)) reached.push(`${old[i]} (shows ${at}${free ? '' : ', no key there'})`);
  }
  while ((await shown(ed)).time > k0 + 1e-6) await h.tl('Key before');
  await h.tl('Delete the key');
  const lacking = await ed.savedUntil((p) => keysOf(clipOf(p, 'Person', 'walk')).length === old.length - 1);
  const left = keysOf(clipOf(lacking, 'Person', 'walk'));
  await h.undo();
  const again = await ed.savedUntil((p) => keysOf(clipOf(p, 'Person', 'walk')).length === old.length);
  report.check(
    A,
    'Key after stops at every moment that the ready-made walk came with, each has a key to delete there, and Delete the key takes the first one away',
    reached.length === 0 &&
      left.length === old.length - 1 &&
      !left.some((k) => near(k, k0, 1e-6)) &&
      JSON.stringify(clipOf(again, 'Person', 'walk')) === JSON.stringify(walk),
    `${old.length} moments: ${old.map((k) => fix(k, 4)).join(' ')}; ${reached.length === 0 ? 'all reached' : `not reached: ${reached.join(', ')}`}; ${left.length} left after the deletion, and all of them back after Undo`,
  );

  // -- playing ---------------------------------------------------------------------------------------------------------------
  const stored = JSON.stringify((await ed.saved())?.scenes);
  const undoBefore = await h.undoLabel();
  await ed.page.focus('.vp-area');
  await h.movement('walk');
  await ed.page.focus('.vp-area');
  const seen: { at: number; time: number }[] = [];
  await keyboard.press('Space');
  const pictures = new Set<string>();
  // On a slow machine there are few pictures in a second: this looks on until there were enough of them, for three seconds at most.
  const started = performance.now();
  while (performance.now() - started < 700 || (pictures.size < 9 && performance.now() - started < 3000)) {
    const s = await shown(ed);
    seen.push({ at: performance.now(), time: s.posing.endsWith('playing') ? s.time : Number.NaN });
    pictures.add(await ed.page.evaluate(() => (document.querySelector<HTMLElement>('.tl-now')?.getBoundingClientRect().left ?? 0).toFixed(0)));
    await sleep(60);
  }
  await keyboard.press('Space');
  await settle(ed);
  const stopped = await shown(ed);
  // The clock of the movement against the clock on the wall, over all the steps between two looks (it starts again at its end). Only the looks that
  // saw a new picture count: the first one comes after the scene was made ready, and between two of them nothing is late or early.
  const fresh = seen.filter((s, i) => i > 0 && s.time !== seen[i - 1]?.time);
  let went = 0;
  for (const [i, s] of fresh.entries()) if (i > 0) went += (s.time - (fresh[i - 1]?.time ?? 0) + walk.duration) % walk.duration;
  const wall = ((fresh.at(-1)?.at ?? 0) - (fresh[0]?.at ?? 0)) / 1000;
  report.check(
    A,
    'the space bar plays the movement as fast as the clock and stops it: the playhead moves along, the movement starts again at its end, and nothing in the project changes',
    seen.every((s) => Number.isFinite(s.time)) &&
      near(went / wall, 1, 0.2) &&
      pictures.size > 6 &&
      !stopped.posing.endsWith('playing') &&
      JSON.stringify((await ed.saved())?.scenes) === stored &&
      (await h.undoLabel()) === undoBefore,
    `${fix(went)} s of the movement in ${fix(wall)} s; the playhead was in ${pictures.size} places; stopped at ${stopped.posing}`,
  );

  // -- a movement of its own, and the mirror --------------------------------------------------------------------------------
  await h.movement('walk');
  await h.tl('Copy the pose');
  await h.tl('New movement');
  await ed.type('.tl-menu input[aria-label="Another name"]', 'Sneak in');
  await settle(ed);
  const opened = await shown(ed);
  await h.tl('Paste the pose mirrored');
  // A new movement has one track from the beginning, so it is the pasted ones that are waited for.
  const sneak = clipOf(await ed.savedUntil((p) => (clipOf(p, 'Person', 'sneak-in')?.tracks.length ?? 0) > 1), 'Person', 'sneak-in');
  const pairs = [
    ['left leg', 'right leg'],
    ['left shin', 'right shin'],
    ['right arm', 'left arm'],
  ].map(([a, b]) => [valueAt(sneak, a as string, 'rotation.x', 0), valueAt(walk, b as string, 'rotation.x', 0)] as const);
  report.check(
    A,
    'a new movement gets a name that scripts can use, and is opened; the copied pose of the walk is pasted into it with left and right changed',
    opened.posing === 'sneak-in@0' &&
      pairs.every(([a, b]) => a !== undefined && b !== undefined && near(a, b, 2e-3)) &&
      pairs.some(([a]) => Math.abs(a ?? 0) > 0.05),
    `${opened.posing}; left leg, left shin, right arm: ${pairs.map(([a, b]) => `${fix(a ?? Number.NaN, 3)} (${fix(b ?? Number.NaN, 3)} on the other side)`).join(', ')}; ${sneak?.tracks.length} tracks were saved`,
  );
  await ed.type('.timeline input[aria-label="Length in seconds"]', '1.6');
  await ed.page.select('.timeline select[aria-label="How it repeats"]', 'next:idle');
  const changed = clipOf(await ed.savedUntil((p) => clipOf(p, 'Person', 'sneak-in')?.next === 'idle'), 'Person', 'sneak-in');
  await settle(ed);
  const part = '.timeline select[aria-label="Which part of the body moves"]';
  await ed.page.select(part, 'left arm');
  const over = clipOf(await ed.savedUntil((p) => clipOf(p, 'Person', 'sneak-in')?.over === 'left arm'), 'Person', 'sneak-in');
  await settle(ed);
  const repeats = await ed.page.$$eval('.timeline select[aria-label="How it repeats"] option', (o) => o.map((x) => x.textContent).join(', '));
  await h.tl('More about this movement');
  const starts = await ed.page.$$eval('.tl-menu button', (b) => b.some((x) => x.textContent?.includes('starts with it')));
  await h.tl('More about this movement');
  await h.movement('idle');
  await ed.page.select(part, 'left arm');
  await ed.wait('.toast');
  const refused = await ed.page.$$eval('.toast', (t) => t.map((x) => x.textContent).join(' '));
  report.check(
    A,
    'a movement is made for one arm: it plays over the others, so nothing follows it and nobody starts with it; the one that the body starts with cannot be made so, and the editor says why',
    over?.next === undefined &&
      repeats === 'Again and again, There and back, Once' &&
      !starts &&
      /starts with "idle"/.test(refused) &&
      (await ed.page.$eval(part, (e) => (e as HTMLSelectElement).value)) === '',
    `saved for ${over?.over}; the choices are ${repeats}; the refusal: ${refused}`,
  );
  await h.movement('sneak-in');
  await h.tl('More about this movement');
  await ed.press('.tl-menu button', 'Delete sneak-in');
  await settle(ed);
  const without = await ed.savedUntil((p) => clipOf(p, 'Person', 'sneak-in') === undefined);
  report.check(
    A,
    'its length and what comes after it are chosen over the timeline, and it is deleted from the menu; another movement is open then',
    changed?.duration === 1.6 && changed.loop === false && clipOf(without, 'Person', 'sneak-in') === undefined && (await shown(ed)).posing.startsWith('idle@'),
    `length ${changed?.duration}, then ${changed?.next}; now ${(await shown(ed)).posing}`,
  );

  // -- back to the scene --------------------------------------------------------------------------------------------------------
  const while_ = await blocks(ed);
  await ed.press('.vp-bar button', 'Done');
  await settle(ed);
  const back = await shown(ed);
  report.check(
    A,
    'Done takes the timeline away and brings back the view, the tool and the rest of the inspector as they were before',
    (await ed.page.$('.timeline')) === null &&
      back.posing === '' &&
      back.tool === overview.tool &&
      back.view === overview.view &&
      while_.join() === 'Pose' &&
      (await blocks(ed)).length > 1,
    `tool ${back.tool}, view ${back.view === overview.view ? 'the same' : `${back.view} instead of ${overview.view}`}; blocks while posing: ${while_.join(', ')}; now: ${(await blocks(ed)).join(', ')}`,
  );

  // -- colours and shapes ----------------------------------------------------------------------------------------------------------
  const tintOf = (p: SavedProject | undefined, name: string): string => String(componentOf(p, name, 'MeshRenderer')?.tint).toLowerCase();
  const p0 = await ed.saved();
  const shirt = tintOf(p0, 'torso');
  const same = (p0?.scenes[0]?.entities ?? []).filter((e) => tintOf(p0, e.name as string) === shirt).map((e) => e.name as string);
  await h.pick('Person');
  await h.block('Colours');
  await ed.page.$$eval(
    '.cp-colours input[type=color]',
    (l, was) => {
      const i = (l as HTMLInputElement[]).find((x) => x.value.toLowerCase() === was) as HTMLInputElement;
      i.value = '#d04a6a';
      i.dispatchEvent(new Event('change', { bubbles: true }));
    },
    shirt.slice(0, 7),
  );
  const dyed = await ed.savedUntil((p) => tintOf(p, 'torso') === '#d04a6a');
  report.check(
    A,
    'a colour of the character is changed once and all the shapes that have it follow (the shirt and both sleeves)',
    same.length >= 3 && same.every((n) => tintOf(dyed, n) === '#d04a6a') && tintOf(dyed, 'face') === tintOf(p0, 'face'),
    `${shirt} became ${tintOf(dyed, 'torso')} on ${same.join(', ')}`,
  );
  await h.pick('left hand');
  await h.block('Shape');
  const meshOf = (p: SavedProject | undefined, name: string): string => String(componentOf(p, name, 'MeshRenderer')?.mesh);
  await ed.press('.cp-uses button', 'Only this one');
  await ed.type(field('shape.size'), '0.3');
  const big = await ed.savedUntil((p) => meshOf(p, 'left hand') !== meshOf(p0, 'left hand'));
  report.check(
    A,
    'a shape that others have too can be changed for one part alone: the left hand gets a shape of its own, the right one keeps the old one',
    meshOf(big, 'left hand') !== meshOf(big, 'right hand') && meshOf(big, 'right hand') === meshOf(p0, 'right hand'),
    `left hand ${meshOf(p0, 'left hand')} became ${meshOf(big, 'left hand')}; right hand ${meshOf(big, 'right hand')}`,
  );
  report.check(
    A,
    'that run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}

/** Gives the selected shape a colour, by the field next to the colour's picture. */
async function dye(ed: Ed, colour: string): Promise<void> {
  await ed.type('[id="f-MeshRenderer.tint-hex"]', colour);
  await settle(ed);
}

/** Colours that nothing else in the picture has, so that a thing can be found in it. */
const BRIGHT = {
  green: { hex: '#20ff20', is: (r: number, g: number, b: number) => g > 90 && g > r * 1.8 && g > b * 1.8 },
  pink: { hex: '#ff20ff', is: (r: number, g: number, b: number) => r > 90 && b > 90 && r > g * 1.8 && b > g * 1.8 },
} as const;

/** Where a bright colour is in what the running game shows (0 to 1 from the left and from the top), and how many pixels have it. */
async function find(ed: Ed, colour: keyof typeof BRIGHT): Promise<{ x: number; y: number; n: number }> {
  const box = await ed.page.$eval('iframe.play-frame', (f) => {
    const r = f.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
  const px = await ed.pixels(box);
  let [x, y, n] = [0, 0, 0];
  for (let j = 0; j < px.height; j += 2)
    for (let i = 0; i < px.width; i += 2) {
      if (BRIGHT[colour].is(...px.at(i, j))) {
        x += i;
        y += j;
        n++;
      }
    }
  return { x: n ? x / n / px.width : 0, y: n ? y / n / px.height : 0, n };
}

/** The whole way of somebody who makes a character: a body, an arm with a hand, the other side by the mirror, a movement, and then the game. */
export async function characterByHand(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'characters';
  const { context, ed } = await openNew3D(browser, base);
  const h = hands(ed);
  const { mouse } = ed.page;
  await h.add('Creature to build on');
  /** What hangs from a bone, by name. */
  const on = (p: SavedProject | undefined, name: string): string[] =>
    (p?.scenes[0]?.entities ?? []).filter((e) => e.parent === entityNamed(p, name)?.id).map((e) => e.name as string);
  const ballOf = (p: SavedProject | undefined, name: string): string =>
    on(p, name).find((n) => String(componentOf(p, n, 'MeshRenderer')?.mesh).includes('sphere')) ?? '';
  const placeOf = (p: SavedProject | undefined, name: string): number[] => (componentOf(p, name, 'Transform3D')?.position as number[] | undefined) ?? [];
  const tipOf = (p: SavedProject | undefined, name: string): number[] => (componentOf(p, name, 'Bone')?.tip as number[] | undefined) ?? [];
  await h.pick('body');
  await ed.type('input[aria-label="Name of the new bone"]', 'left arm');
  await settle(ed);
  await ed.press('.cp-shapes button', 'Ball');
  await settle(ed);
  const built = await ed.savedUntil((p) => ballOf(p, 'left arm') !== '');
  const [armAt, armTip] = [placeOf(built, 'left arm'), tipOf(built, 'left arm')];
  const hand = ballOf(built, 'left arm');
  report.check(
    A,
    'a bone with the name of an arm is added at the side of the body and hangs down, with a limb on it; a ball that is added then is a hand on its end',
    entityNamed(built, 'left arm')?.parent === entityNamed(built, 'body')?.id &&
      (armAt[0] ?? 0) < -0.2 &&
      (armTip[1] ?? 0) < -0.2 &&
      on(built, 'left arm').length === 2 &&
      placeOf(built, hand).every((n, i) => near(n, armTip[i] as number, 1e-3)),
    `the arm begins at ${armAt.join(', ')} and goes ${armTip.join(', ')}; on it ${on(built, 'left arm').join(', ')}`,
  );
  // The hand is green, so that the picture of the game can be searched for it.
  await dye(ed, BRIGHT.green.hex);
  await h.pick('body');
  await ed.type('input[aria-label="Name of the new bone"]', 'left leg');
  await settle(ed);
  await ed.press('button', 'Make the right side like the left');
  await settle(ed);
  const whole = await ed.savedUntil((p) => entityNamed(p, 'right leg') !== undefined);
  const ends = ['left leg', 'right leg'].map((n) => (placeOf(whole, 'body')[1] ?? 0) + (placeOf(whole, n)[1] ?? 0) + (tipOf(whole, n)[1] ?? 0));
  const [l, r] = ['left arm', 'right arm'].map((n) => placeOf(whole, n)) as [number[], number[]];
  report.check(
    A,
    'a leg raises the body so that it stands on the ground; Make the right side like the left makes the other leg and the other arm with its hand, mirrored',
    ends.every((y) => near(y, 0, 2e-3)) && near(l[0] as number, -(r[0] as number), 1e-6) && l[1] === r[1] && on(whole, 'right arm').length === 2,
    `the legs end at ${ends.map((y) => fix(y, 3)).join(' and ')} m; left arm at ${l.join(', ')}, right arm at ${r.join(', ')}`,
  );
  // Only one hand stays green: the one that is followed in the picture.
  await h.pick(ballOf(whole, 'right arm'));
  await dye(ed, '#4060c0');

  // -- a movement: the arm up, down, and up again ----------------------------------------------------------------------
  await h.pick('left arm');
  await ed.press('button.primary', 'Pose and animate');
  await ed.wait('.timeline');
  await h.tl('New movement');
  await ed.press('.tl-menu .tl-usual button', 'wave');
  await settle(ed);
  const swing = async (degrees: number): Promise<void> => {
    const s = await shown(ed);
    const b = bone(s, 'left arm');
    const g = along(b, 0.8);
    const far = Math.hypot(g.x - b.joint.x, g.y - b.joint.y);
    const side = b.joint.x < bone(s, 'right arm').joint.x ? -1 : 1;
    const a = (degrees * Math.PI) / 180;
    const to = { x: b.joint.x + side * far * Math.cos(a), y: b.joint.y - far * Math.sin(a) };
    await mouse.move(g.x, g.y);
    await mouse.down();
    await mouse.move(g.x + (to.x - g.x) * 0.3, g.y + (to.y - g.y) * 0.3);
    await mouse.move(to.x, to.y, { steps: 6 });
    await mouse.up();
    await settle(ed);
  };
  await swing(60);
  await h.tl('Copy the pose');
  const half = await h.at(0.5);
  await mouse.click(half.x, half.y);
  await settle(ed);
  await swing(-60);
  const last = await h.at(1);
  await mouse.click(last.x, last.y);
  await settle(ed);
  await h.tl('Paste the pose');
  await h.tl('More about this movement');
  await ed.press('.tl-menu button', 'Creature starts with it');
  await settle(ed);
  await ed.page.keyboard.press('Escape');
  const animated = await ed.savedUntil((p) => componentOf(p, 'Creature', 'AnimationPlayer')?.clip === 'wave');
  const wave = clipOf(animated, 'Creature', 'wave');
  const z = [0, (wave?.duration ?? 1) / 2, wave?.duration ?? 1].map((t) => valueAt(wave, 'left arm', 'rotation.z', t));
  report.check(
    A,
    'a movement is made by dragging the arm at two moments and pasting the first pose at the end: three keys, the first and the last the same',
    keysOf(wave, 'left arm').length === 3 && z[0] !== undefined && z[2] !== undefined && near(z[0], z[2], 1e-3) && Math.abs((z[0] ?? 0) - (z[1] ?? 0)) > 1,
    `keys of the arm at ${keysOf(wave, 'left arm').join(', ')}; turned by ${z.map((r) => fix(((r ?? Number.NaN) * 180) / Math.PI, 0)).join(', ')} degrees`,
  );
  await ed.page.screenshot({ path: shotPath('characters-by-hand.png') });
  await ed.press('.vp-bar button', 'Done');
  await settle(ed);

  // -- the game --------------------------------------------------------------------------------------------------------------
  await ed.press('button', 'Play');
  await ed.wait('iframe.play-frame');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5);
  const looks: { x: number; y: number; n: number }[] = [];
  for (let i = 0; i < 14; i++) {
    looks.push(await find(ed, 'green'));
    await sleep(70);
  }
  const heights = looks.filter((g) => g.n > 0).map((g) => g.y);
  const [top, bottom] = [Math.min(...heights), Math.max(...heights)];
  // Up and down again: it turns round at least once.
  const turns = heights.filter((v, i) => i > 0 && i < heights.length - 1 && ((heights[i - 1] as number) - v) * (v - (heights[i + 1] as number)) < 0).length;
  await ed.page.screenshot({ path: shotPath('characters-game.png') });
  report.check(
    A,
    'the running game shows the character that was made by hand, and it waves: its green hand goes up and down in the picture',
    heights.length === looks.length && bottom - top > 0.03 && turns >= 1,
    `the hand was seen in ${heights.length} of ${looks.length} pictures, between ${fix(top * 100, 1)} % and ${fix(bottom * 100, 1)} % of the height, and turned round ${turns} times`,
  );
  await ed.press('button', 'Stop');
  await ed.until(() => document.querySelector('.play') === null, 8000, 'the game screen to go');
  await ed.waitText('.save-status', 'Saved');
  const url = ed.page.url();
  await ed.page.goto('about:blank');
  await ed.page.goto(url, { waitUntil: 'load' });
  await ed.wait('.editor .workspace');
  await ed.page.waitForSelector('.vp-area[data-drawn]', { timeout: 30_000 });
  await ed.press('button', 'Play');
  await ed.wait('iframe.play-frame');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 5);
  const later: number[] = [];
  for (let i = 0; i < 40 && !(Math.max(...later) - Math.min(...later) > 0.03); i++) {
    const g = await find(ed, 'green');
    if (g.n > 0) later.push(g.y);
    await sleep(70);
  }
  report.check(
    A,
    'after the page was closed and opened again the character is still there, and waves in the game',
    Math.max(...later) - Math.min(...later) > 0.03,
    `the hand was seen ${later.length} times, between ${fix(Math.min(...later) * 100, 1)} % and ${fix(Math.max(...later) * 100, 1)} % of the height`,
  );
  report.check(A, 'the run by hand was clean too', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

/** A hero in an empty game: it can be played at once. */
export async function heroAtOnce(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'characters';
  const { context, ed } = await openNew3D(browser, base);
  const h = hands(ed);
  await h.add('Hero');
  await h.pick('torso');
  await dye(ed, BRIGHT.green.hex);
  await h.add('Block');
  for (const [i, v] of [1.5, 0.5, -1.5].entries()) await ed.type(field('Transform3D.position', i), String(v));
  await dye(ed, BRIGHT.pink.hex);
  const made = await ed.savedUntil((p) => componentOf(p, 'Block', 'MeshRenderer')?.tint === BRIGHT.pink.hex);
  await ed.press('button', 'Play');
  await ed.wait('iframe.play-frame');
  await playedUntil(ed, (s) => s.phase === 'running' && s.tick > 60);
  const [hero0, block0] = [await find(ed, 'green'), await find(ed, 'pink')];
  await ed.page.focus('iframe.play-frame');
  await ed.page.keyboard.down('ArrowRight');
  await sleep(700);
  const [hero1, block1] = [await find(ed, 'green'), await find(ed, 'pink')];
  await ed.page.keyboard.up('ArrowRight');
  await ed.page.screenshot({ path: shotPath('characters-hero.png') });
  report.check(
    A,
    'Hero in the Add menu of an empty 3D game can be played at once: it stands on a floor, the arrow keys move it, and the camera goes with it (it stays in the middle, and a block goes by)',
    componentOf(made, 'Camera', 'Camera3D')?.follow === entityNamed(made, 'Hero')?.id &&
      entityNamed(made, 'Floor') !== undefined &&
      hero0.n > 40 &&
      hero1.n > 10 && // seen from the side, and an arm that swings covers part of it
      near(hero0.x, 0.5, 0.06) &&
      near(hero1.x, 0.5, 0.12) &&
      near(hero0.y, hero1.y, 0.05) &&
      block0.n > 40 &&
      block1.x < block0.x - 0.1,
    `the hero (${hero0.n} points) at ${fix(hero0.x)}, ${fix(hero0.y)}, then (${hero1.n} points) ${fix(hero1.x)}, ${fix(hero1.y)} of the picture; the block (${block0.n} points) at ${fix(block0.x)}, then ${block1.n > 0 ? fix(block1.x) : 'out of sight'}`,
  );
  report.check(A, 'that run was clean', ed.problems.length === 0 && (await ed.violations()).length === 0, clean(ed));
  await context.close();
}

/** The character editor under a finger, on a phone held upright and on its side. */
export async function charactersTouch(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const A = 'characters (touch)';
  const { context, ed } = await openNew3D(browser, base, PHONE);
  const h = hands(ed);
  const cdp = await ed.page.createCDPSession();
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Pt[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })) });
  const finger = async (a: Pt, b: Pt): Promise<void> => {
    await touch('touchStart', [a]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [{ x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6 }]);
    await touch('touchEnd', []);
    await settle(ed);
  };
  await ed.list();
  await h.add('Person');
  await ed.side();
  await ed.press('.sheet button', 'Pose and animate');
  await ed.wait('.timeline');
  await settle(ed);
  /** How the screen is shared out, and which controls are too small, outside, or under another one. */
  const layout = () =>
    ed.page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)?.getBoundingClientRect() as DOMRect;
      const screen = { w: window.innerWidth, h: window.innerHeight };
      const bad: string[] = [];
      for (const b of document.querySelectorAll<HTMLElement>('.vp-bar button, .timeline button, .timeline select, .timeline input')) {
        const q = b.getBoundingClientRect();
        const name = b.getAttribute('aria-label') ?? b.textContent ?? '';
        if (q.width === 0) continue;
        if (q.width < 39.5 || q.height < 43.5) bad.push(`${name} is ${q.width.toFixed(0)} x ${q.height.toFixed(0)}`);
        if (q.left < -0.5 || q.top < -0.5 || q.right > screen.w + 0.5 || q.bottom > screen.h + 0.5) bad.push(`${name} is outside the screen`);
        else if (!(b as HTMLButtonElement).disabled) {
          const over = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
          if (over !== b && !b.contains(over)) bad.push(`${name} is under ${over?.className || over?.tagName}`);
        }
      }
      const [area, line] = [r('.vp-area'), r('.timeline')];
      return {
        area: area.height / screen.h,
        wide: area.width / screen.w,
        line: line.height / screen.h,
        bad,
        sheet: document.querySelector('.sheet') !== null,
        over: document.documentElement.scrollWidth - screen.w,
      };
    });
  const upright = await layout();
  const start = await shown(ed);
  const ys = [...start.bones.values()].flatMap((b) => [b.joint.y, b.end.y]);
  report.check(
    A,
    'on a phone the panel closes when the animating starts; the character is seen whole over the timeline; every control can be pressed with a finger',
    !upright.sheet &&
      upright.area > 0.4 &&
      upright.bad.length === 0 &&
      upright.over <= 0 &&
      Math.min(...ys) > start.box.top &&
      Math.max(...ys) < start.box.bottom,
    `the scene has ${fix(upright.area * 100, 0)} % of the height, the timeline ${fix(upright.line * 100, 0)} %; ${upright.bad.join('; ') || 'no control is too small, hidden or outside'}`,
  );

  const arm = bone(start, 'left arm');
  const from = along(arm, 0.8);
  const reach = Math.hypot(from.x - arm.joint.x, from.y - arm.joint.y);
  const side = arm.joint.x < bone(start, 'right arm').joint.x ? -1 : 1;
  const to = { x: arm.joint.x + side * reach, y: arm.joint.y };
  const before = JSON.stringify(clipOf(await ed.saved(), 'Person', 'idle'));
  await finger(from, to);
  const after = await shown(ed);
  const stored = clipOf(await ed.savedUntil((p) => JSON.stringify(clipOf(p, 'Person', 'idle')) !== before), 'Person', 'idle');
  const now = bone(after, 'left arm');
  const missed = apart(angle(now.joint, now.end), angle(arm.joint, to));
  report.check(
    A,
    'dragging an arm with a finger turns it to where the finger is, and makes a key',
    missed < 2 && JSON.stringify(stored) !== before && valueAt(stored, 'left arm', 'rotation.z', 0) !== undefined,
    `the arm is ${fix(missed)} degrees off the finger`,
  );
  await ed.page.screenshot({ path: shotPath('characters-phone.png') });

  // A finger on the ruler scrubs through the movement; then it plays.
  await h.movement('walk');
  const [a, b] = [await h.at(0.1), await h.at(0.7)];
  await finger(a, b);
  const scrubbed = await shown(ed);
  const length = clipOf(await ed.saved(), 'Person', 'walk')?.duration ?? 1;
  await ed.click('.timeline button[aria-label="Play the movement"]');
  await sleep(350);
  const playing = await shown(ed);
  await ed.click('.timeline button[aria-label="Stop"]');
  await settle(ed);
  report.check(
    A,
    'a finger on the ruler goes through the movement, and the button plays and stops it',
    near(scrubbed.time, length * 0.7, length * 0.04) && playing.posing.endsWith('playing') && !(await shown(ed)).posing.endsWith('playing'),
    `${scrubbed.posing}, then ${playing.posing}`,
  );

  // On its side the screen is low: the timeline goes beside the scene or keeps small.
  await ed.page.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 2, isLandscape: true });
  await settle(ed);
  const low = await layout();
  const turned = await shown(ed);
  const seen = [...turned.bones.values()].flatMap((x) => [x.joint.y, x.end.y]);
  await ed.page.screenshot({ path: shotPath('characters-landscape.png') });
  report.check(
    A,
    'on a phone on its side the character is still seen whole beside its timeline, and every control can be pressed',
    low.area > 0.4 && low.bad.length === 0 && low.over <= 0 && Math.min(...seen) > turned.box.top && Math.max(...seen) < turned.box.bottom,
    `the scene has ${fix(low.area * 100, 0)} % of the height and ${fix(low.wide * 100, 0)} % of the width; ${low.bad.join('; ') || 'no control is too small, hidden or outside'}`,
  );
  report.check(
    A,
    'the phone run was clean: no console errors or warnings, no failed requests, no policy violations',
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await context.close();
}
