/**
 * Checks of the Cinematic Studio (the `films` group of `editor-check.ts`): headless Chrome, the real build, the real engine. A scripted person makes a
 * cinematic in a 2D game and one in a 2D + 3D game with the mouse, the keys and the fields, watches both, and plays the first one in the game; looks
 * through one of two minutes; and makes one with their fingers on a phone-sized screen.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Cinematic, Track } from '@retro32/protocol/cinematic';
import type { Browser } from 'puppeteer-core';
import { inPage, loudest, METER } from './editor-check-sounds.ts';
import { openTemplate, playedUntil, playing } from './editor-check-templates.ts';
import { chooseFile, rawZip } from './editor-check-zip.ts';
import { type Ed, openEditor, type Report, root, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'cinematics';

const AREA = '.film .vp-area';
export const RULER = '.tl-ruler';
/** The cinematic that is made here: the games that it is made in have one already. */
const OFFERED = ['the-moon-falls', 'where-she-sleeps'];
const filmIn = (p: SavedProject | undefined): Cinematic | undefined =>
  (p as { cinematics?: Cinematic[] } | undefined)?.cinematics?.find((c) => !OFFERED.includes(c.id));
const trackIn = <T extends Track['type']>(p: SavedProject | undefined, type: T): Extract<Track, { type: T }> | undefined =>
  filmIn(p)?.tracks.find((t) => t.type === type) as Extract<Track, { type: T }> | undefined;
export const field = (name: string): string => `[id="f-film-${name}"]`;
export const near = (a: number | undefined, b: number, within: number): boolean => a !== undefined && Math.abs(a - b) <= within;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Counts the sounds that are begun and end by themselves: the music of the scene is heard too. */
const COUNTER = `
  globalThis.__short = 0;
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...how) {
    if (!this.loop) globalThis.__short++;
    return start.apply(this, how);
  };
`;
export const boxOf = async (ed: Ed, selector: string): Promise<Box> => {
  const box = await (await ed.wait(selector)).boundingBox();
  if (!box) throw new Error(`${selector} is not on the page`);
  return box;
};

/** The moment that the timeline shows, and whether the picture shows it too. */
const time = (ed: Ed): Promise<number> => ed.page.$eval(RULER, (e) => Number(e.getAttribute('aria-valuenow')));
export const drawn = (ed: Ed): Promise<void> =>
  ed.until(
    () => {
      const [shown, wanted] = [document.querySelector<HTMLElement>('.film .vp-area')?.dataset.shown, document.querySelector('.tl-ruler')];
      return shown !== undefined && (!wanted || Number(shown) === Number(wanted.getAttribute('aria-valuenow')));
    },
    20_000,
    'the picture of the moment',
  );

/** Presses the ruler where a time stands. The ends of the lanes have 16 pixels of room. */
export const goTo = async (ed: Ed, seconds: number, length: number): Promise<void> => {
  const box = await boxOf(ed, RULER);
  await ed.page.mouse.click(box.x + 16 + ((box.width - 32) * seconds) / length, box.y + box.height / 2);
  await drawn(ed);
};

const drag = async (ed: Ed, from: { x: number; y: number }, by: { x: number; y: number }): Promise<void> => {
  const { mouse } = ed.page;
  await mouse.move(from.x, from.y);
  await mouse.down();
  await mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
  await ed.frames(3);
  await mouse.up();
};
const middle = (b: Box): { x: number; y: number } => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

/** Makes a cinematic by its button. */
export async function newFilm(ed: Ed, name: string): Promise<void> {
  await ed.place('animate');
  await ed.list();
  await ed.press('.panel.list button', 'New cinematic');
  await ed.wait('.dialog input');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('KeyA');
  await ed.page.keyboard.up('Control');
  await ed.page.keyboard.type(name);
  await ed.press('.dialog button.primary', 'Create');
  await drawn(ed);
}

