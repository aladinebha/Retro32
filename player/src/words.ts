/**
 * Every sentence that the page of a published game says to a player, in English. `words-other.ts` has the same in other languages; a game that is in one of
 * them brings that along (`pack.ts`), and all others get the English ones.
 */
import { SCREEN_GONE } from '@retro32/runtime';
import type { KeepTrouble } from './keep.ts';

/** The sliders for the loudness, and the groups of sounds behind each. What the player has set is kept under the name. */
export const LOUDNESS = [
  { name: 'Music', groups: ['music'] },
  { name: 'Effects', groups: ['effects', 'interface'] },
  { name: 'Voices', groups: ['voice'] },
  { name: 'Surroundings', groups: ['ambience'] },
] as const;

export interface Problem {
  title: string;
  text: string;
}

interface Question extends Problem {
  yes: string;
  no: string;
}

type Word =
  | (
      | 'loading'
      | 'slow'
      | 'play'
      | 'goOn'
      | 'newGame'
      | 'keys'
      | 'sound'
      | 'picture'
      | 'language'
      | 'full'
      | 'notFull'
      | 'paused'
      | 'title'
      | 'back'
      | 'done'
      | 'menu'
    )
  | ('saved' | 'everything' | 'again' | 'details' | 'copy' | 'copied' | 'away' | 'better');

export interface PageWords {
  words: Record<Word, string>;
  loudness: Record<(typeof LOUDNESS)[number]['name'], string>;
  /** How much is drawn for the eye alone; `fitting` is what this computer draws in time. */
  picture: Record<'fitting' | 'low' | 'light' | 'full' | 'top', string>;
  /** The graphics card: which one draws, what to do on Windows, and the choice elsewhere. `slow`: it was too slow for the game. */
  card: Record<'now' | 'none' | 'windows' | 'which' | 'strong' | 'saving' | 'next' | 'slow', string>;
  /** What is asked before something is lost. */
  ask: Record<'newGame' | 'leave', Question>;
  /** What went wrong, why, and what a player can do about it. */
  problem: Record<'missing' | 'connection' | 'damaged' | 'folder' | 'graphics' | 'start' | 'stopped' | 'picture', Problem>;
  keep: Record<KeepTrouble, string>;
  /** Why a saved game cannot be used, for the title page. */
  record: Record<'damaged' | 'newer' | 'foreign' | 'gone', string>;
  /** How long somebody has played: one, and many. */
  time: { less: string; minute: [string, string]; hour: [string, string]; both: string; played: string };
  /** The list of keys: what stands on them, and what else does something. */
  keys: { Enter: string; Space: string; Shift: string; Escape: string; tap: string; pointer: string; or: string; readOn: string; play: string };
  /** A game that looks around with the mouse: what presses a button, what the player can set, and how the mouse is given to the game. */
  mouse: Record<'mouse' | 'Left' | 'Middle' | 'Right' | 'Back' | 'Forward' | 'WheelUp' | 'WheelDown' | 'turning' | 'upsideDown' | 'take', string>;
  /** The usual actions. Others are shown as the project calls them. */
  actions: Readonly<Record<string, string>>;
  by: string;
  /** What somebody reads whose browser did not run the script of the page. */
  old: string;
}

