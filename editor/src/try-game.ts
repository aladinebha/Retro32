/**
 * Has the game page play a game by itself (`player/src/try-out.ts` says what), and collects what was seen. The frame is as little trusted as when somebody
 * plays (`play-session.ts`): every message is checked, and a page that is silent for too long is given up.
 */
import type { Play, Played } from '@retro32/player/try-out';
import { decodePng } from '@retro32/runtime';
import type { FromRuntime, ToRuntime } from '@retro32/scripting/shell-messages';
import { Inbox, LOAD_MS } from './play-model.ts';
import { browserTimers, type FramePort, type Timers } from './play-session.ts';

export type PutGame = Extract<ToRuntime, { type: 'putGame' }>;
type Of<T extends FromRuntime['type']> = Extract<FromRuntime, { type: T }>;

/** The game page gives up a play after 45 seconds; this is for a page that does not even do that. */
const PLAY_MS = 90_000;

export interface TryDeps {
  port: FramePort;
  timers?: Timers;
  signal: AbortSignal;
  /** How many plays are over. */
  onProgress(done: number): void;
}

/** Plays `plays` in a frame of its own, which is there only meanwhile. Rejects with a sentence. */
export async function tryGame({ port, timers = browserTimers, signal, onProgress }: TryDeps, game: PutGame, plays: readonly Play[]): Promise<Played[]> {
  const played: Played[] = [];
  let hear: ((m: FromRuntime) => void) | undefined;
  let fail: (e: Error) => void = () => undefined;
  const broken = new Promise<never>((_, reject) => {
    fail = reject;
  });
  broken.catch(() => undefined);
  const inbox = new Inbox(() => timers.now(), {
    message: (m) => hear?.(m),
    refused: () => undefined,
    cutOff: (reason) => fail(new Error(`The game page was stopped: ${reason}.`)),
  });
  const wait = <T extends FromRuntime['type']>(type: T, ms: number): Promise<Of<T>> => {
    let cancel = (): void => undefined;
    const answer = new Promise<Of<T>>((ok, no) => {
      const late = timers.after(ms, () => no(new Error('The game page did not answer. It may have crashed; the editor is not affected.')));
      cancel = () => void late();
      hear = (m) => {
        if (m.type === type) ok(m as Of<T>);
        // Whatever comes first when the page cannot play at all.
        else if (m.type === 'error') no(new Error(m.diagnostic.message));
        else if (m.type === 'tried') no(new Error(m.message || 'The game page stopped before it had played everything.'));
      };
    });
    return Promise.race([answer, broken]).finally(cancel);
  };
  const stop = (): void => fail(new Error('stopped'));
  signal.addEventListener('abort', stop, { once: true });
  port.receive = (data) => inbox.accept(data);
  try {
    await Promise.race([port.prepare(), broken]);
    signal.throwIfAborted();
    const up = wait('ready', LOAD_MS);
    port.mount(false);
    await up;
    const put = wait('gamePut', LOAD_MS);
    port.post(game);
    const { ok, message } = await put;
    if (!ok) throw new Error(`The game page did not take the game: ${message}`);
    let next = wait('played', PLAY_MS);
    port.post({ type: 'tryOut', game: game.game, plays: plays.map((p) => ({ ...p })) });
    for (let i = 0; i < plays.length; i++) {
      const m = await next;
      const { failure } = m;
      played.push({
        name: m.name,
        steps: m.steps,
        marks: m.marks.map(({ step, hash, picture }) => ({ step, hash, picture: decodePng(picture) })),
        ...(failure ? { failure: { message: failure.message, script: failure.script, line: failure.line } } : {}),
      });
      onProgress(played.length);
      if (played.length < plays.length) next = wait('played', PLAY_MS);
    }
    return played;
  } finally {
    signal.removeEventListener('abort', stop);
    hear = undefined;
    inbox.close();
    port.receive = undefined;
    port.unmount();
  }
}