/** Adds a track, and says what it is about when it is asked. */
export async function addTrack(ed: Ed, kind: string, thing?: string): Promise<void> {
  if (await ed.page.$('button[aria-label="Add a track"]')) await ed.click('button[aria-label="Add a track"]');
  await ed.press('.film-kinds .choice', kind);
  if (thing !== undefined) {
    const value = await ed.page.$$eval('#film-thing option', (list, wanted) => (list.find((o) => o.textContent === wanted) as HTMLOptionElement)?.value, thing);
    await ed.page.select('#film-thing', value ?? '');
    await ed.press('.film-which button', 'Add');
  }
  await ed.until(() => document.querySelector('.film-menu') === null, 5000, 'the list of tracks to close');
}

async function inTwoDimensions(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const ed = await openTemplate(browser, base, 'Moon Under the Hill', false, METER + COUNTER);
  await newFilm(ed, 'The hill');
  const p0 = await ed.savedUntil((p) => filmIn(p) !== undefined);
  const offered = await ed.page.$$eval('.film-kinds .choice strong', (l) => l.map((e) => e.textContent));
  await ed.page.screenshot({ path: shotPath('films-new.png') });
  report.check(
    A,
    '"New cinematic" asks for a name, shows the scene as the player sees it, and says what can happen in it',
    filmIn(p0)?.name === 'The hill' && filmIn(p0)?.tracks.length === 0 && offered.length === 8,
    `${filmIn(p0)?.id}, ${filmIn(p0)?.seconds} s; ${offered.join(', ')}`,
  );

  // -- the camera --
  await addTrack(ed, 'Camera');
  await goTo(ed, 4, 8);
  const p1 = await ed.savedUntil((p) => trackIn(p, 'camera') !== undefined);
  const from = trackIn(p1, 'camera')?.shots[0]?.keys[0];
  await drag(ed, middle(await boxOf(ed, AREA)), { x: 90, y: 60 });
  const p2 = await ed.savedUntil((p) => trackIn(p, 'camera')?.shots[0]?.keys.length === 2);
  const key = trackIn(p2, 'camera')?.shots[0]?.keys[1];
  const canvas = await boxOf(ed, `${AREA} canvas`);
  // The picture is 224 pixels high, and as high as the room for it.
  const perPixel = 224 / canvas.height;
  const went = [(from?.centre?.[0] ?? 0) - (key?.centre?.[0] ?? 0), (from?.centre?.[1] ?? 0) - (key?.centre?.[1] ?? 0)];
  await ed.page.screenshot({ path: shotPath('films-camera.png') });
  report.check(
    A,
    'a drag in the picture moves the camera as far as the hand goes and makes one key at that moment',
    key?.time === 4 && near(went[0], 90 * perPixel, 1) && near(went[1], 60 * perPixel, 1),
    `key at ${key?.time} s; the camera went ${went.map((n) => n.toFixed(1)).join(', ')} pixels of the game, the hand ${(90 * perPixel).toFixed(1)}, ${(60 * perPixel).toFixed(1)}`,
  );
  await ed.page.mouse.move(middle(canvas).x, middle(canvas).y);
  for (let i = 0; i < 4; i++) await ed.page.mouse.wheel({ deltaY: -100 });
  const p3 = await ed.savedUntil((p) => (trackIn(p, 'camera')?.shots[0]?.keys[1]?.zoom ?? 1) > 1.5);
  const zoom = trackIn(p3, 'camera')?.shots[0]?.keys[1]?.zoom;
  await ed.ctrl('z');
  const back = trackIn(await ed.savedUntil((p) => (trackIn(p, 'camera')?.shots[0]?.keys[1]?.zoom ?? 1) < 1.5), 'camera')?.shots[0]?.keys[1];
  report.check(
    A,
    'the wheel goes nearer, and four turns of it are one change: one "Undo" takes them back',
    near(zoom, Math.exp(0.6), 0.02) && back?.time === 4 && (back.zoom ?? 1) === 1,
    `zoom ${zoom}, after "Undo" ${back?.zoom ?? 1}, and the key is still there`,
  );

  // -- the timeline --
  const mark = await boxOf(ed, '.tl-key[data-mark="0.1"]');
  const second = (canvas.width > 0 ? (await boxOf(ed, RULER)).width - 32 : 0) / 8;
  await drag(ed, middle(mark), { x: 2 * second, y: 0 });
  const p4 = await ed.savedUntil((p) => (trackIn(p, 'camera')?.shots[0]?.keys[1]?.time ?? 4) > 5);
  const later = trackIn(p4, 'camera')?.shots[0]?.keys[1]?.time;
  await ed.page.focus(RULER);
  await ed.page.keyboard.down('Alt');
  await ed.page.keyboard.press('ArrowLeft');
  await ed.page.keyboard.up('Alt');
  const p5 = await ed.savedUntil((p) => (trackIn(p, 'camera')?.shots[0]?.keys[1]?.time ?? 9) < (later ?? 0));
  const nudged = trackIn(p5, 'camera')?.shots[0]?.keys[1]?.time;
  report.check(
    A,
    'a key is dragged along the timeline, and Alt with an arrow key takes it one step further',
    near(later, 6, 0.06) && near((later ?? 0) - (nudged ?? 0), 0.05, 0.001) && (await time(ed)) === nudged,
    `from 4 to ${later} s, then to ${nudged} s, which is also the moment that is shown`,
  );
  await goTo(ed, 5, 8);
  await ed.click('button[aria-label="Add here: Cut"]');
  await ed.savedUntil((p) => trackIn(p, 'camera')?.shots.length === 2);
  await ed.type(field('shot.name'), 'Nearer');
  await ed.type(field('shot.shake.strength'), '3');
  const cut = trackIn(await ed.savedUntil((p) => trackIn(p, 'camera')?.shots[1]?.shake !== undefined), 'camera')?.shots[1];
  report.check(
    A,
    '"Cut" begins another shot from where the camera is, and its fields give it a name and a shake',
    cut?.time === 5 && cut.name === 'Nearer' && cut.shake?.strength === 3 && cut.keys[0]?.centre !== undefined,
    JSON.stringify(cut),
  );

  // -- words --
  await goTo(ed, 1, 8);
  const quiet = await ed.pixels(await boxOf(ed, AREA));
  await addTrack(ed, 'Words', 'A new text for subtitles');
  const lines = field('text.text');
  await ed.wait(lines);
  await ed.page.click(lines, { clickCount: 3 });
  await ed.page.keyboard.type('Once, the moon fell down.');
  await ed.page.keyboard.press('Tab');
  await ed.savedUntil((p) => trackIn(p, 'text')?.items[0]?.text === 'Once, the moon fell down.');
  const bar = await boxOf(ed, '.tl-span.sizes');
  await drag(ed, { x: bar.x + bar.width - 2, y: bar.y + bar.height / 2 }, { x: second, y: 0 });
  const p6 = await ed.savedUntil((p) => (trackIn(p, 'text')?.items[0]?.seconds ?? 0) > 2.5);
  const line = trackIn(p6, 'text');
  await goTo(ed, 2.5, 8);
  await goTo(ed, 2, 8);
  await ed.page.screenshot({ path: shotPath('films-words.png') });
  const spoken = await ed.pixels(await boxOf(ed, AREA));
  const text = p6?.scenes[0]?.entities.find((e) => e.id === line?.entity);
  report.check(
    A,
    'a line is written in the inspector and made longer by its end on the timeline, on a text for subtitles that is made for it',
    line?.items[0]?.time === 1 && near(line.items[0].seconds, 3, 0.06) && /^Subtitles \d$/.test(text?.name ?? '') && differ(quiet, spoken) > 100,
    `${JSON.stringify(line?.items)} on "${text?.name}"; ${differ(quiet, spoken)} pixels are different`,
  );

  // -- somebody moves --
  await goTo(ed, 2, 8);
  const stood = await ed.savedUntil(() => true);
  await addTrack(ed, 'Something moves', 'Toad');
  await goTo(ed, 4, 8);
  const scale = 224 / (await boxOf(ed, `${AREA} canvas`)).height;
  await drag(ed, middle(await boxOf(ed, AREA)), { x: 70, y: 0 });
  const p7 = await ed.savedUntil((p) => trackIn(p, 'move')?.keys.length === 2);
  const steps = trackIn(p7, 'move')?.keys ?? [];
  const far = (steps[1]?.position?.[0] ?? 0) - (steps[0]?.position?.[0] ?? 0);
  report.check(
    A,
    'whoever moves is dragged in the picture, which makes a key; the scene itself stays as it is',
    steps[0]?.time === 2 && near(steps[1]?.time, 4, 0.06) && near(far, 70 * scale, 1) && JSON.stringify(stood?.scenes) === JSON.stringify(p7?.scenes),
    `${JSON.stringify(steps)}: ${far.toFixed(1)} pixels to the right, the hand ${(70 * scale).toFixed(1)}`,
  );

  // -- sound, an event, and the end --
  await goTo(ed, 0, 8);
  await addTrack(ed, 'Sound and music');
  // A short one, at the very beginning: it is easily lost while the sound of the page wakes up.
  await ed.page.select(field('sound.sound'), 'splash');
  await ed.savedUntil((p) => trackIn(p, 'sound')?.items[0]?.sound === 'splash');
  await addTrack(ed, 'Light and look');
  await goTo(ed, 1.5, 8);
  await ed.click('button[aria-label="Add here: Key"]');
  await ed.savedUntil((p) => trackIn(p, 'look')?.keys.length === 2);
  await ed.click('button[aria-label="Before"]');
  await ed.type(field('look.fade'), '1');
  const dark = trackIn(await ed.savedUntil((p) => trackIn(p, 'look')?.keys[0]?.fade === 1), 'look');
  await drawn(ed);
  await ed.frames(3);
  const black = await ed.pixels(shrunk(await boxOf(ed, `${AREA} canvas`)));
  report.check(
    A,
    'it begins in black: the picture is as dark as the key says, and "Before" goes from key to key',
    dark?.keys[0]?.time === 0 && (await time(ed)) === 0 && brightest(black) < 12,
    `${JSON.stringify(dark?.keys)}; the brightest part of the picture at 0 s is ${brightest(black)} of 255`,
  );

  // -- watching it --
  await ed.page.focus(AREA);
  await ed.page.keyboard.press('Space');
  const [began, startedAt] = [Date.now(), await time(ed)];
  const loud = await loudest(
    () => inPage(ed),
    (n) => n > 0.01,
    4000,
  );
  await sleep(1500);
  const short = await ed.page.evaluate(() => (globalThis as unknown as { __short: number }).__short);
  const [ran, clock] = [(await time(ed)) - startedAt, (Date.now() - began) / 1000];
  await ed.page.screenshot({ path: shotPath('films-playing.png') });
  await ed.until(() => document.querySelector('button[aria-label="Play the cinematic"]') !== null, 20_000, 'the end');
  report.check(
    A,
    'the space bar plays it at the speed of the clock, with the music of the scene and with a splash that begins with it, and it stops at its end',
    loud > 0.01 && short === 1 && near(ran, clock, 1) && (await time(ed)) === 8,
    `${ran.toFixed(2)} s of it in ${clock.toFixed(2)} s, peak ${loud.toFixed(3)}, ${short} short sound, stopped at ${await time(ed)} s`,
  );

  // -- in the game --
  await ed.press('.film .vp-bar button', 'In the game');
  await ed.wait('.play-stage');
  await playedUntil(ed, (s) => s.tick > 90, 30_000);
  await ed.page.screenshot({ path: shotPath('films-in-game.png') });
  const before = await playing(ed);
  await ed.press('button', 'Stop');
  await ed.wait('.editor.at-animate');
  const same = filmIn(await ed.saved());
  report.check(
    A,
    '"In the game" begins the game with it, "Stop" leads back to the studio, and the project does not say that it opens the scene',
    before.tick > 90 && same?.opens === undefined && (await ed.shown('.film')),
    `${before.phase} at step ${before.tick}; opens: ${same?.opens}`,
  );

  // -- all of it back --
  await ed.page.focus('.film .tl-ruler');
  for (let i = 0; i < 80 && (await ed.page.$('.film')); i++) {
    await ed.click('button[aria-label^="Undo"]');
    await ed.frames(1);
  }
  const p9 = await ed.savedUntil((p) => filmIn(p) === undefined);
  const { cinematics: _, ...left } = (p9 ?? {}) as SavedProject & { cinematics?: unknown };
  report.check(
    A,
    '"Undo" takes everything back to the game as it was, and the studio closes with its cinematic',
    filmIn(p9) === undefined && left.scenes?.[0]?.entities.filter((e) => e.name.startsWith('Subtitles')).length === 1 && !(await ed.shown('.film')),
    `${filmIn(p9) === undefined ? 'no cinematic' : 'a cinematic'} is left, and ${left.scenes?.[0]?.entities.length} things in the scene`,
  );
  await done(ed, report, clean, '2D');
}