export const ENGLISH: PageWords = {
  words: {
    loading: 'Loading',
    slow: 'This takes longer than usual. The connection may be slow.',
    play: 'Play',
    goOn: 'Go on',
    newGame: 'New game',
    keys: 'Keys',
    sound: 'Sound',
    picture: 'Picture',
    language: 'Language',
    full: 'Full screen',
    notFull: 'Leave full screen',
    paused: 'Paused',
    title: 'Back to the title',
    back: 'Back',
    done: 'Done',
    menu: 'Menu',
    saved: 'Saved',
    everything: 'Everything',
    again: 'Try again',
    details: 'For whoever made this game',
    copy: 'Copy',
    copied: 'Copied',
    away: 'The browser has lost the picture and is getting it back…',
    better: 'The picture is set low, so that the game runs on most computers. With a good graphics card it can look much better: choose it under Picture.',
  },
  picture: {
    fitting: 'As good as it runs well here',
    low: 'Low, runs on most computers',
    light: 'Light, for phones',
    full: 'Normal',
    top: 'Top, for a strong graphics card',
  },
  card: {
    now: 'Drawn by: {name}',
    none: 'This browser draws without a graphics card, and that is slow. Its settings may have hardware acceleration switched off.',
    windows:
      'Does your computer have two graphics cards? Windows chooses. Open Settings, System, Display, Graphics. Add your browser there and set it to High performance. Then close the browser and open it again.',
    which: 'Graphics card, if your computer has two',
    strong: 'The strong one',
    saving: 'The one that saves the battery',
    next: 'This counts the next time you open the game.',
    slow: 'The graphics card that draws this page is slow for this game. Does your computer have a stronger one? Look under Picture.',
  },
  loudness: { Music: 'Music', Effects: 'Effects', Voices: 'Voices', Surroundings: 'Surroundings' },
  ask: {
    newGame: {
      title: 'Start a new game?',
      text: 'It begins from the start. The game that you have saved is replaced as soon as the new one saves.',
      yes: 'New game',
      no: 'Keep my game',
    },
    leave: { title: 'Back to the title?', text: 'What you did since the game was saved last is lost.', yes: 'Back to the title', no: 'Stay' },
  },
  problem: {
    missing: {
      title: 'A part of the game is missing',
      text: 'The website does not have all files of this game. That is a mistake of the website or of whoever put the game there, not yours. Try again later.',
    },
    connection: {
      title: 'The game could not be loaded',
      text: 'The connection broke off. Check that you are online, then try again.',
    },
    damaged: {
      title: 'A part of the game is damaged',
      text: 'One of its files is not what it should be. Try again, and if that does not help, get the game anew from where you have it.',
    },
    folder: {
      title: 'This game needs a website',
      text: 'You opened it from a folder, and there a browser does not let a page read the other files of the game. Ask whoever gave it to you for the single file, or for a link.',
    },
    graphics: {
      title: 'This browser cannot draw the game',
      text: 'The game needs WebGL 2 or WebGPU. Use a current version of Chrome, Edge, Firefox or Safari, and check that hardware acceleration is switched on in its settings.',
    },
    start: {
      title: 'The game could not start',
      text: 'Load the page again. If it happens again, try another browser and tell whoever made the game.',
    },
    stopped: {
      title: 'The game has stopped',
      text: 'Something in the game went wrong. What it has saved is still there.',
    },
    picture: { title: 'The picture is gone', text: SCREEN_GONE },
  },
  keep: {
    refused: 'This browser keeps nothing for this page, as in a private window. A saved game is lost when you close it.',
    full: 'This browser has no room left, so your game could not be saved. It is lost when you close this page.',
  },
  record: {
    damaged: 'Your saved game is damaged and cannot be used.',
    newer: 'Your saved game is from a newer version of this game. Load the page again to get that version.',
    foreign: 'The saved game here belongs to another game.',
    gone: 'Your saved game is from an older version of this game, and the place where you saved is not in it any more.',
  },
  time: {
    less: 'less than a minute played',
    minute: ['{n} minute', '{n} minutes'],
    hour: ['{n} hour', '{n} hours'],
    both: '{h} and {m}',
    played: '{t} played',
  },
  keys: {
    Enter: 'Enter ↵',
    Space: 'Space',
    Shift: 'Shift',
    Escape: 'Esc',
    tap: 'Click or tap',
    pointer: 'Mouse or finger',
    or: 'or',
    readOn: 'Read on',
    play: 'Play',
  },
  mouse: {
    mouse: 'Mouse',
    Left: 'Left mouse button',
    Middle: 'Mouse wheel pressed',
    Right: 'Right mouse button',
    Back: 'Back button of the mouse',
    Forward: 'Forward button of the mouse',
    WheelUp: 'Wheel up',
    WheelDown: 'Wheel down',
    turning: 'How fast the view turns',
    upsideDown: 'Up and down the other way round',
    take: 'Click the picture: then the mouse looks around',
  },
  actions: {
    move: 'Move',
    look: 'Look',
    jump: 'Jump',
    attack: 'Attack',
    interact: 'Interact',
    confirm: 'Confirm',
    cancel: 'Cancel',
    pause: 'Pause',
  },
  by: 'by {name}',
  old: 'This game needs JavaScript and a current version of Chrome, Edge, Firefox or Safari. If you have opened it from a folder on your computer: it only runs on a website. Ask for the single file instead.',
};

/** How long somebody has played, in words. */
export function playedFor(seconds: number, { time }: PageWords = ENGLISH): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return time.less;
  const some = ([one, many]: [string, string], n: number): string => (n === 1 ? one : many).replace('{n}', String(n));
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  const both = h > 0 && m > 0;
  const long = both ? time.both.replace('{h}', some(time.hour, h)).replace('{m}', some(time.minute, m)) : h > 0 ? some(time.hour, h) : some(time.minute, m);
  return time.played.replace('{t}', long);
}
