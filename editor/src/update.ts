/**
 * Knowing that a newer editor is ready, and offering to install the editor as an app.
 *
 * The editor's service worker (`sw.ts`) takes over as soon as a new build has been stored (`skipWaiting` and `claim`), so the page a
 * person has open keeps running its old files while the files it asks for later (a chunk that loads on first use) now come from the
 * new build, and an old name may be gone. The page therefore listens for the worker that takes over and tells the person, in a bar,
 * that a new version is ready; the bar's Reload saves the open project first. The first worker taking over a page that had none is not
 * news, so it says nothing.
 *
 * This file holds the logic with the browser's parts passed in, so Node tests can drive it; `update-bar.tsx` draws it and `main.tsx`
 * connects it to `navigator.serviceWorker`.
 */
import { Store } from './store.ts';

/** `current`: nothing new. `ready`: a new version has taken over and the bar asks. `later`: the person said later; the next new version asks again. */
export type UpdateState = 'current' | 'ready' | 'later';

/** The parts of `navigator.serviceWorker` that the watch uses. */
export interface WorkerContainer {
  /** The worker that controls this page now, or `null`. */
  readonly controller: unknown;
  addEventListener(type: 'controllerchange', listener: () => void): void;
  getRegistration(): Promise<{ update(): Promise<unknown> } | undefined>;
}

/** Look for a newer worker at most this often (the browser also looks whenever a page is opened, and about daily). */
export const CHECK_GAP_MS = 5 * 60_000;

export class UpdateWatch {
  readonly state = new Store<UpdateState>('current');
  private controlled: boolean;
  private lastCheck = Number.NEGATIVE_INFINITY;
  private readonly container: WorkerContainer;
  private readonly now: () => number;

  constructor(container: WorkerContainer, now: () => number = Date.now) {
    this.container = container;
    this.now = now;
    this.controlled = container.controller !== null && container.controller !== undefined;
    container.addEventListener('controllerchange', () => this.changed());
  }

  private changed(): void {
    if (!this.controlled) {
      // The first worker this page has had: the page already has the newest files.
      this.controlled = true;
      return;
    }
    this.state.set('ready');
  }

  /** The person chose "Later". A newer version after that asks again. */
  later(): void {
    if (this.state.get() === 'ready') this.state.set('later');
  }

  /**
   * Asks the browser to look for a newer worker, which installs and takes over by itself when there is one. Called when the page comes
   * back on screen or the network returns; a long-open page would otherwise never look. Not more than once in `CHECK_GAP_MS`, and
   * silent when the server does not answer (the next look tries again).
   */
  async check(): Promise<boolean> {
    const t = this.now();
    if (t - this.lastCheck < CHECK_GAP_MS) return false;
    this.lastCheck = t;
    try {
      const registration = await this.container.getRegistration();
      if (!registration) return false;
      await registration.update();
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Reloads the page once `saved` says the open project is safe (nothing to save counts as safe; no `saved` means no project is open).
 * Returns whether it reloaded. A save that fails, or throws, leaves the page as it is: what was typed is worth more than a new version.
 */
export async function reloadAfterSaving(saved: (() => Promise<boolean>) | undefined, reload: () => void): Promise<boolean> {
  if (saved) {
    let ok = false;
    try {
      ok = await saved();
    } catch {
      ok = false;
    }
    if (!ok) return false;
  }
  reload();
  return true;
}

/** What the browser hands over with `beforeinstallprompt` (Chrome and the browsers built on it; Safari has no such event). */
export interface InstallEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * The browser's offer to install the editor as an app. The event arrives once the browser has judged the page installable; it is kept
 * (and the browser's own mini bar held back with `preventDefault`) until the person presses Install, and it can be used once. After
 * the install, or when the editor is already running as an app, there is nothing to offer.
 */
export class InstallOffer {
  readonly available = new Store<boolean>(false);
  private event: InstallEvent | undefined;

  offer(event: InstallEvent): void {
    this.event = event;
    this.available.set(true);
  }

  /** The browser says the app is installed. */
  installed(): void {
    this.event = undefined;
    this.available.set(false);
  }

  /** Shows the browser's own question. Returns what the person answered, or `unavailable` when there is no offer to use. */
  async ask(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    const event = this.event;
    if (!event) return 'unavailable';
    // The event can be used once; a later `beforeinstallprompt` brings the offer back if the browser makes one again.
    this.event = undefined;
    this.available.set(false);
    await event.prompt();
    return (await event.userChoice).outcome;
  }
}
