/**
 * The page of a published game: its title, the wait until its files are there, the game itself, and the menu when it is paused.
 *
 * It is the runtime page without everything that is only for making games: no commands from outside, no test doors, no source maps. The game still
 * runs in a Worker that can reach nothing (`scripting/src/lockdown.ts`). A Worker takes its rules from the page when it is made from a text in it,
 * so it is made that way: on most websites nobody can set the headers that would give it rules of its own.
 *
 * Each game that is played gets a new Worker. It is ready before anybody presses Play: it has read what the game kept and waits.
 */

import { withTexts } from '@retro32/protocol/texts';
import { askCardName, type CardWish, isSoftware, mayAsk, QUALITY, type Quality, Renderer } from '@retro32/renderer';
import {
  attachFingers,
  browserGamepads,
  Ease,
  type FrameInfo,
  GameHost,
  GameScreen,
  groupsOf,
  hasMouse,
  InputMapper,
  isTouch,
  leaveMouse,
  type PackedPicture,
  PageSound,
  type ProjectFile,
  parseProject,
  pointerUse,
  SceneArt,
  SceneMap,
  type ScreenState,
  takeMouse,
} from '@retro32/runtime';
import { savedPlace } from '@retro32/runtime/saves';
import type { Diagnostic } from '@retro32/scripting';
import type { LogEntry } from '@retro32/scripting/messages';
import { WorkerFailure, WorkerPort } from '@retro32/scripting/worker-port';
import { button, byId, h, icon } from './dom.ts';
import { FilesBeside, FilesInside, FileTrouble, type GameFiles } from './files.ts';
import { FILES, type GameInfo, type SmallPicture, scriptFile } from './info.ts';
import { CARDS, type Card, Keep, PICTURES, type Picture, type PictureWish } from './keep.ts';
import { actionName, keyLines } from './keys.ts';
import { chooseLanguage, type GameLanguage, type LanguageFile, ownName } from './language.ts';
import { smallPath, unpackInBrowser } from './small-pictures.ts';
import { ENGLISH, LOUDNESS, type PageWords, type Problem, playedFor } from './words.ts';

/** How long a phone may take to begin a game, and for one picture of it (ms). Nothing is wrong with a slow phone. */
const PATIENCE = { begin: 60_000, frame: 10_000 };
/** Loading that takes longer than this gets a sentence, and one in which nothing comes for so long a button (ms). */
const SLOW = { loading: 15_000, nothing: 20_000 };
/** The graphics can be back before anybody has read that they were gone (ms). */
const AWAY_MS = 400;

/** The game on this page. It is another one when the player goes on with the game that follows. */
let info = JSON.parse(byId('game').textContent ?? '') as GameInfo;
let files: GameFiles = info.inPage ? new FilesInside(document) : new FilesBeside(document.baseURI, info.build);

const stage = byId('stage');
const fingers = byId('fingers');
const titlePage = byId('title');
const start = byId('start');
const pauseButton = byId('pause');
const over = byId('over');
const note = byId('note');

/** What has to be there before the game can begin. Sounds are not, and neither is what later scenes are drawn with: that comes while it runs. */
interface Parts {
  core: ArrayBuffer;
  worker: string;
  jolt: string | undefined;
  effekseer: string | undefined;
  text: string;
  project: ProjectFile;
  scripts: { id: string; code: string }[];
  map: SceneMap;
  art: SceneArt;
}

/** One game, from the title page to the title page. */
interface Run {
  port: WorkerPort;
  host: GameHost;
  mapper: InputMapper;
  begun: boolean;
  over: boolean;
}

/** What the page says, in the language that the player reads. */
let lang: PageWords = ENGLISH;
/** The language that the game is shown in; nothing when it says nothing about languages. */
let speaks: GameLanguage | undefined;

let parts: Parts;
let screen: GameScreen;
let run: Run | undefined;
let detachFingers: (() => void) | undefined;

const keepOf = (key: string): Keep =>
  new Keep(
    key,
    () => localStorage,
    (trouble) => say(lang.keep[trouble], 8000),
  );
let keep = keepOf(info.key);
const sound = new PageSound((text) => console.warn(text));

// -- Sentences -----------------------------------------------------------------------------------------

let noteTimer: ReturnType<typeof setTimeout> | undefined;

/** A few words over the game that go away by themselves. */
function say(text: string, ms: number): void {
  clearTimeout(noteTimer);
  note.textContent = text;
  note.hidden = false;
  noteTimer = setTimeout(() => {
    note.hidden = true;
  }, ms);
}

const messageOf = (e: unknown): string => (e instanceof WorkerFailure ? describe(e.diagnostic) : e instanceof Error ? `${e.name}: ${e.message}` : String(e));

const describe = (d: Diagnostic): string => [`${d.kind}: ${d.message}`, d.script && `script ${d.script}`, d.stack].filter(Boolean).join('\n');

/** What went wrong, for the player, and folded away what somebody needs who can repair it. */
function problemParts({ title, text }: Problem, details: string): HTMLElement[] {
  const about = `${document.title}, ${info.build}\n${details}\n${navigator.userAgent}`;
  return [h('h2', '', title), h('p', '', text), ...(details === '' ? [] : [h('details', '', h('summary', '', lang.words.details), h('pre', '', about))])];
}

