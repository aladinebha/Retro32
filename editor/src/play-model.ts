/**
 * What playing the project from the editor is made of, apart from the page: the console's lines, the game's id and its
 * scripts as the project gives them, how a diagnostic is written for a person, and how a message from the game's frame
 * is let in. Nothing here touches the DOM or the clock, so the tests run all of it in Node.
 */
import { type Files, type RObject, textOf } from '@retro32/commands';
import { declaredNames } from '@retro32/protocol/variables';
import type { SavedPlace } from '@retro32/runtime/saves';
import type { Diagnostic } from '@retro32/scripting';
import { LIMITS } from '@retro32/scripting/limits';
import { type LogEntry, RateLimit, type RecordNews, tryParse } from '@retro32/scripting/messages';
import type { CompileDiagnostic, ScriptSource } from '@retro32/scripting/script-check';
import { withImports } from '@retro32/scripting/script-imports';
import { EDIT_GAME_ID_PATTERN, type FromRuntime, fromRuntime } from '@retro32/scripting/shell-messages';

/** Lines the console keeps; older ones go (and are counted as dropped). */
export const MAX_LINES = 300;
/** A running game reports statistics several times a second; silence for this long means the frame hung or crashed. */
export const HEARTBEAT_MS = 5000;
/** The first message of a new frame, and the answers to handing a game over and loading it, wait for the core and the scripts: they get longer. */
export const LOAD_MS = 20_000;
/** A frame that sends more refused messages than this is not listened to any more. */
export const MAX_REFUSED = 20;
/** Characters of a refusal reason kept in the console (a refused message can name a key as long as the message). */
const REASON_CHARS = 200;

// -- The game's id and scripts ---------------------------------------------------------------------------------

/** The game looks around with the mouse, and so takes it for itself after a click (`settings.input.actions.look.mouse`, docs/scripting.md). */
export function takesMouse(project: RObject): boolean {
  const settings = project['settings'] as { input?: { actions?: { look?: { mouse?: unknown } } } } | undefined;
  return settings?.input?.actions?.look?.mouse === true;
}

/**
 * The id the edited game is stored and loaded under: `edit-` and the project's id as a name (lower-case letters, digits and
 * hyphens, 58 characters at most). A project whose id has nothing usable in it is `edit-game`.
 */
