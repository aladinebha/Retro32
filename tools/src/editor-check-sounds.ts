/**
 * Checks of sounds in the editor, in a real browser (the `sounds` group of `editor-check.ts`). A scripted person adds sounds of the engine and files of
 * their own, listens, changes them, makes one the music of the scene, writes one into a dialogue, and plays the game. A meter on every loudspeaker of the
 * page and of the game's frame says whether anything is heard and how loud; whether it sounds good is for a person to say.
 */
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64OfBytes, bytesOfBase64, encodeWav, soundFileInfo } from '@retro32/runtime';
import type { Browser, CDPSession } from 'puppeteer-core';
import { readZip } from '../../editor/src/zip.ts';
import { chooseFile, downloadsTo, newDownload, snapshot } from './editor-check-zip.ts';
import { type Ed, entityNamed, openEditor, PHONE, type Report, root, type SavedProject, shotPath, sleep } from './editor-kit.ts';

const A = 'sounds';

/** Puts a meter beside everything that goes to a loudspeaker. `__loud()` is the loudest sample of the last moment. */
const METER = `
  const meters = [];
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...more) {
    if (to instanceof AudioDestinationNode && this.context instanceof AudioContext) {
      const meter = this.context.createAnalyser();
      meter.fftSize = 16384;
      connect.call(this, meter);
      meters.push(meter);
    }
    return connect.call(this, to, ...more);
  };
  globalThis.__loud = () => Math.max(0, ...meters.map((m) => {
    if (m.context.state !== 'running') return 0;
    const data = new Float32Array(m.fftSize);
    m.getFloatTimeDomainData(data);
    return data.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  }));
`;

interface StoredSound {
  id: string;
  kind: string;
  source: string;
  group?: string;
  volume?: number;
  seconds?: number;
  tone?: { layers: { from: number }[] };
}
type Sounding = SavedProject & { assets?: StoredSound[]; story?: { characters?: { id: string; voice?: string }[] } };
const soundIn = (p: SavedProject | undefined, id: string): StoredSound | undefined => (p as Sounding | undefined)?.assets?.find((a) => a.id === id);
const sceneSound = (p: SavedProject | undefined): { music?: string } | undefined => (p?.scenes[0] as { sound?: { music?: string } } | undefined)?.sound;

const inPage = (ed: Ed): Promise<number> => ed.page.evaluate(() => (globalThis as unknown as { __loud(): number }).__loud());

/** The loudest moment within `ms`, or as soon as there was one that satisfies `ok`. */
async function loudest(read: () => Promise<number>, ok: (n: number) => boolean, ms = 6000): Promise<number> {
  let last = 0;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) {
    last = await read();
    if (ok(last)) return last;
  }
  return last;
}

async function open(browser: Browser, base: string, viewport?: typeof PHONE): Promise<Ed> {
  const context = await browser.createBrowserContext();
  const ed = await openEditor(context, base, { before: METER, ...(viewport ? { viewport } : {}) });
  ed.page.on('dialog', (d) => void d.accept().catch(() => undefined));
  await ed.wait('.library');
  await ed.press('button', 'New project');
  await ed.press('.dialog button.choice', 'Empty 2D game');
  await ed.wait('.editor .workspace');
  return ed;
}

/** The frame of the game that runs in the editor, which is a page of its own for the browser. */
async function gameOf(ed: Ed): Promise<{ loud(): Promise<number>; close(): Promise<void> }> {
  const target = await ed.page
    .browser()
    .waitForTarget((t) => t.url().includes('/run.html') && t.browserContext() === ed.page.browserContext(), { timeout: 20_000 });
  const at: CDPSession = await target.createCDPSession();
  return {
    loud: async () => Number((await at.send('Runtime.evaluate', { expression: '__loud()', returnByValue: true })).result.value ?? 0),
    close: () => at.detach().catch(() => undefined),
  };
}

const drop = (ed: Ed, name: string, type: string, data: string): Promise<void> =>
  ed.page.evaluate(
    (n, t, d) => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], n, { type: t }));
      document.body.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    name,
    type,
    data,
  );

const choose = async (ed: Ed, selector: string, value: string): Promise<void> => {
  await ed.wait(selector);
  await ed.page.select(selector, value);
};

