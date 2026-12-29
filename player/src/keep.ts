/**
 * What a published game keeps in the player's browser: its record (the saved game and what always stays, one text that the core writes and checks)
 * what the player has set: how loud it is, and in which language, and whether they have come to the end of it.
 *
 * All games on one website share the storage of the browser, and on sites such as itch.io that is thousands of them. So this one touches only the
 * three entries that have its own key in their name. A browser can refuse to keep anything (a private window, a page inside another one, no room
 * left), and the player has to hear that before they rely on it.
 */

/** The part of `Storage` that is used. */
export type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** `refused`: the browser keeps nothing for this page. `full`: there was no room for the last thing. */
export type KeepTrouble = 'refused' | 'full';

export const PICTURES = ['low', 'light', 'full', 'top'] as const;
export type Picture = (typeof PICTURES)[number];
/** `fitting`: the best that runs well here. */
export type PictureWish = Picture | 'fitting';
/** Which graphics card, on a computer that has two: the strong one, or the one that saves the battery. */
export const CARDS = ['strong', 'saving'] as const;
export type Card = (typeof CARDS)[number];

/** What the player has set. */
export interface Wishes {
  /** 0 to 1. */
  volume?: number;
  /** Groups of sounds that are to be less loud, 0 to 1. */
  levels?: Record<string, number>;
  /** How much is drawn for the eye alone; without it, it is what the game begins with. */
  picture?: PictureWish | undefined;
  /** Even the least picture was no more than enough for the graphics card that drew it. */
  slow?: boolean;
  /** Without it the browser chooses. */
  card?: Card;
  /** How fast the mouse or a finger turns the view: the place on the slider, 0 to 1. Half is as the game was made. */
  turning?: number;
  /** Whether the view goes down when the mouse goes up. */
  upsideDown?: boolean;
  /** The language of the game, as its id. */
  language?: string;
}

/** A game may save in every step; the browser is asked at most this often (ms). */
const PAUSE_MS = 400;

const isPart = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1;

export class Keep {
  trouble: KeepTrouble | undefined;
  /** What the game kept last, also when the browser does not keep it: then it is there until the page is closed. */
  record: string | undefined;
  readonly wishes: Wishes;
  private readonly store: Store | undefined;
  /** The player has come to the end once, and went on with the game that follows. */
  finished: boolean;
  private readonly names: { record: string; wishes: string; finished: string };
  private readonly onTrouble: ((trouble: KeepTrouble) => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private due = false;

  /** `storage` is a function, because a browser that keeps nothing may already throw when it is asked for its storage. */
  constructor(key: string, storage: () => Store, onTrouble?: (trouble: KeepTrouble) => void) {
    this.names = { record: `retro32/${key}/record`, wishes: `retro32/${key}/wishes`, finished: `retro32/${key}/finished` };
    this.onTrouble = onTrouble;
    this.store = this.open(storage);
    this.record = this.store?.getItem(this.names.record) ?? undefined;
    this.wishes = this.readWishes();
    this.finished = this.store?.getItem(this.names.finished) === 'yes';
  }

  finish(): void {
    this.finished = true;
    this.put(this.names.finished, 'yes');
  }

  /** Keeps what the game wants to have kept: at once, and then the newest of what comes in the next moment. */
  keep(record: string): void {
    this.record = record;
    this.due = true;
    if (this.timer === undefined) this.write();
  }

  /** Writes what is still waiting. Call it when the page is hidden: it may never be shown again. */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.due) this.write();
  }

  setWishes(wishes: Wishes): void {
    Object.assign(this.wishes, wishes);
    this.put(this.names.wishes, JSON.stringify(this.wishes));
  }

  private open(storage: () => Store): Store | undefined {
    try {
      const store = storage();
      // Some browsers have a storage that takes everything and keeps nothing.
      const name = `${this.names.record}/try`;
      store.setItem(name, 'x');
      const kept = store.getItem(name);
      store.removeItem(name);
      if (kept === 'x') return store;
    } catch (e) {
      // With no room left, what was kept earlier can still be read.
      if (isFull(e)) {
        this.trouble = 'full';
        return storage();
      }
    }
    this.trouble = 'refused';
    return undefined;
  }

  private write(): void {
    this.due = false;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.due) this.write();
    }, PAUSE_MS);
    if (this.record !== undefined) this.put(this.names.record, this.record);
  }

  private put(name: string, text: string): void {
    const before = this.trouble;
    if (this.store) {
      try {
        this.store.setItem(name, text);
        this.trouble = undefined;
      } catch (e) {
        this.trouble = isFull(e) ? 'full' : 'refused';
      }
    }
    if (this.trouble && this.trouble !== before) this.onTrouble?.(this.trouble);
  }

  private readWishes(): Wishes {
    let read: unknown;
    try {
      read = JSON.parse(this.store?.getItem(this.names.wishes) ?? '{}');
    } catch {
      return {};
    }
    const { volume, levels, language, picture, slow, card, turning, upsideDown } = (typeof read === 'object' && read !== null ? read : {}) as Record<
      string,
      unknown
    >;
    const wishes: Wishes = {};
    if (isPart(volume)) wishes.volume = volume;
    const known = (['fitting', ...PICTURES] as const).find((p) => p === picture);
    if (known) wishes.picture = known;
    if (slow === true) wishes.slow = true;
    const which = CARDS.find((c) => c === card);
    if (which) wishes.card = which;
    if (isPart(turning)) wishes.turning = turning;
    if (typeof upsideDown === 'boolean') wishes.upsideDown = upsideDown;
    if (typeof levels === 'object' && levels !== null) wishes.levels = Object.fromEntries(Object.entries(levels).filter(([, v]) => isPart(v)));
    if (typeof language === 'string') wishes.language = language;
    return wishes;
  }
}

/** Firefox has its own name for it. */
const isFull = (e: unknown): boolean => e instanceof DOMException && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED');
