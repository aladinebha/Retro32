/** Every sentence that the page of a published game says to a player. */
import type { KeepTrouble } from './keep.ts';

export const WORDS = {
  loading: 'Loading',
  slow: 'This takes longer than usual. The connection may be slow.',
  play: 'Play',
  goOn: 'Go on',
  newGame: 'New game',
  keys: 'Keys',
  sound: 'Sound',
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
} as const;

/** The sliders for the loudness, and the groups of sounds behind each. */
export const LOUDNESS = [
  { name: 'Music', groups: ['music'] },
  { name: 'Effects', groups: ['effects', 'interface'] },
  { name: 'Voices', groups: ['voice'] },
  { name: 'Surroundings', groups: ['ambience'] },
] as const;

/** What is asked before something is lost. */
export const ASK = {
  newGame: {
    title: 'Start a new game?',
    text: 'It begins from the start. The game that you have saved is replaced as soon as the new one saves.',
    yes: 'New game',
    no: 'Keep my game',
  },
  leave: { title: 'Back to the title?', text: 'What you did since the game was saved last is lost.', yes: 'Back to the title', no: 'Stay' },
} as const;

export interface Problem {
  title: string;
  text: string;
}

/** What went wrong, why, and what a player can do about it. */
export const PROBLEM = {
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
  picture: { title: 'The picture is gone', text: '' },
} as const satisfies Record<string, Problem>;

export const KEEP: Record<KeepTrouble, string> = {
  refused: 'This browser keeps nothing for this page, as in a private window. A saved game is lost when you close it.',
  full: 'This browser has no room left, so your game could not be saved. It is lost when you close this page.',
};

/** Why a saved game cannot be used, for the title page. */
export const RECORD: Record<'damaged' | 'newer' | 'foreign' | 'gone', string> = {
  damaged: 'Your saved game is damaged and cannot be used.',
  newer: 'Your saved game is from a newer version of this game. Load the page again to get that version.',
  foreign: 'The saved game here belongs to another game.',
  gone: 'Your saved game is from an older version of this game, and the place where you saved is not in it any more.',
};

/** How long somebody has played, in words. */
export function playedFor(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return 'less than a minute played';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} played`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}${rest > 0 ? ` and ${rest} ${rest === 1 ? 'minute' : 'minutes'}` : ''} played`;
}