class NoGraphics extends Error {
  override name = 'NoGraphics';
}

/** Which sentence belongs to something that went wrong before the game could begin. */
function problemOf(e: unknown): Problem {
  if (e instanceof FileTrouble) return lang.problem[e.trouble];
  return e instanceof NoGraphics ? lang.problem.graphics : lang.problem.start;
}

// -- What lies over the game ----------------------------------------------------------------------------

/** Where the keyboard was before, for when the panel is gone again. */
let before: HTMLElement | undefined;
/** What the Escape key does in the panel. */
let leaveOver: (() => void) | undefined;

function showOver(content: Node[], onEscape: () => void): void {
  if (over.hidden) before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  over.replaceChildren(h('div', 'panel', ...content));
  over.hidden = false;
  leaveOver = onEscape;
  // Nothing behind it can be reached: not with a finger, not with the keyboard, not with a screen reader.
  for (const part of [stage, titlePage, pauseButton]) part.inert = true;
  (over.querySelector<HTMLElement>('.first') ?? over.querySelector('button'))?.focus();
}

function hideOver(): void {
  if (over.hidden) return;
  over.hidden = true;
  leaveOver = undefined;
  for (const part of [stage, titlePage, pauseButton]) part.inert = false;
  if (before?.isConnected) before.focus({ preventScroll: true });
}

function ask(words: { title: string; text: string; yes: string; no: string }, yes: () => void): void {
  const no = (): void => (run?.begun ? showMenu() : hideOver());
  showOver([h('h2', '', words.title), h('p', '', words.text), h('div', 'column', button(words.no, 'first', no), button(words.yes, 'second', yes))], no);
}

// -- Keys, sound, full screen ---------------------------------------------------------------------------

function showKeys(back: () => void): void {
  const mapper = run?.mapper;
  if (!mapper) return;
  const rows = keyLines(mapper.bindings, info.actions, lang).flatMap(({ what, ways }) => [
    h('dt', '', what),
    h('dd', '', ...ways.flatMap((way, i) => [i > 0 && h('span', 'or', lang.keys.or), h('span', 'way', ...way.map((key) => h('kbd', '', key)))])),
  ]);
  const settings = mapper.bindings.look.mouse ? [turningOf()] : [];
  showOver([h('h2', '', lang.words.keys), h('dl', 'keys', ...rows), ...settings, h('div', 'column', button(lang.words.back, 'first', back))], back);
}

/** Half way on the slider is as the game was made; at its ends the view turns a quarter as fast, or four times as fast. */
const speedOf = (place: number): number => 16 ** (place - 0.5);

/** What a player can set about the mouse, or about the finger that turns the view. */
function turningOf(): HTMLElement {
  const other = h('input', '');
  Object.assign(other, { type: 'checkbox', checked: keep.wishes.upsideDown === true });
  other.addEventListener('change', () => {
    keep.setWishes({ upsideDown: other.checked });
    applyWishes();
  });
  return h(
    'div',
    'sliders',
    slider(lang.mouse.turning, keep.wishes.turning ?? 0.5, (turning) => keep.setWishes({ turning })),
    h('label', 'check', other, h('span', '', lang.mouse.upsideDown)),
  );
}

/** Half way on the slider is half as loud for the ear, which is less than half for the loudspeaker. */
const loudnessOf = (place: number): number => place * place;

const CARD_WISHES: Record<Card, CardWish> = { strong: 'high-performance', saving: 'low-power' };
/** What this page was opened with. Another choice counts the next time. */
const cardWish = keep.wishes.card && mayAsk(navigator.userAgent) ? CARD_WISHES[keep.wishes.card] : undefined;
/** Asked once, when the menu wants to show it. */
let cardNow: { name: string | undefined } | undefined;

/** As long as the player has not said what to draw, it is what this computer draws in time. A phone begins with less, so that it stays cool. */
const fitting = new Ease(QUALITY[isTouch() ? 'light' : 'full']);
/** A game that is much for a small computer begins with less, and still climbs down from there when that is too much. */
const begins = new Map<Picture, Ease>();
function atFirst(): Ease {
  const { picture } = info;
  if (!picture) return fitting;
  const ease = begins.get(picture) ?? new Ease(QUALITY[picture]);
  begins.set(picture, ease);
  return ease;
}
/** What draws in time, as long as the player has not said that it has to be a certain picture. */
const easeNow = (): Ease | undefined => {
  const { picture } = keep.wishes;
  if (picture === 'fitting') return fitting;
  return picture ? undefined : atFirst();
};

/** The page and the core both have to know how much is drawn. */
function draws(quality: Quality): void {
  screen.quality = quality;
  if (run) run.port.near = quality.near;
}

function applyWishes(): void {
  const { picture } = keep.wishes;
  draws(picture && picture !== 'fitting' ? QUALITY[picture] : (easeNow() ?? fitting).quality);
  sound.volume = loudnessOf(keep.wishes.volume ?? 1);
  const levels = keep.wishes.levels ?? {};
  sound.levels = Object.fromEntries(LOUDNESS.flatMap(({ name, groups }) => groups.map((g) => [g, loudnessOf(levels[name] ?? 1)])));
  if (run) Object.assign(run.mapper, { turnSpeed: speedOf(keep.wishes.turning ?? 0.5), upsideDown: keep.wishes.upsideDown === true });
}

