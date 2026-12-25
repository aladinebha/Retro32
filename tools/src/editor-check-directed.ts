/**
 * The cinematics that games are offered with, made in the Cinematic Studio (the `directed` group of `editor-check.ts`): headless Chrome, the real build, the
 * real engine. A scripted person opens the game, takes everything out of its cinematic and makes it again from the list of what happens in it, with nothing but the mouse and
 * the keyboard. What comes out has to be the cinematic that was there, in every number and every word.
 */
import type { CameraTrack, Cinematic, Track } from '@retro32/protocol/cinematic';
import type { Browser } from 'puppeteer-core';
import { addTrack, drawn, field, goTo, near, RULER } from './editor-check-films.ts';
import { openTemplate, playedUntil } from './editor-check-templates.ts';
import type { Ed, Report, SavedProject } from './editor-kit.ts';
import { shotPath } from './editor-kit.ts';

const A = 'cinematics';

type Values = Record<string, unknown>;
const filmOf = (p: SavedProject | undefined): Cinematic | undefined => (p as { cinematics?: Cinematic[] } | undefined)?.cinematics?.[0];

const KIND: Readonly<Record<Track['type'], string>> = {
  camera: 'Camera',
  move: 'Something moves',
  clip: 'Somebody plays a clip',
  text: 'Words',
  sound: 'Sound and music',
  show: 'Something appears',
  look: 'Light and look',
  event: 'Events',
};

/** What two values have that is not the same, as paths into them. Numbers that were typed in degrees come back as radians. */
function unlike(a: unknown, b: unknown, path = ''): string[] {
  if (typeof a === 'number' && typeof b === 'number') return near(a, b, 1e-4) ? [] : [`${path}: ${a} and not ${b}`];
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object')
    return a === b ? [] : [`${path}: ${JSON.stringify(a)} and not ${JSON.stringify(b)}`];
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...names].flatMap((n) => unlike((a as Values)[n], (b as Values)[n], `${path}/${n}`));
}

class Director {
  readonly ed: Ed;
  readonly length: number;
  /** How often something was pressed, typed or chosen. */
  acts = 0;

  constructor(ed: Ed, length: number) {
    this.ed = ed;
    this.length = length;
  }

  /** Does something, and waits until the cinematic that is kept has changed by it. */
  async does(act: () => Promise<unknown>): Promise<void> {
    const before = JSON.stringify(filmOf(await this.ed.saved()));
    await act();
    this.acts++;
    const after = await this.ed.savedUntil((p) => JSON.stringify(filmOf(p)) !== before);
    if (JSON.stringify(filmOf(after)) === before) throw new Error(`nothing has changed: ${act}`);
    await this.ed.frames(2);
  }

  /** Presses the timeline where a time stands. It is there as soon as there is a track: the first one begins where the cinematic was opened. */
  async goTo(time: number): Promise<void> {
    if (await this.ed.page.$(RULER)) await goTo(this.ed, time, this.length);
  }

  /** Writes one value into its field, unless it is there already. */
  async write(name: string, value: string | number | boolean): Promise<void> {
    const { page } = this.ed;
    let at = field(name);
    if (await page.$(`${at}[type="color"]`)) at = field(`${name}-hex`);
    await this.ed.wait(at);
    const now = await page.$eval(at, (e) => ({
      kind: e.tagName === 'INPUT' ? (e as HTMLInputElement).type : e.tagName,
      value: (e as HTMLInputElement).type === 'checkbox' ? String((e as HTMLInputElement).checked) : (e as HTMLInputElement).value,
    }));
    if (now.value === String(value)) return;
    await this.does(async () => {
      if (now.kind === 'SELECT') await page.select(at, String(value));
      else if (now.kind === 'checkbox') await page.click(at);
      else if (now.kind === 'TEXTAREA') {
        await page.click(at, { clickCount: 3 });
        await page.keyboard.type(String(value));
        await page.keyboard.press('Tab');
      } else await this.ed.type(at, String(value));
    });
  }

  /** Writes everything that a part has into its fields, and takes away what the studio has written and the part does not have. */
  async fill(scope: string, part: object, has: Values, turns: readonly string[] = []): Promise<void> {
    for (const [name, value] of Object.entries(part)) {
      if (Array.isArray(value)) for (const [i, v] of value.entries()) await this.write(`${scope}.${name}${i === 0 ? '' : `-${i}`}`, v);
      else if (typeof value === 'object' && value !== null) await this.fill(`${scope}.${name}`, value, {});
      else await this.write(`${scope}.${name}`, turns.includes(name) ? (Number(value) * 180) / Math.PI : value);
    }
    for (const name of Object.keys(has).filter((n) => n !== 'keys' && !(n in part))) {
      const row = await this.ed.page.$(`.field-row:has(${field(`${scope}.${name}`)}) button.reset`);
      if (!row) throw new Error(`${scope}.${name} cannot be taken away`);
      await this.does(() => row.click());
    }
  }

  async track(id: string): Promise<Track> {
    const track = filmOf(await this.ed.saved())?.tracks.find((t) => t.id === id);
    if (!track) throw new Error(`there is no track ${id}`);
    return track;
  }

