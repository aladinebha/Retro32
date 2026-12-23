/**
 * Dialogues whose text has a mistake, so that the project does not take it yet. They are kept in the browser, by project, so that
 * neither another dialogue nor a closed page loses what was typed.
 */
export type Keep = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const keyOf = (project: string): string => `retro32-drafts/${project}`;

/** The browser's own storage, unless it is switched off. */
export function browserKeep(): Keep | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export class Drafts {
  private readonly key: string;
  private readonly keep: Keep | undefined;
  private readonly texts = new Map<string, string>();
  /** Everything here is in the browser as well, so the page may be closed. */
  safe = true;

  constructor(project: string, keep: Keep | undefined = browserKeep()) {
    this.key = keyOf(project);
    this.keep = keep;
    try {
      const all: unknown = JSON.parse(keep?.getItem(this.key) ?? '{}');
      for (const [id, text] of Object.entries(all as object)) if (typeof text === 'string') this.texts.set(id, text);
    } catch {
      // What another program left there is not a draft.
    }
  }

  get(dialogue: string): string | undefined {
    return this.texts.get(dialogue);
  }

  get dialogues(): readonly string[] {
    return [...this.texts.keys()];
  }

  /** Keeps a text; undefined forgets it. */
  set(dialogue: string, text: string | undefined): void {
    if (this.texts.get(dialogue) === text) return;
    if (text === undefined) this.texts.delete(dialogue);
    else this.texts.set(dialogue, text);
    try {
      if (this.texts.size === 0) this.keep?.removeItem(this.key);
      else if (this.keep) this.keep.setItem(this.key, JSON.stringify(Object.fromEntries(this.texts)));
      this.safe = this.texts.size === 0 || this.keep !== undefined;
    } catch {
      this.safe = false;
    }
  }

  rename(dialogue: string, to: string): void {
    const text = this.get(dialogue);
    this.set(dialogue, undefined);
    if (text !== undefined) this.set(to, text);
  }
}

/** Forgets the drafts of a project that is deleted. */
export function dropDrafts(project: string, keep: Keep | undefined = browserKeep()): void {
  try {
    keep?.removeItem(keyOf(project));
  } catch {
    // Then there are none.
  }
}