/** A game that looks around with the mouse gets it, as long as it is played. The browser gives it only after a press of the player. */
function giveMouse(r: Run): void {
  if (!r.mapper.bindings.mouse || isTouch()) return;
  const playing = (): boolean => run === r && r.begun && !r.over && over.hidden && titlePage.hidden;
  void takeMouse(screen.canvas, playing).then((given) => {
    if (!given && playing()) say(lang.mouse.take, 4000);
  });
}

function slider(name: string, value: number, onChange: (value: number) => void): HTMLElement {
  const input = h('input', '');
  Object.assign(input, { type: 'range', min: '0', max: '100', step: '5', value: String(Math.round(value * 100)) });
  input.addEventListener('input', () => {
    onChange(Number(input.value) / 100);
    applyWishes();
  });
  return h('label', '', h('span', '', name), input);
}

function showPicture(back: () => void): void {
  const now = keep.wishes.picture ?? info.picture ?? 'fitting';
  const one = (picture: PictureWish): HTMLElement =>
    button(lang.picture[picture], picture === now ? 'first' : 'second', () => {
      keep.setWishes({ picture });
      applyWishes();
      back();
    });
  showOver([h('h2', '', lang.words.picture), h('div', 'column', ...(['fitting', ...PICTURES] as const).map(one)), ...aboutCard()], back);
}

/** Looks whether the last picture came in time. */
function fitPicture({ stepMs, packetMs, stats }: FrameInfo): void {
  const ease = easeNow();
  if (!ease || !stats) return;
  const next = ease.seen(performance.now(), stepMs + packetMs + stats.cpuMs, screen.picture?.height ?? 0);
  if (next) draws(next);
  if (ease.weak !== (keep.wishes.slow === true)) keep.setWishes({ slow: ease.weak });
}

/** Which graphics card draws, and how to get the other one. A page cannot choose it on Windows, and a phone has only one. */
function aboutCard(): HTMLElement[] {
  cardNow ??= { name: askCardName(cardWish) };
  const { name } = cardNow;
  const lines = name === undefined ? [] : [h('p', 'place', isSoftware(name) ? lang.card.none : lang.card.now.replace('{name}', name))];
  if (isTouch()) return lines;
  if (!mayAsk(navigator.userAgent)) return [...lines, h('p', 'place', lang.card.windows)];
  const next = h('p', 'place', '');
  next.setAttribute('role', 'status');
  const one = (card: Card): HTMLButtonElement => {
    const element = button(lang.card[card], 'second', () => {
      keep.setWishes({ card });
      for (const [i, other] of CARDS.entries()) buttons[i]?.setAttribute('aria-pressed', String(other === card));
      next.textContent = lang.card.next;
    });
    element.setAttribute('aria-pressed', String(keep.wishes.card === card));
    return element;
  };
  const buttons = CARDS.map(one);
  return [...lines, h('p', 'place', lang.card.which), h('div', 'column', ...buttons), next];
}

function showSound(back: () => void): void {
  const has = groupsOf(parts.project);
  const groups = LOUDNESS.filter((l) => l.groups.some((g) => has.has(g)));
  const levels = keep.wishes.levels ?? {};
  showOver(
    [
      h('h2', '', lang.words.sound),
      h(
        'div',
        'sliders',
        slider(lang.words.everything, keep.wishes.volume ?? 1, (volume) => keep.setWishes({ volume })),
        ...(groups.length > 1
          ? groups.map(({ name }) =>
              slider(lang.loudness[name], levels[name] ?? 1, (value) => keep.setWishes({ levels: { ...keep.wishes.levels, [name]: value } })),
            )
          : []),
      ),
      h('div', 'column', button(lang.words.back, 'first', back)),
    ],
    back,
  );
}

/** Safari on older devices has it under another name, and an iPhone does not have it at all. */
interface Webkit {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => void;
  webkitRequestFullscreen?: () => void;
}
const doc = document as Document & Webkit;
const page = document.documentElement as HTMLElement & Webkit;
const isFull = (): boolean => (document.fullscreenElement ?? doc.webkitFullscreenElement ?? null) !== null;
const canBeFull = (): boolean => document.fullscreenEnabled || doc.webkitFullscreenEnabled === true;
/** What the player has asked for last. When it is not so any more, the browser ended it: somebody pressed Escape. */
let wantsFull = false;