async function inThreeDimensions(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const ed = await openTemplate(browser, base, 'Where the Wind Sleeps', false);
  await newFilm(ed, 'The mill');
  await addTrack(ed, 'Camera in 3D');
  const p1 = await ed.savedUntil((p) => trackIn(p, 'camera') !== undefined);
  const start = trackIn(p1, 'camera')?.shots[0]?.keys[0];
  await goTo(ed, 4, 8);
  await drag(ed, middle(await boxOf(ed, AREA)), { x: 120, y: 0 });
  const p2 = await ed.savedUntil((p) => trackIn(p, 'camera')?.shots[0]?.keys.length === 2);
  const round = trackIn(p2, 'camera')?.shots[0]?.keys[1];
  const away = (k: typeof start): number => Math.hypot(...[0, 1, 2].map((i) => (k?.eye?.[i] ?? 0) - (k?.target?.[i] ?? 0)));
  const gone = Math.hypot(...[0, 1, 2].map((i) => (round?.eye?.[i] ?? 0) - (start?.eye?.[i] ?? 0)));
  report.check(
    A,
    'in 3D a drag goes around what the camera looks at, as far away as before',
    near(away(round), away(start), 0.02) && gone > 1 && near(round?.eye?.[1], start?.eye?.[1] ?? 0, 0.02),
    `${away(start).toFixed(2)} and ${away(round).toFixed(2)} metres away, the camera itself went ${gone.toFixed(2)} metres`,
  );
  await addTrack(ed, 'Something moves', 'Hero');
  await goTo(ed, 6, 8);
  await drag(ed, middle(await boxOf(ed, AREA)), { x: 60, y: 30 });
  const p3 = await ed.savedUntil((p) => trackIn(p, 'move')?.keys.length === 2);
  const [a, b] = trackIn(p3, 'move')?.keys ?? [];
  await ed.page.screenshot({ path: shotPath('films-3d.png') });
  const over = Math.hypot((b?.position?.[0] ?? 0) - (a?.position?.[0] ?? 0), (b?.position?.[2] ?? 0) - (a?.position?.[2] ?? 0));
  report.check(
    A,
    'in 3D a drag moves somebody over the ground, and not up or down',
    over > 0.2 && near(b?.position?.[1], a?.position?.[1] ?? 0, 1e-6),
    `${over.toFixed(2)} metres over the ground, height ${a?.position?.[1]} and ${b?.position?.[1]}`,
  );
  await addTrack(ed, 'Somebody plays a clip', 'Hero');
  const clips = await ed.page.$$eval(`${field('clip.clip')} option`, (l) => l.map((o) => o.textContent));
  const p4 = await ed.savedUntil((p) => trackIn(p, 'clip') !== undefined);
  report.check(A, 'whoever has movements is offered them', clips.length >= 5 && clips.includes(trackIn(p4, 'clip')?.items[0]?.clip ?? ''), clips.join(', '));
  await done(ed, report, clean, '3D');
}

