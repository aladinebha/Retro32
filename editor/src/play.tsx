/**
 * Playing the project from the editor: the Play and Stop button, the game's screen with its controls, and the console.
 * What happens behind them is in `play-session.ts`; the frame is held by `play-frame.ts`. Everything the game writes is
 * shown as text.
 */
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import type { EditorHost } from './host.ts';
import { IconClose, IconConsole, IconPause, IconPlay, IconRemember, IconRestart, IconStep, IconStop, IconTrash } from './icons.tsx';
import type { DomFramePort } from './play-frame.ts';
import { type ConsoleLine, placeText, type Where } from './play-model.ts';
import type { Phase, PlaySession, PlayState } from './play-session.ts';
import { MenuButton, type MenuItem } from './ui/menu.tsx';
import { useStore } from './use-store.ts';

/** The volumes to choose from, in percent. */
const VOLUMES = [100, 75, 50, 25, 10, 0] as const;
const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;

/** A button of the game's controls must not take the keyboard away from the game when a mouse or a finger presses it. */
const keepFocus = (e: MouseEvent): void => e.preventDefault();

/** Play when nothing runs, Stop while anything does (compiling, starting, running, or stopped by an error). */
export function PlayToggle({ session, onPlay }: { session: PlaySession; onPlay?: () => void }) {
  const { phase } = useStore(session.state);
  const idle = phase === 'idle';
  return (
    <button
      type="button"
      class={`play-toggle ${idle ? 'primary' : 'danger'}`}
      title={idle ? 'Play the game' : 'Stop the game'}
      onClick={() => {
        if (idle) {
          onPlay?.();
          void session.start();
        } else {
          session.stop();
        }
      }}
    >
      {idle ? <IconPlay /> : <IconStop />}
      <span>{idle ? 'Play' : 'Stop'}</span>
    </button>
  );
}

/** Opens and closes the console; the number of errors shows on it, so a problem is seen with the console closed. */
export function ConsoleToggle({ session, open, onToggle }: { session: PlaySession; open: boolean; onToggle(): void }) {
  const { errors } = useStore(session.console);
  return (
    <button type="button" class="console-toggle" aria-pressed={open} title="Show or hide the console" onClick={onToggle}>
      <IconConsole />
      <span>Console</span>
      {errors > 0 ? (
        <span class="badge" role="img" aria-label={`${errors} error${errors === 1 ? '' : 's'}`}>
          {errors > 99 ? '99+' : errors}
        </span>
      ) : null}
    </button>
  );
}

const STATUS: Record<Phase, string> = {
  idle: '',
  compiling: 'Checking the scripts…',
  starting: 'Starting the game…',
  running: 'Playing',
  error: 'Stopped',
};

function statusText(s: PlayState): string {
  return s.phase === 'running' && s.paused ? 'Paused' : STATUS[s.phase];
}

