/**
 * The game's frame, as the editor's page holds it: an iframe on the runtime origin, sandboxed, that the page and the game
 * talk across with `postMessage` only. The same rules as the sample games' page (`demo/src/play.ts`, `docs/security-model.md`):
 * the frame is on another host than the editor (the hosts differ, so it is kept apart from the editor's data), it can run scripts and has its own origin and nothing more
 * (no forms, popups, downloads, dialogs or navigation of the editor), and a message counts only when it comes from that
 * frame's own window and origin. What passes is handed to the session, which checks its shape and rate before using it.
 */
import type { ToRuntime } from '@retro32/scripting/shell-messages';
import { fromTheGame, gameFrameUrl, runtimeOriginFrom } from './play-model.ts';
import type { FramePort } from './play-session.ts';

/** Asks the site where the game page is (`config.json`, one level above the editor) and checks the answer. */
export async function findRuntimeOrigin(): Promise<string> {
  let config: unknown;
  try {
    const res = await fetch(new URL('../config.json', document.baseURI), { cache: 'no-store', credentials: 'omit' });
    if (!res.ok) throw new Error(`the site answered ${res.status}`);
    config = await res.json();
  } catch (e) {
    throw new Error(
      `the address of the game page could not be read (${e instanceof Error ? e.message : String(e)}); playing needs the site's server to be reachable`,
    );
  }
  return runtimeOriginFrom(config, location.hostname);
}

export class DomFramePort implements FramePort {
  /** The element the page puts on screen; the frame lives inside it. A frame in an element that is not on screen does not load. */
  readonly element: HTMLElement;
  receive: ((data: unknown) => void) | undefined;
  private origin: string | undefined;
  private frame: HTMLIFrameElement | undefined;
  private readonly find: () => Promise<string>;
  private readonly onMessage: (ev: MessageEvent) => void;

  constructor(find: () => Promise<string> = findRuntimeOrigin) {
    this.find = find;
    this.element = document.createElement('div');
    this.element.className = 'play-frame-holder';
    this.onMessage = (ev) => {
      if (!fromTheGame(ev, this.frame?.contentWindow, this.origin)) return;
      this.receive?.(ev.data);
    };
    addEventListener('message', this.onMessage);
  }

  async prepare(): Promise<void> {
    this.origin ??= await this.find();
  }

  mount(mouse: boolean): void {
    if (!this.origin) throw new Error('the game page has not been found yet');
    this.unmount();
    const el = document.createElement('iframe');
    // Scripts and the origin the Worker needs; nothing else (no forms, popups, downloads, modals or top navigation). Only the page of a game that is
    // played with the mouse may ask for it: the browser gives it after a click in the game, says so, and takes it back when Escape is pressed.
    el.setAttribute('sandbox', `allow-scripts allow-same-origin${mouse ? ' allow-pointer-lock' : ''}`);
    el.setAttribute('allow', 'gamepad; autoplay');
    el.setAttribute('referrerpolicy', 'no-referrer');
    el.setAttribute('title', 'The running game');
    el.className = 'play-frame';
    el.src = gameFrameUrl(this.origin, matchMedia('(pointer: coarse)').matches);
    this.element.append(el);
    this.frame = el;
  }

  unmount(): void {
    this.frame?.remove();
    this.frame = undefined;
  }

  post(message: ToRuntime): void {
    if (this.origin) this.frame?.contentWindow?.postMessage(message, this.origin);
  }

  focus(): void {
    this.frame?.focus();
  }

  /** Takes the frame away and stops listening. */
  dispose(): void {
    this.unmount();
    removeEventListener('message', this.onMessage);
    this.element.remove();
    this.receive = undefined;
  }
}