export async function sounds(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'r32-sounds-'));
  const ed = await open(browser, base);

  // -- sounds of the engine --
  await ed.press('.seg button', 'Assets');
  await ed.press('.toolbar button', 'Add sound');
  await ed.waitText('.dialog h2', 'Add a sound');
  const offered = await ed.page.$$eval('.builtin[data-preset]', (els) => els.length);
  await ed.click('button[aria-label="Listen to Adventure"]');
  const music = await loudest(
    () => inPage(ed),
    (n) => n > 0.05,
    20_000,
  );
  const stops = await ed.page.$$eval('.listen[aria-pressed="true"]', (els) => els.map((e) => e.getAttribute('aria-label')));
  await ed.page.screenshot({ path: shotPath('sounds-add.png') });
  report.check(
    A,
    'the sheet offers 34 sounds, and a press on one plays it before it is in the project',
    offered === 34 && music > 0.05 && stops.join() === 'Stop Adventure',
    `${offered} offered, peak ${music.toFixed(3)}, ${stops.join()}`,
  );
  await ed.click('button[aria-label="Listen to Coin"]');
  await ed.until(() => document.querySelector('.listen[aria-pressed="true"]') === null, 8000, 'the coin to be over');
  const over = await loudest(
    () => inPage(ed),
    (n) => n < 0.001,
  );
  report.check(A, 'another one ends it, and a short one is over by itself', over < 0.001, `peak afterwards ${over.toFixed(4)}`);
  for (const name of ['Coin', 'Adventure', 'Low voice'])
    if (await ed.page.$(`button[aria-label="Add ${name}"]`)) await ed.click(`button[aria-label="Add ${name}"]`);
  await ed.press('.dialog button.primary', 'Done');
  const p1 = await ed.savedUntil((p) => soundIn(p, 'coin') !== undefined && soundIn(p, 'adventure') !== undefined);
  report.check(
    A,
    'added sounds are in the project as recipes, without a file',
    soundIn(p1, 'coin')?.source === 'builtin:tone' && soundIn(p1, 'adventure')?.source === 'builtin:tune',
    JSON.stringify([soundIn(p1, 'coin')?.source, soundIn(p1, 'adventure')?.source]),
  );

  // -- one is changed --
  if ((await ed.page.$('li[data-asset="coin"] .asset-detail')) === null) await ed.click('li[data-asset="coin"] .asset-open');
  await ed.wait('.sound-shape[data-drawn="yes"]');
  const was = soundIn(p1, 'coin')?.tone?.layers[0]?.from ?? 0;
  await ed.press('.asset-detail button', 'Higher');
  const heard = await loudest(
    () => inPage(ed),
    (n) => n > 0.05,
  );
  const p2 = await ed.savedUntil((p) => soundIn(p, 'coin')?.tone?.layers[0]?.from !== was);
  const now = soundIn(p2, 'coin')?.tone?.layers[0]?.from ?? 0;
  await ed.type('#sound-volume-coin', '0.5');
  const p3 = await ed.savedUntil((p) => soundIn(p, 'coin')?.volume === 0.5);
  const fits = await ed.page.$$eval('.panel.scene .panel-body, .asset-detail', (els) => els.every((e) => e.scrollWidth <= e.clientWidth + 1));
  await ed.page.screenshot({ path: shotPath('sounds-detail.png') });
  report.check(
    A,
    '"Higher" makes a sound a whole tone higher and plays it at once; its loudness is a number, and all of it fits the panel',
    fits && Math.abs(now / was - 2 ** (1 / 6)) < 0.002 && heard > 0.05 && soundIn(p3, 'coin')?.volume === 0.5,
    `${was} Hz is ${now} Hz, peak ${heard.toFixed(3)}, volume ${soundIn(p3, 'coin')?.volume}, fits ${fits}`,
  );
  await ed.ctrl('Z');
  await ed.ctrl('Z');
  const p4 = await ed.savedUntil((p) => soundIn(p, 'coin')?.tone?.layers[0]?.from === was);
  report.check(
    A,
    'both can be undone',
    soundIn(p4, 'coin')?.tone?.layers[0]?.from === was && soundIn(p4, 'coin')?.volume === soundIn(p1, 'coin')?.volume,
    `${was} Hz`,
  );

  // -- files of one's own --
  const beep = Float32Array.from({ length: 22_050 }, (_, i) => Math.sin((i * 2 * Math.PI * 440) / 44_100) * 0.8);
  const wav = join(dir, 'Door Creak (2).wav');
  writeFileSync(wav, encodeWav([beep, beep], 44_100));
  await ed.press('.toolbar button', 'Add sound');
  await chooseFile(ed, () => ed.press('.dialog button', 'Choose a file'), wav);
  await drop(ed, 'bird.mp3', 'audio/mpeg', readFileSync(`${root}tests/fixtures/sounds/beep.mp3`).toString('base64'));
  await drop(ed, 'broken.wav', 'audio/wav', Buffer.from('this is no sound at all').toString('base64'));
  await ed.waitText('.toast', 'broken.wav is not a sound');
  const p5 = await ed.savedUntil((p) => soundIn(p, 'door-creak-2') !== undefined && soundIn(p, 'bird') !== undefined);
  const door = soundFileInfo(bytesOfBase64(await ed.readFile('assets/door-creak-2.wav')) as Uint8Array);
  report.check(
    A,
    'a WAV file that is chosen and an MP3 file that is dropped become sounds of the project; one that is no sound is refused by name',
    soundIn(p5, 'door-creak-2')?.source === 'assets/door-creak-2.wav' &&
      soundIn(p5, 'bird')?.source === 'assets/bird.mp3' &&
      door.rate === 32_000 &&
      door.channels === 1 &&
      soundIn(p5, 'door-creak-2')?.seconds === 0.5,
    JSON.stringify({ door, bird: soundIn(p5, 'bird') }),
  );
  for (const id of ['door-creak-2', 'bird']) {
    await ed.click(`li[data-asset="${id}"] > .listen`);
    const loud = await loudest(
      () => inPage(ed),
      (n) => n > 0.05,
    );
    report.check(A, `${id} can be listened to in the list`, loud > 0.05, `peak ${loud.toFixed(3)}`);
    await loudest(
      () => inPage(ed),
      (n) => n < 0.001,
    );
  }

  // -- the scene, an entity --
  if ((await ed.page.$('li[data-asset="adventure"] .asset-detail')) === null) await ed.click('li[data-asset="adventure"] .asset-open');
  await ed.press('.asset-detail button', 'Use as music of the scene');
  const p6 = await ed.savedUntil((p) => sceneSound(p)?.music === 'adventure');
  await ed.waitText('.asset-detail .uses', 'the music of scene');
  await ed.click('li[data-asset="bird"] .asset-open');
  await ed.press('.asset-detail button', 'Add to scene');
  const p7 = await ed.savedUntil((p) => entityNamed(p, 'Bird') !== undefined);
  report.check(
    A,
    'a press makes a piece the music of the scene, and another an entity that is heard from its place',
    sceneSound(p6)?.music === 'adventure' && (entityNamed(p7, 'Bird')?.components.SoundSource as { sound?: string } | undefined)?.sound === 'bird',
    JSON.stringify([sceneSound(p6), entityNamed(p7, 'Bird')?.components]),
  );
  await ed.type('#f-SoundSource\\.on', 'chirp');
  await ed.savedUntil((p) => (entityNamed(p, 'Bird')?.components.SoundSource as { on?: object } | undefined)?.on !== undefined);
  await choose(ed, '[id="f-SoundSource.on-chirp"]', 'coin');
  const p8 = await ed.savedUntil((p) => JSON.stringify(entityNamed(p, 'Bird')?.components.SoundSource).includes('"chirp":"coin"'));
  await ed.page.screenshot({ path: shotPath('sounds-source.png') });
  report.check(
    A,
    'in the inspector an event gets a sound',
    JSON.stringify(entityNamed(p8, 'Bird')?.components.SoundSource).includes('"on":{"chirp":"coin"}'),
    JSON.stringify(entityNamed(p8, 'Bird')?.components.SoundSource),
  );

  // -- the game --
  await ed.press('button', 'Play');
  await ed.waitText('.play-status', 'Playing', 30_000);
  const game = await gameOf(ed);
  const playing = await loudest(game.loud, (n) => n > 0.03, 20_000);
  await ed.page.screenshot({ path: shotPath('sounds-play.png') });
  await choose(ed, 'select[aria-label="Volume"]', '0');
  const off = await loudest(game.loud, (n) => n < 0.0005);
  await choose(ed, 'select[aria-label="Volume"]', '100');
  const on = await loudest(game.loud, (n) => n > 0.03);
  await ed.press('.play-bar button', 'Pause');
  const paused = await loudest(game.loud, (n) => n === 0);
  report.check(
    A,
    'the music of the scene is heard as soon as Play is pressed; the volume beside the speed turns it off and on, and a pause stops it',
    playing > 0.03 && off < 0.0005 && on > 0.03 && paused === 0,
    `peaks: playing ${playing.toFixed(3)}, off ${off.toFixed(4)}, on ${on.toFixed(3)}, paused ${paused.toFixed(4)}`,
  );
  await game.close();
  await ed.press('button', 'Stop');

  // -- a dialogue --
  await ed.press('.seg button', 'Story');
  await ed.press('.panel.scene button', 'New dialogue');
  await ed.press('.dialog button.primary', 'Create');
  await ed.wait('.story .cm-content');
  await ed.page.click('.story .cm-content');
  await ed.page.keyboard.down('Control');
  await ed.page.keyboard.press('KeyA');
  await ed.page.keyboard.up('Control');
  await ed.page.keyboard.type('[sound bell');
  await ed.page.keyboard.press('Escape');
  await ed.page.keyboard.type(']\nDing!\n');
  await ed.press('.story button', 'Add the missing sounds', 20_000);
  const p9 = await ed.savedUntil((p) => soundIn(p, 'bell') !== undefined);
  await ed.waitText('.code-status', 'No mistakes');
  report.check(
    A,
    'a dialogue that names a sound of the engine gets it with a press',
    soundIn(p9, 'bell')?.source === 'builtin:tone',
    JSON.stringify(soundIn(p9, 'bell')?.source),
  );

  // -- out and in again --
  await ed.click('button[aria-label="Close the dialogue"]');
  const mine = await ed.readFile('assets/door-creak-2.wav');
  const asked = await downloadsTo(browser, ed.page.browserContext(), dir);
  const had = snapshot(dir);
  await ed.press('.seg button', 'Scene');
  // Pressing the empty part of the scene shows the project.
  const area = await (await ed.wait('.vp-overlay')).boundingBox();
  await ed.page.mouse.click((area?.x ?? 0) + 20, (area?.y ?? 0) + (area?.height ?? 0) - 40);
  await ed.press('.inspector button', 'Download ZIP');
  const zip = await newDownload(dir, had);
  const inside = await readZip(new Uint8Array(readFileSync(zip)));
  const byPath = new Map(inside.map((e) => [e.path, e.bytes]));
  // A file has the name of what it holds, and the project says which one is which.
  const { files } = JSON.parse(new TextDecoder().decode(byPath.get('project.json'))) as { files: Record<string, string> };
  const held = (path: string): string => base64OfBytes(byPath.get(`assets/${files[path]}${path.slice(-4)}`) ?? new Uint8Array());
  await ed.click('button[aria-label="Back to your projects"]');
  await ed.wait('.library');
  await chooseFile(ed, () => ed.press('button', 'Import ZIP'), zip);
  await ed.wait('.editor .workspace');
  const p10 = await ed.savedUntil((p) => soundIn(p, 'door-creak-2') !== undefined);
  report.check(
    A,
    'the downloaded project has the sound files in it, and comes back with them',
    asked.length === 1 && held('assets/door-creak-2.wav') === mine && held('assets/bird.mp3') !== '' && (await ed.readFile('assets/door-creak-2.wav')) === mine,
    `${inside.map((e) => e.path).join(', ')}; ${soundIn(p10, 'door-creak-2')?.source}`,
  );
  report.check(A, 'nothing went wrong in the page meanwhile', ed.problems.length === 0, clean(ed));
  await ed.page.browserContext().close();
}

