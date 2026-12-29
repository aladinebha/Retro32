import type { Picture } from './keep.ts';
import type { GameLanguage } from './language.ts';

/** A picture that is packed smaller: its width, its height, and 1 when how solid it is stands below it (`small-pictures.ts`). */
export type SmallPicture = readonly [width: number, height: number, masked: 0 | 1];

/** What the page of a published game is told in its HTML, as JSON in the element with the id `game`. `pack.ts` writes it and `main.ts` reads it. */
export interface GameInfo {
  /** Names what this game keeps in the player's browser. Games on one website share the storage, so no two may have the same. */
  key: string;
  /** Goes behind every address, so that a browser never mixes the files of two versions of the game. */
  build: string;
  /** Every file of the game with its size in bytes, by its path. */
  files: Readonly<Record<string, number>>;
  /** The pictures and models that the first scene cannot be drawn without. The others come while the game is played. */
  first?: readonly string[];
  /** The pictures that are packed smaller, by the path that the project has for them. */
  small?: Readonly<Record<string, SmallPicture>>;
  /** The files are in this page and not beside it. */
  inPage?: boolean;
  /** The actions that the game listens to, for the list of keys. */
  actions?: readonly string[];
  /** The languages of the game; the first is the one that it was written in. */
  languages?: readonly GameLanguage[];
  /** Who made it. */
  by?: string;
  /** Another text when the program of the page is another one. */
  page?: string;
  /** The game that follows this one: its folder, seen from this one. */
  next?: string;
  /** What is drawn at most until the player chooses. Without it, what runs well on their device. */
  picture?: Picture;
}

/** The files of a published game that are always there, and two that only some have: Jolt Physics for loose things, and Effekseer for effects. The scripts are in `scripts/`, and pictures and sounds where they are in the project. */
export const FILES = { core: 'core.wasm', worker: 'worker.js', game: 'game.json', jolt: 'jolt.js', effekseer: 'effekseer.js' } as const;

/** Where the texts of a language are. */
export const textsFile = (language: string): string => `texts/${language}.json`;

/** Where the script with this asset id is. */
export const scriptFile = (id: string): string => `scripts/${id}.js`;