/** Two minutes with nine tracks: the recorded cinematic of six seconds, twenty times one after another. */
function twoMinutes(): string {
  const project = JSON.parse(readFileSync(`${root}tests/games/the-crossing/project.json`, 'utf8')) as { cinematics: Cinematic[] };
  const [one, ...others] = project.cinematics as [Cinematic, ...Cinematic[]];
  const tracks = one.tracks.map((t) => {
    const key = t.type === 'camera' ? 'shots' : 'keys' in t ? 'keys' : 'items';
    const list = (t as unknown as Record<string, { time: number }[]>)[key] ?? [];
    const all = Array.from({ length: 20 }, (_, n) =>
      list
        .filter((x) => x.time < 6)
        .map((x) => {
          const { id: __, ...rest } = x as { id?: string; time: number };
          return { ...rest, time: Math.round((x.time + n * 6) * 1000) / 1000 };
        }),
    ).flat();
    return { ...t, [key]: all };
  });
  return JSON.stringify({ ...project, cinematics: [{ ...one, name: 'Two minutes', seconds: 120, tracks }, ...others] });
}

async function long(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base);
  await ed.wait('.library');
  const path = join(mkdtempSync(join(tmpdir(), 'r32-films-')), 'long.zip');
  writeFileSync(path, rawZip([{ name: 'project.json', data: Buffer.from(twoMinutes()), deflate: true }]));
  await chooseFile(ed, () => ed.press('button', 'Open a file'), path);
  await ed.wait('.editor .workspace');
  await ed.place('animate');
  await ed.press('.panel.list button', 'Two minutes');
  await drawn(ed);
  const lanes = await ed.page.$$eval('.tl-lane', (l) => l.length);
  const marks = await ed.page.$$eval('.tl-lane .tl-key, .tl-lane .tl-span', (l) => l.length);
  const box = await boxOf(ed, RULER);
  // From the moment that the hand is somewhere else until the picture of that moment is there, in the page's own clock.
  await ed.page.evaluate(() => {
    const seen: number[] = [];
    let asked: number | undefined;
    (globalThis as unknown as { __waits: number[] }).__waits = seen;
    document.querySelector('.tl-times')?.addEventListener('pointermove', () => (asked ??= performance.now()), true);
    const area = document.querySelector('.film .vp-area') as HTMLElement;
    new MutationObserver(() => {
      if (asked !== undefined) seen.push(performance.now() - asked);
      asked = undefined;
    }).observe(area, { attributeFilter: ['data-shown'] });
  });
  const { mouse } = ed.page;
  await mouse.move(box.x + 20, box.y + box.height / 2);
  await mouse.down();
  for (let i = 0; i < 90; i++) {
    // There and back, in steps that are not even: nothing can be prepared for it.
    const x = 0.5 + 0.48 * Math.sin(i * 0.9);
    await mouse.move(box.x + 16 + (box.width - 32) * x, box.y + box.height / 2);
    await ed.frames(1);
  }
  await mouse.up();
  await drawn(ed);
  await ed.page.screenshot({ path: shotPath('films-long.png') });
  const waits = (await ed.page.evaluate(() => (globalThis as unknown as { __waits: number[] }).__waits)).sort((a, b) => a - b);
  const at = (part: number): number => waits[Math.min(waits.length - 1, Math.floor(waits.length * part))] ?? Number.POSITIVE_INFINITY;
  report.check(
    A,
    'two minutes with nine tracks are looked through without delay: while the hand moves along them, the picture follows',
    lanes >= 8 && marks > 300 && waits.length >= 60 && at(0.5) < 50 && at(0.95) < 120,
    `${lanes} lanes with ${marks} marks; ${waits.length} pictures, from the hand to the picture ${at(0.5).toFixed(0)} ms in the middle, ${at(0.95).toFixed(0)} ms for 95 of 100 (drawn without a graphics card)`,
  );
  const wide = await boxOf(ed, '.tl-times');
  for (let i = 0; i < 3; i++) await ed.click('button[aria-label="Show it larger"]');
  const wider = await boxOf(ed, '.tl-times');
  await ed.page.focus(RULER);
  await ed.page.keyboard.press('End');
  await drawn(ed);
  const inSight = await ed.page.evaluate(() => {
    const [line, room] = [document.querySelector('.tl-now'), document.querySelector('.tl-lanes')].map((e) => e?.getBoundingClientRect());
    return line !== undefined && room !== undefined && line.left > room.left && line.right <= room.right;
  });
  report.check(
    A,
    'the timeline is shown larger, and the moment stays in sight',
    near(wider.width / wide.width, 3, 0.05) && inSight,
    `${wide.width.toFixed(0)} pixels wide, then ${wider.width.toFixed(0)}`,
  );
  await done(ed, report, clean, 'long');
}