/** On a phone: add, listen, make it louder or softer while playing. */
export async function soundsTouch(browser: Browser, base: string, report: Report, clean: (ed: Ed) => string): Promise<void> {
  const ed = await open(browser, base, PHONE);
  await ed.press('.tabs button', 'Scene');
  await ed.press('.seg button', 'Assets');
  await ed.press('.toolbar button', 'Add sound');
  await ed.waitText('.dialog h2', 'Add a sound');
  await ed.click('button[aria-label="Listen to Jump"]');
  const loud = await loudest(
    () => inPage(ed),
    (n) => n > 0.03,
  );
  await ed.click('button[aria-label="Add Jump"]');
  const p = await ed.savedUntil((x) => soundIn(x, 'jump') !== undefined);
  const wide = await ed.page.evaluate(
    () => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.dialog')].every((d) => d.scrollWidth <= d.clientWidth + 1),
  );
  await ed.page.screenshot({ path: shotPath('sounds-phone.png') });
  await ed.press('.dialog button.primary', 'Done');
  await ed.wait('li[data-asset="jump"] .sound-shape[data-drawn="yes"]');
  await ed.page.screenshot({ path: shotPath('sounds-phone-detail.png') });
  report.check(
    A,
    'on a phone a sound is heard and added with a tap, and the sheet fits',
    loud > 0.03 && soundIn(p, 'jump') !== undefined && wide && ed.problems.length === 0,
    `peak ${loud.toFixed(3)}, fits ${wide} ${clean(ed)}`,
  );
  await ed.page.browserContext().close();
}