async function switchFull(): Promise<void> {
  wantsFull = !isFull();
  try {
    if (!wantsFull) await (document.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
    else {
      await (page.requestFullscreen?.({ navigationUI: 'hide' }) ?? page.webkitRequestFullscreen?.());
      // A wide picture on a phone that is held upright is very small.
      const { render2d } = parts.project.settings;
      const wide = (render2d?.virtualWidth ?? 4) > (render2d?.virtualHeight ?? 3);
      const { orientation } = window.screen as { orientation?: { lock?: (way: string) => Promise<void> } };
      if (isTouch()) await orientation?.lock?.(wide ? 'landscape' : 'portrait');
    }
  } catch {
    // The browser has its reasons (a page that shows this one may not allow it), and the game goes on as it is.
  }
}

function fullButton(): HTMLButtonElement {
  const element = button('', 'tool', () => void switchFull());
  const name = (): void => element.replaceChildren(icon('full'), isFull() ? lang.words.notFull : lang.words.full);
  name();
  document.addEventListener('fullscreenchange', name);
  document.addEventListener('webkitfullscreenchange', name);
  return element;
}

/** Shows the languages of the game. Another one begins the title anew, with everything in it. */
function showLanguages(): void {
  const speak = (language: string): void => {
    hideOver();
    if (language === speaks?.id) return;
    keep.setWishes({ language });
    close();
    void begin();
  };
  const one = ({ id }: GameLanguage): HTMLElement => {
    const element = button(ownName(id), id === speaks?.id ? 'first' : 'second', () => speak(id));
    element.lang = id;
    return element;
  };
  showOver([h('h2', '', lang.words.language), h('div', 'column', ...(info.languages ?? []).map(one))], hideOver);
}

function languageButton({ id }: GameLanguage): HTMLElement {
  // Whoever looks for it may not read the word "language".
  const element = button(ownName(id), 'tool', showLanguages);
  element.prepend(icon('language'));
  element.setAttribute('aria-label', `${lang.words.language}: ${ownName(id)}`);
  return element;
}

/** The small buttons that the title and the menu both have. */
function tools(back: () => void, ...more: (HTMLElement | false)[]): HTMLElement {
  const tool = (name: 'keys' | 'sound' | 'picture', show: (back: () => void) => void): HTMLButtonElement => {
    const element = button(lang.words[name], 'tool', () => show(back));
    element.prepend(icon(name));
    return element;
  };
  return h(
    'div',
    'tools',
    // Who plays with their fingers sees the stick and the buttons.
    !isTouch() && tool('keys', showKeys),
    groupsOf(parts.project).size > 0 && tool('sound', showSound),
    // Only a game with light and shadows has something to leave out.
    parts.text.includes('"Camera3D"') && tool('picture', showPicture),
    canBeFull() && fullButton(),
    ...more,
  );
}

// -- Title page -----------------------------------------------------------------------------------------

function showTitle(): void {
  const { saved = null, problem = null } = run?.port.info?.record ?? {};
  const slow = keep.wishes.slow && easeNow() && !isTouch() && lang.card.slow;
  const better =
    !slow &&
    !keep.wishes.picture &&
    (info.picture === 'low' || (info.picture === 'light' && !isTouch())) &&
    parts.text.includes('"Camera3D"') &&
    lang.words.better;
  const news = [problem && lang.record[problem.id], keep.trouble && lang.keep[keep.trouble], slow, better].filter((t) => typeof t === 'string');
  const anew = (): void => ask(lang.ask.newGame, () => void play(false));
  const place = saved && (parts.project.scenes?.find((s) => s.id === saved.scene) as { name?: string } | undefined)?.name;
  const hz = run?.port.stepHz ?? 60;
  // Whoever has come to the end goes on with what follows, as if it were one game.
  const next = keep.finished && !saved ? info.next : undefined;
  start.replaceChildren(
    ...news.map((text) => h('p', 'news', text)),
    h(
      'div',
      'row',
      next && button(lang.words.goOn, 'first', () => void moveOn(next, true)),
      saved
        ? button(lang.words.goOn, 'first', () => void play(true))
        : button(next ? lang.words.newGame : lang.words.play, next ? 'second' : 'first', problem?.id === 'newer' ? anew : () => void play(false)),
      saved !== null && button(lang.words.newGame, 'second', anew),
    ),
    ...(saved ? [h('p', 'place', [place, playedFor(saved.steps / hz, lang)].filter(Boolean).join(' · '))] : []),
    tools(hideOver, speaks !== undefined && (info.languages?.length ?? 0) > 1 && languageButton(speaks)),
  );
  titlePage.hidden = false;
  pauseButton.hidden = true;
  hideOver();
  start.querySelector<HTMLElement>('.first')?.focus({ preventScroll: true });
}

// -- The game -------------------------------------------------------------------------------------------

const onLog = (logs: LogEntry[]): void => {
  for (const l of logs) (l.level === 'error' || l.level === 'warn' ? console.warn : console.debug)(`${l.level}: ${l.text}`);
};

/** What the game keeps goes to the browser, and the player is told when a saved game is among it. */
function onRecord(record: string): void {
  const old = keep.record === undefined ? undefined : savedPlace(keep.record);
  const now = savedPlace(record);
  keep.keep(record);
  if (now && (now.steps !== old?.steps || now.scene !== old.scene || now.point !== old.point) && !keep.trouble) say(lang.words.saved, 1600);
}

/** The scene that comes first when somebody presses the largest button of the title. */
function firstScene({ scenes, entryScene }: ProjectFile): string {
  const saved = keep.record === undefined ? undefined : savedPlace(keep.record)?.scene;
  return scenes?.some((s) => s.id === saved) && saved ? saved : entryScene;
}

/** Loads the game into a new Worker, where it waits until somebody presses Play. */
async function prepare(): Promise<void> {
  const { project, core, scripts, text, worker, jolt, effekseer, map, art } = parts;
  const scene = firstScene(project);
  art.enter(scene);
  let made: Run | undefined;
  const port = await WorkerPort.create({
    spawn: () => new Worker(worker, { name: 'game' }),
    // The Worker takes over the bytes that it gets.
    wasm: core.slice(0),
    ...(jolt === undefined ? {} : { jolt: { code: jolt } }),
    ...(effekseer === undefined ? {} : { effekseer: { code: effekseer } }),
    project: text,
    scripts,
    record: keep.record,
    begin: 'wait',
    goesOver: info.next !== undefined,
    initWatchdogMs: PATIENCE.begin,
    watchdogMs: PATIENCE.frame,
    onLog,
    onFailure: (d) => stop(made, describe(d)),
  });
  const mapper = new InputMapper(project.settings.input, { pointer: pointerUse(project) });
  const host = new GameHost(port, screen, mapper, {
    sound: sound.open(
      project,
      async (source, part, signal) => {
        if (!part) return (await files.read(source)).buffer;
        await files.pour(source, part, signal);
        return undefined;
      },
      map,
      scene,
    ),
    onFrame: (frame) => {
      // The title stays until there is something to see.
      if (!titlePage.hidden) showGame();
      fitPicture(frame);
    },
    onPauseChange: (paused) => {
      if (paused) showMenu();
      else showGame();
      if (paused) leaveMouse(screen.canvas);
      else if (made?.begun) giveMouse(made);
    },
    onRecord,
    onFinished: () => {
      if (!info.next) return false;
      keep.finish();
      void moveOn(info.next, false);
      return true;
    },
    onError: (e) => stop(made, messageOf(e)),
  });
  made = { port, host, mapper, begun: false, over: false };
  run = made;
  port.near = screen.quality.near;
  applyWishes();
}

async function play(goOn: boolean): Promise<void> {
  // In the press itself: only then may a page begin to play.
  sound.wake();
  const r = run;
  if (!r || r.begun) return;
  r.begun = true;
  hideOver();
  for (const b of start.querySelectorAll('button')) b.disabled = true;
  try {
    await r.port.begin(goOn);
  } catch (e) {
    stop(r, messageOf(e));
    return;
  }
  detachFingers = fingersOn(r.mapper);
  holdOrGoOn();
  r.host.start();
  giveMouse(r);
}

/** Only what the game listens to gets a button for a finger. */
const fingersOn = (mapper: InputMapper): (() => void) =>
  attachFingers(fingers, screen, mapper, parts.project, {
    actions: info.actions,
    label: (a) => actionName(a, lang),
    // Escape takes the mouse away from the game, and whoever presses it wants the menu.
    onMouse: (taken) => {
      if (!taken && over.hidden && titlePage.hidden) pause();
    },
  });

function showGame(): void {
  titlePage.hidden = true;
  pauseButton.hidden = false;
  hideOver();
  screen.canvas.focus({ preventScroll: true });
}

function showMenu(): void {
  const goOn = (): void => run?.host.setPaused(false);
  showOver(
    [
      h('h2', '', lang.words.paused),
      h(
        'div',
        'column',
        button(lang.words.goOn, 'first', goOn),
        button(lang.words.title, 'second', () => ask(lang.ask.leave, () => void leave())),
      ),
      tools(showMenu),
    ],
    goOn,
  );
}

/** Ends the game and shows the title again. A new Worker is made ready for the next one. */
async function leave(): Promise<void> {
  close();
  showWait();
  try {
    await prepare();
    showTitle();
  } catch (e) {
    showFailure(e);
  }
}

function showWait(): void {
  start.replaceChildren(h('p', 'wait', lang.words.loading));
  titlePage.hidden = false;
  pauseButton.hidden = true;
  hideOver();
}

/** What the page of another game on this website says about it. */
async function pageOf(at: URL): Promise<{ page: Document; told: GameInfo }> {
  let text: string;
  try {
    const res = await fetch(at, { cache: 'no-cache' });
    if (!res.ok) throw new FileTrouble(res.status >= 500 || res.status === 429 ? 'connection' : 'missing', at.pathname, `the website answered ${res.status}`);
    text = await res.text();
  } catch (e) {
    throw e instanceof FileTrouble ? e : new FileTrouble('connection', at.pathname, messageOf(e));
  }
  const page = new DOMParser().parseFromString(text, 'text/html');
  try {
    return { page, told: JSON.parse(page.getElementById('game')?.textContent ?? '') as GameInfo };
  } catch (e) {
    throw damaged(at.pathname, messageOf(e));
  }
}

/**
 * Goes on with the game that follows, on this page: so it stays in full screen, and its sound may begin. `pressed`: the player asked for it on the title
 * page, and comes back to where they were, also when that is some games further on.
 */
async function moveOn(next: string, pressed: boolean): Promise<void> {
  if (pressed) sound.wake();
  close();
  showWait();
  try {
    let at = new URL(next, document.baseURI);
    let { page, told } = await pageOf(at);
    let kept = keepOf(told.key);
    for (const seen = new Set([info.key]); pressed && kept.finished && !savedPlace(kept.record ?? '') && told.next && !seen.has(told.key); ) {
      seen.add(told.key);
      at = new URL(told.next, at);
      ({ page, told } = await pageOf(at));
      kept = keepOf(told.key);
    }
    // It was published with another version of this page, which only its own knows how to talk to.
    if (told.page !== info.page) return location.assign(at);
    kept.setWishes(keep.wishes);
    [info, files, keep] = [told, new FilesBeside(at.href, told.build), kept];
    [early, came, speaks, lang] = [new Map(), 0, undefined, ENGLISH];
    here.clear();
    if (workerUrl) URL.revokeObjectURL(workerUrl);
    workerUrl = undefined;
    // Whoever loads the page again, or keeps its address, comes back to this game.
    history.replaceState(null, '', at);
    dressAs(page);
    await begin(pressed ? 'where they were' : 'new');
  } catch (e) {
    // "Try again" shows the title of the game before, which offers this one.
    showFailure(e);
  }
}

/** The title page of the game that follows, in the place of the one before. */
function dressAs(page: Document): void {
  document.title = page.title;
  byId('view').setAttribute('aria-label', page.title);
  const words = page.getElementById('words');
  // The buttons stay the element that everything here knows.
  words?.querySelector('#start')?.replaceWith(start);
  titlePage.replaceChildren(...[page.getElementById('cover'), words].filter((e) => e !== null).map((e) => document.adoptNode(e)));
}

function close(): void {
  const r = run;
  run = undefined;
  if (!r) return;
  r.over = true;
  r.host.stop();
  detachFingers?.();
  detachFingers = undefined;
  sound.player?.close();
  r.port.dispose();
  keep.flush();
}

/** The game cannot go on: something in it went wrong, or it does not answer any more. */
function stop(r: Run | undefined, details: string): void {
  if (!r || r.over || r !== run) return;
  console.error(details);
  close();
  pauseButton.hidden = true;
  const back = (): void => void leave();
  showOver([...problemParts(lang.problem.stopped, details), h('div', 'column', button(lang.words.title, 'first', back))], back);
}

// -- Graphics that go away ------------------------------------------------------------------------------

let awayTimer: ReturnType<typeof setTimeout> | undefined;
/** The panel that is there says that the picture is gone. */
let saysGone = false;

/** The picture waits for a file, and the game with it. */
let waits = false;

function holdOrGoOn(): void {
  run?.host.hold(screen.state !== 'shown' || waits);
}

function onWait(waiting: boolean): void {
  waits = waiting;
  holdOrGoOn();
  if (waiting) say(`${lang.words.loading}…`, 60_000);
  else note.hidden = true;
}

/** A file that the game needs now does not come. Nothing is lost: it goes on when the file is there. */
function onMissing(why: Error): Promise<void> {
  console.warn(why);
  return new Promise((again) => {
    const once = button(lang.words.again, 'first', () => {
      hideOver();
      again();
    });
    showOver([...problemParts(problemOf(why), messageOf(why)), h('div', 'column', once)], () => {});
  });
}

function onState(state: ScreenState): void {
  holdOrGoOn();
  clearTimeout(awayTimer);
  if (state === 'gone') {
    saysGone = true;
    showOver(
      [
        h('h2', '', lang.problem.picture.title),
        h('p', '', lang.problem.picture.text),
        h(
          'div',
          'column',
          button(lang.words.again, 'first', () => screen.retry()),
        ),
      ],
      () => {},
    );
  } else if (state === 'away') {
    awayTimer = setTimeout(() => say(lang.words.away, 20_000), AWAY_MS);
  } else {
    note.hidden = true;
    if (!saysGone) return;
    saysGone = false;
    if (run?.host.paused) showMenu();
    else hideOver();
  }
}

// -- Loading --------------------------------------------------------------------------------------------

/** Pictures and models that were asked for before the project was read. */
let early = new Map<string, Promise<Uint8Array>>();

const smallOf = (source: string): SmallPicture | undefined => (info.small && Object.hasOwn(info.small, source) ? info.small[source] : undefined);

/** Reads what is drawn, for the game that is on the page now: what the one before still waits for is not looked for in the files of the next. */
function artReader(): (source: string) => Promise<Uint8Array> {
  const [mine, from] = [early, files];
  return async (source) => {
    const path = smallOf(source) ? smallPath(source) : source;
    const file = mine.get(path) ?? from.read(path);
    mine.delete(path);
    return file;
  };
}

function unpackArt(source: string, bytes: Uint8Array): PackedPicture | undefined {
  const small = smallOf(source);
  return small && { width: small[0], height: small[1], picture: () => unpackInBrowser(bytes, small) };
}

const textOf = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);

