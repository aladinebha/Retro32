/**
 * The lanes of a timeline: moments on a line that can be pressed, dragged and reached with the keys, whatever they stand for. The movements of a character,
 * the clips of a sheet and the tracks of a cinematic are shown with it. It knows nothing of projects: it is told what is where, and says what a hand wants.
 *
 * A mark is a moment (a key), or something that lasts (a bar). A press goes to the moment that was pressed, or to the mark within reach; a drag moves the mark,
 * or one end of it. What is dragged is only shown here, and is handed over once, when it is let go: a change is one step to undo.
 */
import { type ComponentChildren, Fragment, type TargetedKeyboardEvent, type TargetedPointerEvent } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { clampTime, meantTime, stepOf, tidyTime } from './lanes-model.ts';

export interface Mark {
  id: string;
  time: number;
  /** How long it lasts. Without it, it is a moment. */
  seconds?: number;
  label?: string;
  /** It is the one that is worked on, or that is shown. */
  on?: boolean;
}

export interface Lane {
  id: string;
  label: string;
  marks: readonly Mark[];
  /** It is the one that is worked on. */
  on?: boolean;
  /** Which of the colours for tracks it has. */
  tone?: string;
  /** The bars can be made longer and shorter. */
  sizes?: boolean;
  /** Its marks stay where they are. */
  fixed?: boolean;
}

/** What a key asks for, apart from another moment. */
export type LaneWish = 'before' | 'after' | 'up' | 'down' | 'play' | 'delete';

export interface Span {
  time: number;
  seconds?: number;
}

interface LanesProps {
  seconds: number;
  time: number;
  /** Keep the same list as long as nothing on it changes: it is not drawn again while the moment runs. */
  lanes: readonly Lane[];
  /** What a hand steps by. */
  step?: number;
  /** How many times wider than the page it is. */
  zoom?: number;
  /** Moments that a hand finds when it is near them. */
  finds?: readonly number[];
  /** Those that a mark finds while it is dragged. */
  sticks?: readonly number[];
  /** Moments with a name. */
  markers?: readonly { time: number; name: string }[];
  /** What the moment is, for whoever does not see it. */
  says?: string;
  write?(time: number): string;
  onTime(time: number): void;
  /** The name of a lane was pressed. Without it, names are only read. */
  onName?(lane: Lane): void;
  /** A lane was pressed, on a mark or beside all of them. */
  onPress?(lane: Lane, mark: Mark | undefined): void;
  onMove(lane: Lane, mark: Mark, to: Span): Promise<unknown>;
  /** An arrow key together with Alt: what is at this moment is to go along. */
  onNudge(to: number): void;
  onWish(wish: LaneWish): void;
  children?: ComponentChildren;
}

/** The room at both ends of a lane, so that the first and the last mark can be seen and pressed (CSS pixels). */
const PAD = 16;
/** How near a press may miss a mark, how far from its end a bar is taken by that end, and how far a press may move and still be one (CSS pixels). */
const REACH = { mouse: 9, touch: 18 } as const;
const END = { mouse: 6, touch: 14 } as const;
const SLOP = { mouse: 3, touch: 8 } as const;

const part = (time: number, seconds: number): number => (seconds > 0 ? time / seconds : 0);
const placeOf = (time: number, seconds: number): string => `calc(${PAD}px + (100% - ${2 * PAD}px) * ${part(time, seconds)})`;

/** The moments that are written on the ruler: at most five for the width of a page, so that there is room for them on a phone. */
const labelled = (seconds: number, zoom: number): number[] => {
  const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 300].find((x) => seconds / x <= 5.001 * zoom) ?? 600;
  return Array.from({ length: Math.floor(seconds / step + 1e-6) + 1 }, (_, i) => tidyTime(i * step));
};

interface Hand {
  pointer: number;
  x: number;
  kind: 'mouse' | 'touch';
  lane: Lane | undefined;
  mark: Mark | undefined;
  hold: 'all' | 'start' | 'end';
  /** How far from its beginning the mark was taken, in seconds. */
  off: number;
  moved: boolean;
}
interface Drag {
  lane: string;
  mark: string;
  to: Span;
  /** The moment that is being moved. */
  at: number;
}