/** The game's screen, over the viewport, with the controls above it. */
export function PlayView({ session, host, port, inert }: { session: PlaySession; host: EditorHost; port: DomFramePort; inert?: boolean }) {
  const s = useStore(session.state);
  const { revision } = useStore(host.state);
  const slot = useRef<HTMLDivElement>(null);
  // The frame's holder is the page's own element, kept for the whole session: it is put in the slot, not made by it, so the frame is never reloaded by a redraw.
  useLayoutEffect(() => {
    const el = slot.current;
    if (!el) return;
    el.append(port.element);
    return () => port.element.remove();
  }, [port]);
  const running = s.phase === 'running';
  const busy = s.phase === 'compiling' || s.phase === 'starting';
  const stale = s.revision !== undefined && s.revision !== revision;
  const press = (act: () => void) => (e: MouseEvent) => {
    act();
    // A mouse or a finger leaves the keyboard with the game; the keyboard itself keeps its place in the controls.
    if (e.detail > 0) session.focusGame();
  };
  const kept = (): MenuItem[] => [
    {
      title: s.saved ? `Go on ${placeText(s.saved)}` : 'Nothing is saved yet',
      icon: IconPlay,
      disabled: !s.saved,
      run: () => void session.start({ goOn: true }),
    },
    {
      title: s.saved ? 'Forget it and start again' : 'Forget what was kept and start again',
      icon: IconTrash,
      run: () => {
        session.forget();
        void session.start();
      },
    },
  ];
  return (
    <section class="play" aria-label="Game" inert={inert}>
      <div class="play-bar" role="toolbar" aria-label="Game controls">
        <output class={`play-status ${s.phase}`}>{statusText(s)}</output>
        <button
          type="button"
          aria-label={s.paused ? 'Resume' : 'Pause'}
          title={s.paused ? 'Resume' : 'Pause'}
          disabled={!running}
          onMouseDown={keepFocus}
          onClick={press(() => session.togglePause())}
        >
          {s.paused ? <IconPlay /> : <IconPause />}
          <span>{s.paused ? 'Resume' : 'Pause'}</span>
        </button>
        <button
          type="button"
          aria-label="Step"
          title="Run one step of the game"
          disabled={!running}
          onMouseDown={keepFocus}
          onClick={press(() => session.step())}
        >
          <IconStep />
          <span>Step</span>
        </button>
        <button
          type="button"
          aria-label="Restart"
          title="Play the project again from the start, with the changes made since"
          disabled={busy}
          onMouseDown={keepFocus}
          onClick={press(() => void session.start())}
        >
          <IconRestart />
          <span>Restart</span>
        </button>
        {s.keeps && !busy ? (
          <MenuButton label={s.saved ? 'Saved game' : 'What the game keeps'} items={kept}>
            <IconRemember />
            <span>{s.saved ? 'Saved' : 'Kept'}</span>
          </MenuButton>
        ) : null}
        <select
          class="play-speed"
          aria-label="Speed"
          title="How fast the game runs"
          value={String(s.speed)}
          onChange={(e) => {
            session.setSpeed(Number(e.currentTarget.value));
            session.focusGame();
          }}
        >
          {SPEEDS.map((v) => (
            <option key={v} value={String(v)}>
              {v}×
            </option>
          ))}
        </select>
        <select
          class="play-speed"
          aria-label="Volume"
          title="How loud you hear the game here. The game itself does not change."
          value={String(Math.round(s.volume * 100))}
          onChange={(e) => {
            session.setVolume(Number(e.currentTarget.value) / 100);
            session.focusGame();
          }}
        >
          {VOLUMES.map((v) => (
            <option key={v} value={String(v)}>
              {v === 0 ? 'Sound off' : `Sound ${v}%`}
            </option>
          ))}
        </select>
        <span class="grow" />
        {stale ? <span class="play-stale">The project has changed since Play. Restart plays the changes.</span> : null}
        {s.stats ? (
          <span class="play-readout" title="The step the game is at, and the pictures per second this browser draws (not a benchmark)">
            step {s.stats.tick}
            {running && !s.paused ? ` · ${Math.round(s.stats.fps)} fps` : ''}
          </span>
        ) : null}
      </div>
      <div
        class="play-stage"
        data-phase={s.phase}
        data-tick={s.stats?.tick ?? ''}
        data-status={s.stats?.status ?? ''}
        data-paused={s.paused ? 'true' : 'false'}
        data-speed={s.stats?.speed ?? ''}
      >
        <div class="play-frame-slot" ref={slot} />
        {busy ? <p class="play-note">{STATUS[s.phase]}</p> : null}
        {s.phase === 'error' && s.problem ? (
          <p class="play-note error" role="alert">
            {s.problem}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Line({ line, onOpen }: { line: ConsoleLine; onOpen?: ((where: Where) => void) | undefined }) {
  const where = line.where;
  return (
    <li class={`line ${line.level}`}>
      {line.tick !== undefined ? (
        <span class="tick" title="The step of the game in which this was written">
          {line.tick}
        </span>
      ) : null}
      {where && onOpen ? (
        <button type="button" class="line-text link" title="Open the script at this place" onClick={() => onOpen(where)}>
          {line.text}
        </button>
      ) : (
        <span class="line-text">{line.text}</span>
      )}
      {line.repeat > 1 ? (
        <span class="repeat" role="img" aria-label={`${line.repeat} times`}>
          ×{line.repeat}
        </span>
      ) : null}
    </li>
  );
}

/** What the game and the editor have written since the last Play, newest at the bottom. */
export function ConsolePanel({
  session,
  onClose,
  onOpen,
}: {
  session: PlaySession;
  onClose?: (() => void) | undefined;
  onOpen?: ((where: Where) => void) | undefined;
}) {
  const c = useStore(session.console);
  const list = useRef<HTMLDivElement>(null);
  // New lines scroll into view unless the person has scrolled up to read.
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [c]);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  return (
    <section class="console" aria-label="Console">
      <header class="console-head">
        <h2>Console</h2>
        {c.errors > 0 ? (
          <span class="count error">
            {c.errors} error{c.errors === 1 ? '' : 's'}
          </span>
        ) : null}
        {c.warnings > 0 ? (
          <span class="count warn">
            {c.warnings} warning{c.warnings === 1 ? '' : 's'}
          </span>
        ) : null}
        <span class="grow" />
        <button type="button" class="link" disabled={c.lines.length === 0} onClick={() => session.clearConsole()}>
          Clear
        </button>
        {onClose ? (
          <button type="button" class="icon" aria-label="Close the console" onClick={onClose}>
            <IconClose />
          </button>
        ) : null}
      </header>
      <div
        class="console-lines"
        ref={list}
        role="log"
        aria-live="off"
        aria-label="Console lines"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a log that scrolls has to be reachable with the keyboard to be read and scrolled
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {c.lines.length === 0 ? (
          <p class="console-empty muted">Nothing yet. Press Play: what your scripts write with log, and any problem, appears here.</p>
        ) : null}
        {c.dropped > 0 ? (
          <p class="console-empty muted">
            {c.dropped} earlier line{c.dropped === 1 ? ' is' : 's are'} not shown.
          </p>
        ) : null}
        <ol class="console-list">
          {c.lines.map((l) => (
            <Line key={l.id} line={l} onOpen={onOpen} />
          ))}
        </ol>
      </div>
    </section>
  );
}