const damaged = (path: string, why = 'something else is in it'): FileTrouble => new FileTrouble('damaged', path, why);

/** Finds out which language it is, and dresses the page in it. Returns what stands in the place of the texts of the game. */
async function readLanguage(): Promise<LanguageFile['lines'] | undefined> {
  const [first, ...others] = info.languages ?? [];
  if (!first) return undefined;
  const language = chooseLanguage([first, ...others], keep.wishes.language, navigator.languages);
  let file: LanguageFile | undefined;
  if (language.file !== undefined) {
    try {
      file = JSON.parse(textOf(await files.read(language.file))) as LanguageFile;
    } catch (e) {
      throw e instanceof FileTrouble ? e : damaged(language.file, messageOf(e));
    }
  }
  speaks = language;
  lang = file?.page ?? ENGLISH;
  dress(language);
  return file?.lines;
}

/** Puts into words what stood in the page before its script ran. */
function dress({ id, title, about }: GameLanguage): void {
  document.documentElement.lang = id;
  document.title = title;
  byId('view').setAttribute('aria-label', title);
  pauseButton.setAttribute('aria-label', lang.words.menu);
  const put = (what: string, text: string | undefined): void => {
    const element = titlePage.querySelector<HTMLElement>(what);
    if (element && text !== undefined) element.textContent = text;
  };
  put('h1', title);
  put('#about', about);
  put('#by', info.by && lang.by.replace('{name}', info.by));
}