async function onPhone(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const ed = await openTemplate(browser, base, 'Moon Under the Hill', true);
  await newFilm(ed, 'With a finger');
  await addTrack(ed, 'Camera');
  await ed.savedUntil((p) => trackIn(p, 'camera') !== undefined);
  const { touchscreen } = ed.page;
  const ruler = await boxOf(ed, RULER);
  await touchscreen.tap(ruler.x + 16 + (ruler.width - 32) / 2, ruler.y + ruler.height / 2);
  await drawn(ed);
  const cdp = await ed.page.createCDPSession();
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]): Promise<void> =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ ...p, id: i + 1 })) });
  const c = middle(await boxOf(ed, AREA));
  const apart = (d: number): { x: number; y: number }[] => [
    { x: c.x - d, y: c.y },
    { x: c.x + d, y: c.y },
  ];
  await touch('touchStart', [apart(40)[0] as { x: number; y: number }]);
  await touch('touchStart', apart(40));
  for (let i = 1; i <= 6; i++) await touch('touchMove', apart(40 + i * 10));
  await ed.frames(3);
  await touch('touchEnd', []);
  const p1 = await ed.savedUntil((p) => trackIn(p, 'camera')?.shots[0]?.keys.length === 2);
  const key = trackIn(p1, 'camera')?.shots[0]?.keys[1];
  await addTrack(ed, 'Words', 'A new text for subtitles');
  await ed.savedUntil((p) => trackIn(p, 'text') !== undefined);
  await ed.page.screenshot({ path: shotPath('films-phone.png') });
  const small = await ed.page.$$eval('.film button', (l) =>
    l
      .filter((e) => (e as HTMLElement).checkVisibility())
      .map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent, box: e.getBoundingClientRect() }))
      .filter(({ box }) => box.width < 44 || box.height < 44 || box.left < 0 || box.right > innerWidth)
      .map(({ name, box }) => `${name} ${box.width.toFixed(0)}x${box.height.toFixed(0)}`),
  );
  report.check(
    A,
    'on a phone two fingers go nearer, a line is added with taps, and every button is large enough and on the screen',
    key?.time === 4 && near(key.zoom, 2.5, 0.05) && trackIn(await ed.saved(), 'text')?.items.length === 1 && small.length === 0,
    `zoom ${key?.zoom} at ${key?.time} s; too small or outside: ${small.join(', ') || 'none'}`,
  );
  await done(ed, report, clean, 'phone');
}

type Seen = Awaited<ReturnType<Ed['pixels']>>;
const differ = (a: Seen, b: Seen): number => {
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) if ([0, 1, 2].some((k) => Math.abs((a.data[i + k] ?? 0) - (b.data[i + k] ?? 0)) > 24)) n++;
  return n;
};
const brightest = (p: Seen): number => {
  let most = 0;
  for (let i = 0; i < p.data.length; i++) if (i % 4 !== 3) most = Math.max(most, p.data[i] ?? 0);
  return most;
};
/** The lower half of the picture: over the upper one are the buttons of the studio. */
const shrunk = (b: Box): Box => ({ x: b.x + b.width * 0.3, y: b.y + b.height * 0.4, width: b.width * 0.4, height: b.height * 0.5 });

async function done(ed: Ed, report: Report, clean: (ed: Ed) => string, what: string): Promise<void> {
  report.check(
    A,
    `${what}: no console errors or warnings, no failed requests, no policy violations`,
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await ed.page.browserContext().close();
}

export async function films(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  await inTwoDimensions(browser, base, report, clean);
  await inThreeDimensions(browser, base, report, clean);
  await long(browser, base, report, clean);
  await onPhone(browser, base, report, clean);
}