export function Lanes(p: LanesProps) {
  const { seconds: d, lanes, zoom = 1, finds = [], sticks = [], write = String, onName } = p;
  const step = p.step ?? stepOf(d);
  // The steps themselves are drawn as long as they can be told apart.
  const lines = d / step <= 25 * zoom ? step : stepOf(d, 25 * zoom);
  const box = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const hand = useRef<Hand | undefined>(undefined);
  const [drag, setDrag] = useState<Drag | undefined>(undefined);
  // What is dragged may be gone when something else changes the lanes.
  const known = lanes.map((l) => `${l.id}:${l.marks.map((m) => m.id).join(' ')}`).join('|');
  useEffect(() => {
    hand.current = undefined;
    setDrag(undefined);
  }, [known]);

  const timeAt = (x: number): { time: number; perPixel: number } => {
    const r = box.current?.getBoundingClientRect();
    const width = Math.max(1, (r?.width ?? 1) - 2 * PAD);
    return { time: clampTime(((x - (r?.left ?? 0) - PAD) / width) * d, d), perPixel: d / width };
  };

  /** The mark under a press, and what of it was taken. */
  const under = (lane: Lane | undefined, time: number, perPixel: number, kind: Hand['kind']): Pick<Hand, 'mark' | 'hold'> => {
    const reach = REACH[kind] * perPixel;
    let mark: Mark | undefined;
    let miss = Number.POSITIVE_INFINITY;
    for (const m of lane?.marks ?? []) {
      const away = Math.max(m.time - time, time - m.time - (m.seconds ?? 0), 0);
      // Where two bars meet, the one that is pressed is meant; keys count to where they stand.
      if (away < miss || (away === miss && m.seconds !== undefined)) [mark, miss] = [m, away];
    }
    if (!mark || miss > (mark.seconds === undefined ? reach : 0)) return { mark: undefined, hold: 'all' };
    const end = END[kind] * perPixel;
    const long = mark.seconds ?? 0;
    if (!lane?.sizes || long < 3 * end) return { mark, hold: 'all' };
    return { mark, hold: time - mark.time <= end ? 'start' : mark.time + long - time <= end ? 'end' : 'all' };
  };

  const down = (e: TargetedPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    const kind = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    const lane = lanes[Number((e.target as Element).closest('[data-lane]')?.getAttribute('data-lane') ?? -1)];
    const { time, perPixel } = timeAt(e.clientX);
    const { mark, hold } = under(lane, time, perPixel, kind);
    hand.current = { pointer: e.pointerId, x: e.clientX, kind, lane, mark, hold, off: mark?.seconds === undefined ? 0 : time - mark.time, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    p.onTime(mark && mark.seconds === undefined ? mark.time : meantTime(time, finds, d, REACH[kind] * 0.7 * perPixel, step));
    if (lane) p.onPress?.(lane, mark);
  };

  const move = (e: TargetedPointerEvent<HTMLDivElement>): void => {
    const h = hand.current;
    if (!h || h.pointer !== e.pointerId) return;
    if (!h.moved && Math.abs(e.clientX - h.x) <= SLOP[h.kind]) return;
    h.moved = true;
    const { time, perPixel } = timeAt(e.clientX);
    const reach = REACH[h.kind] * 0.7 * perPixel;
    if (!h.mark || !h.lane || h.lane.fixed) {
      p.onTime(meantTime(time, finds, d, reach, step));
      return;
    }
    const { mark } = h;
    const long = mark.seconds ?? 0;
    const near = (t: number): number => meantTime(t, sticks, d, sticks.length > 0 ? reach : 0, step);
    let to: Span;
    let at: number;
    if (h.hold === 'end') {
      at = Math.max(near(time), tidyTime(mark.time + step));
      to = { time: mark.time, seconds: tidyTime(at - mark.time) };
    } else if (h.hold === 'start') {
      const end = mark.time + long;
      at = Math.min(near(time), tidyTime(end - step));
      to = { time: at, seconds: tidyTime(end - at) };
    } else {
      at = near(clampTime(time - h.off, d));
      to = mark.seconds === undefined ? { time: at } : { time: at, seconds: long };
    }
    setDrag({ lane: h.lane.id, mark: mark.id, to, at });
  };

  const up = (e: TargetedPointerEvent<HTMLDivElement>): void => {
    const h = hand.current;
    if (!h || h.pointer !== e.pointerId) return;
    hand.current = undefined;
    // A press that the browser takes away (for scrolling) has moved nothing.
    if (drag && h.moved && h.lane && h.mark && e.type === 'pointerup') {
      void p.onMove(h.lane, h.mark, drag.to).finally(() => setDrag(undefined));
    } else setDrag(undefined);
  };

  const keys = (e: TargetedKeyboardEvent<HTMLDivElement>): void => {
    if (e.ctrlKey || e.metaKey) return;
    const way = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const wish = WISHES[e.key];
    if (way !== 0) {
      const to = clampTime(tidyTime((Math.round(p.time / step) + way) * step), d);
      if (e.altKey) p.onNudge(to);
      else p.onTime(to);
    } else if (e.key === 'Home') p.onTime(0);
    else if (e.key === 'End') p.onTime(d);
    else if (wish) p.onWish(wish);
    else return;
    e.preventDefault();
  };

  const shown = drag?.at ?? p.time;
  // The moment that is shown stays in sight.
  useEffect(() => {
    const [view, all] = [scroller.current, box.current];
    if (!view || !all || zoom <= 1) return;
    const [x, room, left] = [all.offsetLeft + PAD + (all.clientWidth - 2 * PAD) * part(shown, d), view.clientWidth, view.scrollLeft];
    const names = all.offsetLeft;
    if (x < left + names + PAD || x > left + room - PAD) view.scrollLeft = x - names - (room - names) / 4;
  }, [shown, zoom, d]);

  // Drawn again when something on it changes, and not for every moment that passes.
  const rows = useMemo(
    () =>
      lanes.map((l, i) => (
        <div key={l.id} class={`tl-lane${l.on ? ' on' : ''}`} data-lane={i} data-id={l.id} data-tone={l.tone} data-keys={l.marks.map((m) => m.time).join(' ')}>
          {l.marks.map((m, n) => {
            const going = drag?.lane === l.id && drag.mark === m.id;
            const { time, seconds } = going ? drag.to : m;
            const state = `${m.on ? ' on' : ''}${going ? ' going' : ''}`;
            const style = { left: placeOf(time, d) };
            const room = `calc((100% - ${2 * PAD}px) * ${part((l.marks[n + 1]?.time ?? d) - time, d)}${l.marks[n + 1] ? '' : ` + ${PAD}px`})`;
            return seconds === undefined ? (
              <Fragment key={m.id}>
                <span class={`tl-key${state}`} data-mark={m.id} style={style} />
                {m.label === undefined ? null : (
                  <span class="tl-says" style={{ ...style, width: room }}>
                    {m.label}
                  </span>
                )}
              </Fragment>
            ) : (
              <span
                key={m.id}
                class={`tl-span${state}${l.sizes ? ' sizes' : ''}`}
                data-mark={m.id}
                style={{ ...style, width: `calc((100% - ${2 * PAD}px) * ${part(seconds, d)})` }}
              >
                {m.label}
              </span>
            );
          })}
        </div>
      )),
    [lanes, drag, d],
  );
  const ruler = useMemo(
    () =>
      labelled(d, zoom).map((t) => (
        <span key={t} style={{ left: placeOf(t, d) }}>
          {write(t)}
        </span>
      )),
    [d, zoom],
  );
  return (
    <div class="tl-lanes" ref={scroller}>
      <div class="tl-names" aria-hidden={onName ? undefined : 'true'}>
        <span />
        {lanes.map((l) =>
          onName && l.label !== '' ? (
            <button key={l.id} type="button" data-tone={l.tone} aria-pressed={l.on === true} title={l.label} onClick={() => onName(l)}>
              {l.label}
            </button>
          ) : (
            <span key={l.id} data-tone={l.tone} class={l.on ? 'on' : undefined}>
              {l.label}
            </span>
          ),
        )}
      </div>
      <div
        class="tl-times"
        ref={box}
        style={{ '--step': `calc((100% - ${2 * PAD}px) * ${lines / d})`, ...(zoom > 1 ? { width: `${zoom * 100}%` } : {}) }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <div
          class="tl-ruler"
          role="slider"
          tabIndex={0}
          aria-label="Moment"
          aria-valuemin={0}
          aria-valuemax={d}
          aria-valuenow={p.time}
          aria-valuetext={`${tidyTime(p.time)} seconds${p.says ? `, ${p.says}` : ''}`}
          onKeyDown={keys}
        >
          {ruler}
          {p.markers?.map((m) => (
            <span key={m.time} class="tl-marker" title={m.name} style={{ left: placeOf(m.time, d) }}>
              {m.name}
            </span>
          ))}
        </div>
        {rows}
        {p.children}
        <div class="tl-now" style={{ left: placeOf(shown, d) }} aria-hidden="true">
          <span class="tl-at">{shown.toFixed(2)}</span>
        </div>
      </div>
    </div>
  );
}

const WISHES: Readonly<Record<string, LaneWish>> = {
  PageUp: 'before',
  ',': 'before',
  PageDown: 'after',
  '.': 'after',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ' ': 'play',
  Delete: 'delete',
  Backspace: 'delete',
};