/** Files that are here already: a second try asks only for the others. */
const here = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();
let came = 0;
let workerUrl: string | undefined;

async function load(onShare: (share: number) => void, lines: LanguageFile['lines'] | undefined): Promise<Parts> {
  // What the project brings along has a folder of its own, and is read when it is needed.
  const texts = new Set(info.languages?.map((l) => l.file));
  const wanted = Object.keys(info.files).filter((path) => !path.startsWith('assets/') && !texts.has(path));
  const first = info.first ?? [];
  const all = [...wanted, ...first].reduce((sum, path) => sum + (info.files[path] ?? 0), 0);
  const arrives = (bytes: number): void => {
    came += bytes;
    onShare(Math.min(1, came / Math.max(1, all)));
  };
  const read = async (path: string): Promise<[string, Uint8Array<ArrayBuffer>]> => {
    let file = here.get(path);
    if (!file) {
      file = files.read(path, arrives);
      here.set(path, file);
      file.catch(() => here.delete(path));
    }
    return [path, await file];
  };
  for (const path of first) {
    if (early.has(path)) continue;
    const file = files.read(path, arrives);
    early.set(path, file);
    file.catch(() => early.delete(path));
  }
  const got = new Map(await Promise.all(wanted.map(read)));
  const core = got.get(FILES.core);
  // A website that has a page for "not found" may send that and say that everything is fine.
  if (core?.[0] !== 0 || core[1] !== 0x61) throw damaged(FILES.core);
  let text = textOf(got.get(FILES.game));
  let project: ProjectFile;
  try {
    project = parseProject(text);
  } catch (e) {
    throw damaged(FILES.game, messageOf(e));
  }
  if (lines) {
    project = withTexts(project, lines);
    text = JSON.stringify(project);
  }
  const scripts = (project.assets ?? []).filter((a) => a.kind === 'script').map(({ id }) => ({ id, code: textOf(got.get(scriptFile(id))) }));
  const map = new SceneMap(project, new Map(scripts.map((s) => [s.id, s.code])));
  const art = new SceneArt(project, map, firstScene(project), { read: artReader(), unpack: unpackArt, onProblem: (text) => console.warn(text) });
  try {
    await screen.show(art);
  } catch (e) {
    throw e instanceof FileTrouble ? e : damaged(FILES.game, messageOf(e));
  }
  workerUrl ??= URL.createObjectURL(new Blob([textOf(got.get(FILES.worker))], { type: 'text/javascript' }));
  const jolt = got.get(FILES.jolt);
  const effekseer = got.get(FILES.effekseer);
  return { core: core.buffer, worker: workerUrl, jolt: jolt && textOf(jolt), effekseer: effekseer && textOf(effekseer), text, project, scripts, map, art };
}