export function editGameId(projectId: unknown): string {
  const name = String(typeof projectId === 'string' ? projectId : '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 58)
    .replace(/-+$/g, '');
  const id = `edit-${name || 'game'}`;
  return EDIT_GAME_ID_PATTERN.test(id) ? id : 'edit-game';
}

/**
 * The scripts the game will load: the project's script assets, with the text of the file each names. An asset whose file the
 * project does not have is a problem the person can fix, so it is reported and the game is not started.
 */
export function scriptSources(project: RObject, files: Files): { sources: ScriptSource[]; problems: string[] } {
  const sources: ScriptSource[] = [];
  const problems: string[] = [];
  const declared = declaredNames(project);
  const assets = Array.isArray(project.assets) ? project.assets : [];
  for (const a of assets) {
    if (typeof a !== 'object' || a === null || Array.isArray(a)) continue;
    const asset = a as { [key: string]: unknown };
    if (asset.kind !== 'script') continue;
    const id = String(asset.id);
    const file = String(asset.source);
    const text = textOf(files, file);
    if (text === undefined) problems.push(`The script "${id}" names ${file}, which the project does not have.`);
    else sources.push({ id, file, text, declared });
  }
  return { sources: withImports(sources, (file) => textOf(files, file)), problems };
}

// -- Where the game page is ----------------------------------------------------------------------------------------

/**
 * The runtime origin the site's `config.json` names, checked: an http or https origin on another host than the editor's page.
 * The sandbox only protects the editor if the game page is kept apart from the editor's data; a different port or scheme on the same
 * host is the same site (it shares a browser process and cookies with the editor), so the hosts must differ. Only the host names are
 * compared: two hosts under one registrable domain are different origins but one site, which this does not tell apart (see the security model).
 * Throws a sentence.
 */
export function runtimeOriginFrom(config: unknown, pageHost: string): string {
  const named = typeof config === 'object' && config !== null && !Array.isArray(config) ? (config as { runtimeOrigin?: unknown }).runtimeOrigin : undefined;
  if (typeof named !== 'string') throw new Error('the site\u2019s config.json names no runtime origin');
  let url: URL;
  try {
    url = new URL(named);
  } catch {
    throw new Error(`the runtime origin "${named.slice(0, 100)}" is not an address`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`the runtime origin must be http or https, not ${url.protocol}`);
  if (url.hostname === pageHost) {
    throw new Error(
      'the runtime origin must be on another host than the editor: a game page on the same host (another port is not enough) shares a browser process and cookies with the editor, so it is not kept apart from the editor\u2019s data',
    );
  }
  return url.origin;
}

/**
 * Whether a message from `window.postMessage` counts as the game's. It does when it comes from the frame's own window AND from the
 * runtime's origin: either alone is not enough (a page that is the right origin can be another window of it; the right window can be sent to
 * another address after the frame was made). A frame that has no window (taken away) matches nothing, also not a message that has no source.
 */
export function fromTheGame(message: { source: unknown; origin: string }, frameWindow: unknown, runtimeOrigin: string | undefined): boolean {
  return frameWindow != null && message.source === frameWindow && runtimeOrigin !== undefined && message.origin === runtimeOrigin;
}

/**
 * The address the game's frame loads. A game page decides by itself whether to show its on-screen controls (a stick and
 * buttons) from its own `(pointer: coarse)`; a frame on another site does not always see the device's touch screen the way the
 * editor's page does (a browser's touch emulation reaches only the top page), so when the editor's own page is on a touch screen
 * it says so with `touch=1`, which the game page already understands (the sample games' page uses the same switch).
 */
export function gameFrameUrl(origin: string, touchScreen: boolean): string {
  return `${origin}/run.html?backend=auto${touchScreen ? '&touch=1' : ''}`;
}

// -- Console ---------------------------------------------------------------------------------------------------

/** Where in a script something happened; the script editor opens here. */
export interface Where {
  file: string;
  line: number;
  column: number;
}

export interface ConsoleLine {
  id: number;
  /** `system` lines are the editor's own (what it is doing); the others are the game's and the scripts'. */
  level: 'info' | 'warn' | 'error' | 'system';
  text: string;
  /** The step in which a script wrote the line. */
  tick?: number;
  where?: Where;
  /** How many identical lines in a row this one stands for. */
  repeat: number;
}

export interface ConsoleState {
  lines: readonly ConsoleLine[];
  /** Lines that are gone: pushed out by newer ones, or never sent because the game wrote more than a frame carries. */
  dropped: number;
  /** Counted since the console was last cleared, so they stay true when the lines have scrolled away. */
  errors: number;
  warnings: number;
  nextId: number;
}

export const emptyConsole = (nextId = 1): ConsoleState => ({ lines: [], dropped: 0, errors: 0, warnings: 0, nextId });

export type NewLine = Omit<ConsoleLine, 'id' | 'repeat'>;

/** Adds lines at the end. A line equal to the one before it (same level, text and place) is counted on that one instead, so a script that writes the same thing every step takes one line. */
export function addLines(state: ConsoleState, incoming: readonly NewLine[], dropped = 0): ConsoleState {
  if (incoming.length === 0 && dropped === 0) return state;
  const lines = [...state.lines];
  let nextId = state.nextId;
  let errors = state.errors;
  let warnings = state.warnings;
  for (const l of incoming) {
    if (l.level === 'error') errors++;
    else if (l.level === 'warn') warnings++;
    const last = lines[lines.length - 1];
    if (last && last.level === l.level && last.text === l.text && sameWhere(last.where, l.where)) {
      lines[lines.length - 1] = { ...last, repeat: last.repeat + 1, ...(l.tick !== undefined ? { tick: l.tick } : {}) };
      continue;
    }
    lines.push({
      id: nextId++,
      level: l.level,
      text: l.text,
      repeat: 1,
      ...(l.tick !== undefined ? { tick: l.tick } : {}),
      ...(l.where ? { where: l.where } : {}),
    });
  }
  const over = Math.max(0, lines.length - MAX_LINES);
  if (over > 0) lines.splice(0, over);
  return { lines, dropped: state.dropped + over + dropped, errors, warnings, nextId };
}

const sameWhere = (a: Where | undefined, b: Where | undefined): boolean =>
  a === b || (a !== undefined && b !== undefined && a.file === b.file && a.line === b.line && a.column === b.column);

/** The lines of a `logs` message. */
export function addLogs(state: ConsoleState, logs: readonly LogEntry[], dropped: number): ConsoleState {
  return addLines(
    state,
    logs.map((l) => ({ level: l.level, text: l.text, ...(l.tick !== undefined ? { tick: l.tick } : {}) })),
    dropped,
  );
}

/** Nothing shown, counts at zero; ids go on from where they were so a list keyed by id never reuses one. */
export const clearConsole = (state: ConsoleState): ConsoleState => emptyConsole(state.nextId);

/** The console as text, one line each (what a person copies into a bug report). */
export function consoleText(state: ConsoleState): string {
  return state.lines
    .map(
      (l) => `${l.level === 'info' ? '' : `[${l.level}] `}${l.tick !== undefined ? `(step ${l.tick}) ` : ''}${l.text}${l.repeat > 1 ? ` (x${l.repeat})` : ''}`,
    )
    .join('\n');
}

// -- Diagnostics, written for a person ---------------------------------------------------------------------------------

/** A line of the console for a problem the compiler found in a script. */
export function compileLine(d: CompileDiagnostic): NewLine {
  const place = d.line > 0 ? `${d.file}:${d.line}:${d.column}` : d.file;
  return {
    level: 'error',
    text: `${place} ${d.code}: ${d.message}`,
    ...(d.line > 0 ? { where: { file: d.file, line: d.line, column: d.column } } : {}),
  };
}

/** What happened and where: the kind of error, the file with line and column, the callback that was running and the entity it ran for. */
export function runtimeHead(d: Diagnostic): string {
  const place = d.file ? `${d.file}${d.line ? `:${d.line}${d.column ? `:${d.column}` : ''}` : ''}` : (d.script ?? '');
  return `${d.kind} error${place ? ` at ${place}` : ''}${d.callback ? ` in ${d.callback}` : ''}${d.entity !== undefined ? ` (entity ${d.entity})` : ''}`;
}

/** A line of the console for something a running script (or the engine under it) reported: the head, then the message and the stack. */
export function runtimeLine(d: Diagnostic): NewLine {
  return {
    level: 'error',
    text: [runtimeHead(d), d.message, ...(d.stack ? [d.stack] : [])].join('\n'),
    ...(d.file && d.line ? { where: { file: d.file, line: d.line, column: d.column ?? 1 } } : {}),
  };
}

/** Where a saved game goes on, as a script or a dialogue names it: `in cave at Lantern`. */
export const placeText = ({ scene, point }: Pick<SavedPlace, 'scene' | 'point'>): string => `in ${scene}${point === '' ? '' : ` at ${point}`}`;

/** What is said when a game that kept something is played again: where it goes on, or why it cannot, and what is not in the game any more. */
export function recordLines(news: RecordNews | undefined, goOn: boolean): NewLine[] {
  if (!news) return [];
  const { saved, problem, notes } = news;
  return [
    ...(goOn && saved ? [{ level: 'system' as const, text: `Goes on ${placeText(saved)}.` }] : []),
    ...(problem ? [{ level: 'warn' as const, text: `The saved game was not used: ${problem.message}.` }] : []),
    ...notes.map((text) => ({ level: 'warn' as const, text: `From what was kept: ${text}` })),
  ];
}

// -- Messages from the game's frame ----------------------------------------------------------------------------------------

export interface InboxHandlers {
  message(m: FromRuntime): void;
  /** A message was refused: `count` is how many have been since the frame was mounted. */
  refused(reason: string, count: number): void;
  /** The frame is not listened to any more. */
  cutOff(reason: string): void;
}

/**
 * The gate every message from the game's frame goes through (the page has already checked which window it came from): at
 * most `LIMITS.messagesPerSecond` a second, each one checked against the shape the protocol allows, and a frame that sends
 * too many refused ones is cut off. The frame is the least trusted part of the page, so a flood or garbage from it costs
 * the editor a count, not time or memory.
 */
export class Inbox {
  private limiter: RateLimit;
  private refusedCount = 0;
  private open = true;
  private readonly now: () => number;
  private readonly handlers: InboxHandlers;

  constructor(now: () => number, handlers: InboxHandlers) {
    this.now = now;
    this.handlers = handlers;
    this.limiter = new RateLimit(LIMITS.messagesPerSecond, now);
  }

  /** A new frame: listening again, counts from zero. */
  reset(): void {
    this.limiter = new RateLimit(LIMITS.messagesPerSecond, this.now);
    this.refusedCount = 0;
    this.open = true;
  }

  /** Stops listening (the frame is gone). */
  close(): void {
    this.open = false;
  }

  accept(data: unknown): void {
    if (!this.open) return;
    if (!this.limiter.allow()) {
      this.cut(`it sent more than ${LIMITS.messagesPerSecond} messages in a second`);
      return;
    }
    const parsed = tryParse(fromRuntime, data);
    if (!parsed.ok) {
      this.refuse(parsed.error);
      return;
    }
    this.handlers.message(parsed.value);
  }

  /** Counts a message that was allowed by its shape but not by the protocol (one nobody asked for). */
  refuse(reason: string): void {
    if (!this.open) return;
    this.refusedCount++;
    this.handlers.refused(reason.slice(0, REASON_CHARS), this.refusedCount);
    if (this.refusedCount > MAX_REFUSED) this.cut('it sent too many invalid messages');
  }

  private cut(reason: string): void {
    this.open = false;
    this.handlers.cutOff(reason);
  }
}