  /** The part of a track that begins at a time, as it is kept. */
  async part(id: string, time: number): Promise<Values> {
    const t = await this.track(id);
    const list: readonly { time: number }[] = t.type === 'camera' ? t.shots : 'keys' in t ? t.keys : t.items;
    return { ...list.find((x) => near(x.time, time, 0.06)) };
  }

  async camera(track: CameraTrack, both: boolean): Promise<void> {
    const { ed } = this;
    for (const [i, { keys, ...shot }] of track.shots.entries()) {
      await this.goTo(shot.time);
      if (i === 0) await this.does(() => addTrack(ed, both ? `Camera in ${track.view?.toUpperCase()}` : 'Camera'));
      else await this.does(() => ed.click('button[aria-label="Add here: Cut"]'));
      await this.fill('shot', shot, {});
      if (i === 0 && track.back !== undefined) await this.write('track.back', track.back);
      for (const [n, key] of keys.entries()) {
        await this.goTo(shot.time + key.time);
        const press = (): Promise<void> => ed.click('button[aria-label="Key here"]');
        // The first key is there already: it is only chosen.
        if (n === 0) await press();
        else await this.does(press);
        await ed.wait(field('camera.time'));
        const made = ((await this.track(track.id)) as CameraTrack).shots[i]?.keys[n];
        await this.fill('camera', key, { ...made }, ['rotation', 'roll']);
      }
    }
  }

  async others(track: Exclude<Track, CameraTrack>, thing: string | undefined): Promise<void> {
    const { ed } = this;
    const list = 'keys' in track ? track.keys : track.items;
    for (const [i, part] of list.entries()) {
      await this.goTo(part.time);
      if (i === 0) await this.does(() => addTrack(ed, KIND[track.type], thing));
      else await this.does(() => ed.click(`button[aria-label^="Add here: "]`));
      if (i === 0 && 'interpolation' in track && track.interpolation) await this.write('track.interpolation', track.interpolation);
      const { id: _, ...values } = part as { id?: string };
      const { id: __, ...made } = await this.part(track.id, part.time);
      await this.fill(track.type, values, made, ['rotation']);
    }
  }
}

async function again(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string, title: string, film: string): Promise<void> {
  const ed = await openTemplate(browser, base, title, false);
  await ed.place('animate');
  await ed.press('.panel.list button', film);
  await drawn(ed);
  const p0 = await ed.savedUntil((p) => filmOf(p) !== undefined);
  const wanted = filmOf(p0) as Cinematic;
  // The dialogue names it, so it stays, and everything in it goes: the tracks, and the bars.
  const d = new Director(ed, wanted.seconds);
  for (const _ of wanted.tracks) {
    await ed.click('.tl-names button');
    await d.does(() => ed.press('.film-panel button', 'Delete the track'));
  }
  if (wanted.bars !== undefined) await d.does(() => ed.click(`.field-row:has(${field('film.bars')}) button.reset`));
  const empty = filmOf(await ed.saved());
  if (empty?.tracks.length !== 0 || empty.bars !== undefined) throw new Error(`${film} is not empty: ${JSON.stringify(empty)}`);
  d.acts = 0;

  if (wanted.bars !== undefined) await d.write('film.bars', wanted.bars);
  const names = new Map(p0?.scenes.find((s) => s.id === wanted.scene)?.entities.map((e) => [e.id, e.name]));
  const both = (p0 as { kind?: string } | undefined)?.kind === 'hybrid';
  for (const t of wanted.tracks) {
    if (t.type === 'camera') await d.camera(t, both);
    else await d.others(t, 'entity' in t ? names.get(t.entity) : undefined);
  }
  await drawn(ed);
  await ed.page.screenshot({ path: shotPath(`directed-${wanted.id}.png`) });
  const p1 = await ed.saved();
  const wrong = unlike(filmOf(p1), wanted);
  report.check(
    A,
    `${title}: "${film}" is made again in the studio with the mouse and the keyboard alone, and is the same in every number and word`,
    wrong.length === 0 && unlike(p1?.scenes, p0?.scenes).length === 0,
    wrong.length > 0 ? wrong.slice(0, 6).join('; ') : `${wanted.tracks.length} tracks, ${d.acts} changes`,
  );

  // The dialogue that plays it names it, and it has the name again that it had.
  await ed.page.focus(RULER);
  await ed.page.keyboard.press('Home');
  await drawn(ed);
  await ed.press('.film .vp-bar button', 'In the game');
  await ed.wait('.play-stage');
  const seen = await playedUntil(ed, (s) => s.tick > wanted.seconds * 60 + 60, 60_000);
  report.check(
    A,
    `${title}: the game begins with it, and runs on after its end`,
    seen.phase === 'running' && seen.tick > wanted.seconds * 60,
    `${seen.phase} at step ${seen.tick}`,
  );
  report.check(
    A,
    `${title}: no console errors or warnings, no failed requests, no policy violations`,
    ed.problems.length === 0 && (await ed.violations()).length === 0,
    clean(ed),
  );
  await ed.page.browserContext().close();
}

export async function directed(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  await again(browser, base, report, clean, 'Moon Under the Hill', 'The moon falls');
  await again(browser, base, report, clean, 'Where the Wind Sleeps', 'Where she sleeps');
}