/** What is there instead of the buttons until everything has come. Returns what has to be told how much of it is here. */
function showLoading(): { share(value: number): void; end(): void } {
  const bar = h('progress', '');
  bar.max = 1;
  bar.value = 0;
  const words = h('p', 'wait', lang.words.loading);
  words.setAttribute('role', 'status');
  const slow = h('p', 'wait', '');
  start.replaceChildren(words, bar, slow);
  const begun = performance.now();
  let last = begun;
  const timer = setInterval(() => {
    const now = performance.now();
    if (now - begun > SLOW.loading && slow.textContent === '') slow.textContent = lang.words.slow;
    if (now - last > SLOW.nothing && !start.querySelector('button')) start.append(button(lang.words.again, 'second', () => location.reload()));
  }, 1000);
  return {
    share(value) {
      last = performance.now();
      bar.value = value;
      words.textContent = `${lang.words.loading} ${Math.floor(value * 100)} %`;
    },
    end: () => clearInterval(timer),
  };
}

/** The page needs its other files, and a browser gives none to a page that was opened from a folder. */
const opened = !info.inPage && location.protocol === 'file:';

/** Nothing can be played: says why, in the place of the buttons. */
function showFailure(e: unknown): void {
  if (!opened) console.error(e);
  const again = button(lang.words.again, 'first', () => (e instanceof FileTrouble ? void begin() : location.reload()));
  start.replaceChildren(
    h('div', 'problem', ...problemParts(opened ? lang.problem.folder : problemOf(e), opened ? '' : messageOf(e))),
    ...(opened ? [] : [again]),
  );
  start.querySelector('.problem')?.setAttribute('role', 'alert');
  titlePage.hidden = false;
  hideOver();
  start.querySelector('button')?.focus();
}

async function makeScreen(): Promise<GameScreen> {
  try {
    const made = await GameScreen.create(byId('view') as HTMLCanvasElement, {
      make: Renderer.create,
      card: cardWish,
      onWarning: (m) => console.warn(m),
      onState,
      onWait,
      onMissing,
      onCanvas: (canvas) => {
        screen.fit();
        if (!detachFingers || !run) return;
        detachFingers();
        detachFingers = fingersOn(run.mapper);
        if (over.hidden) canvas.focus({ preventScroll: true });
      },
    });
    made.fit();
    return made;
  } catch (e) {
    throw new NoGraphics(messageOf(e));
  }
}

/** Loads the game and shows its title; `at once`: without waiting for a press, where a game went over into this one. */
async function begin(atOnce?: 'new' | 'where they were'): Promise<void> {
  const loading = showLoading();
  try {
    const lines = readLanguage();
    // What goes wrong with it is said below, also when the graphics fail first.
    lines.then(
      () => loading.share(0),
      () => {},
    );
    screen ??= await makeScreen();
    parts = await load(loading.share, await lines);
    applyWishes();
    await prepare();
    const { saved = null, problem = null } = run?.port.info?.record ?? {};
    // A game that somebody has saved here is not replaced without a question.
    if (atOnce && !problem && (!saved || atOnce === 'where they were')) await play(saved !== null);
    else showTitle();
  } catch (e) {
    showFailure(e);
  } finally {
    loading.end();
  }
}

// -- The page around it ---------------------------------------------------------------------------------

/** Pauses a game that is being played. */
function pause(): void {
  if (run?.begun && titlePage.hidden) run.host.setPaused(true);
}

pauseButton.append(icon('menu'));
pauseButton.setAttribute('aria-label', lang.words.menu);
pauseButton.addEventListener('click', pause);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return;
  // Nobody is thrown into the middle of a fight when they come back.
  pause();
  keep.flush();
});
window.addEventListener('pagehide', () => keep.flush());

const onFull = (): void => {
  if (isFull() || !wantsFull) return;
  wantsFull = false;
  pause();
};
document.addEventListener('fullscreenchange', onFull);
document.addEventListener('webkitfullscreenchange', onFull);

new ResizeObserver(() => {
  if (!screen) return;
  screen.fit();
  run?.host.requestRedraw();
}).observe(stage);

/** The button for the menu is out of the way until the mouse moves. (On a phone it is always there.) */
let stillTimer: ReturnType<typeof setTimeout> | undefined;
window.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || (screen && hasMouse(screen.canvas))) return;
  document.body.classList.remove('still');
  clearTimeout(stillTimer);
  stillTimer = setTimeout(() => document.body.classList.add('still'), 2500);
});

/** Buttons of a gamepad that were down when they were looked at last. */
let pressed = new Set<number>();

/** What has the buttons that can be pressed now, when it is not the game. */
const layerNow = (): HTMLElement | undefined => (!over.hidden ? over : !titlePage.hidden ? titlePage : undefined);

/** Buttons are pressed with a mouse, a finger or the Enter key. A gamepad moves between them with its cross, and presses with A or Start. */
function pads(): void {
  requestAnimationFrame(pads);
  const layer = layerNow();
  const now = new Set(browserGamepads().flatMap((p) => p?.buttons.flatMap((b, i) => (b.pressed ? [i] : [])) ?? []));
  const fresh = [...now].filter((b) => !pressed.has(b));
  pressed = now;
  if (!layer || fresh.length === 0) return;
  if (fresh.includes(12) || fresh.includes(14)) move(layer, -1);
  if (fresh.includes(13) || fresh.includes(15)) move(layer, 1);
  const chosen = document.activeElement;
  if ((fresh.includes(0) || fresh.includes(9)) && chosen instanceof HTMLButtonElement) chosen.click();
}

function move(layer: HTMLElement, by: number): void {
  const all = [...layer.querySelectorAll<HTMLElement>('button:enabled, input, summary')];
  const at = all.indexOf(document.activeElement as HTMLElement);
  all[(at + by + all.length) % all.length]?.focus();
}

window.addEventListener('keydown', (e) => {
  const layer = layerNow();
  if (!layer) {
    // A game that has no key for a pause still has a menu.
    if (e.code === 'Escape' && !run?.mapper.isBound('Escape')) pause();
    return;
  }
  if (e.code === 'Escape' && leaveOver) {
    e.preventDefault();
    // The game would hear it too, and pause again at once.
    e.stopImmediatePropagation();
    leaveOver();
  } else if (!(e.target instanceof HTMLInputElement)) {
    const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.code];
    if (by !== undefined) move(layer, by);
  }
});

if (opened) showFailure(undefined);
else {
  pads();
  void begin();
}
