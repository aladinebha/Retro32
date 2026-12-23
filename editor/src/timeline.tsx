/**
 * The timeline: under the 3D view while a character is animated. It has the movement that is open (which one, how long, how it repeats), the buttons that
 * play it and that copy poses, and the moments that have keys, on a line that can be pressed and dragged. It loads when somebody first animates something.
 * What the buttons do is in `character-edits.ts`; the posing itself happens in the scene.
 */
import type { Clip } from '@retro32/commands';
import type { ComponentChildren, JSX, TargetedKeyboardEvent, TargetedPointerEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  changeMovement,
  deleteKeys,
  deleteMovement,
  goToKey,
  hasKey,
  keepPose,
  moveKeys,
  newMovement,
  type Open,
  openOf,
  putPose,
  renameMovement,
  type Studio,
  selectedBone,
  startWith,
  togglePlay,
} from './character-edits.ts';
import { clampTime, keysOf, meantTime, type Poses, repeats, stepOf, tidyTime } from './character-model.ts';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconPause, IconPlay, IconPlus, IconTrash, make } from './icons.tsx';
import { Store } from './store.ts';
import type { EditorUi, Posing } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';
import { useDismiss } from './viewport.tsx';

const IconBefore = make(<path d="M17 6l-8 6 8 6zM6 6v12" />);
const IconAfter = make(<path d="M7 6l8 6-8 6zM18 6v12" />);
const IconMore = make(<path d="M5 12h.01M12 12h.01M19 12h.01" />);
const IconKey = make(<path d="M9 5l6 6-6 6-6-6zM19 14v6M16 17h6" />);
const IconCopy = make(<path d="M9 9h11v11H9zM5 15H4V4h11v1" />);
const IconPaste = make(<path d="M9 4h6v3H9zM9 5H5v15h14V5h-4M9 13h6" />);
const IconMirror = make(<path d="M12 3v18M9 7L4 17h5zM15 7l5 10h-5z" />);

/** The pose that was copied last: it can be put into another movement, and onto another character whose bones have the same names. */
const copied = new Store<Poses | undefined>(undefined);

/** What a character often does; a press makes a movement of that name. */
const USUAL = ['idle', 'walk', 'run', 'jump', 'wave'];

/** Everything about a movement but the moment: that changes with every picture while it plays. */
const withoutTime = (p: Posing | undefined): string => JSON.stringify([p?.entity, p?.clip, p?.playing]);

export function Timeline({ host, ui, edits, refocus }: { host: EditorHost; ui: EditorUi; edits: Edits; refocus(): void }) {
  useStore(host.state);
  useStore(ui.selection);
  useSelected(ui.posing, withoutTime);
  const s: Studio = { host, ui, edits };
  const o = openOf(s);
  if (!o) return null;
  return (
    <section class="timeline" aria-label="Timeline">
      {o.clip ? (
        <>
          <Head s={s} o={o} clip={o.clip} />
          <Bar s={s} refocus={refocus} />
          <Lanes s={s} />
        </>
      ) : (
        <div class="tl-first">
          <p>
            <strong>{o.body.name}</strong> has no movement yet. What does it do first?
          </p>
          <NewMovement s={s} o={o} done={refocus} />
        </div>
      )}
    </section>
  );
}

// -- which movement, how long, how often ---------------------------------------------------------------------

const again = (clip: Clip): string =>
  repeats(clip) === true ? 'loop' : repeats(clip) === 'pingpong' ? 'back' : clip.next === undefined ? 'once' : `next:${clip.next}`;

function Head({ s, o, clip }: { s: Studio; o: Open; clip: Clip }) {
  const names = Object.keys(o.body.clips);
  const name = o.posing.clip as string;
  return (
    <div class="tl-head">
      <select aria-label="Movement" title="The movement that is open" value={name} onChange={(e) => s.ui.setPosing({ clip: e.currentTarget.value, time: 0 })}>
        {names.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      <Popover label="New movement" icon={<IconPlus />}>
        {(close) => (
          <>
            <strong>A new movement</strong>
            <NewMovement s={s} o={o} done={close} />
            <button type="button" class="choice" onClick={() => void newMovement(s, `${name}-copy`, clip).then(close)}>
              Copy of {name}
            </button>
          </>
        )}
      </Popover>
      <Popover label="More about this movement" icon={<IconMore />}>
        {(close) => <About s={s} o={o} clip={clip} name={name} close={close} />}
      </Popover>
      <Length key={`${name}/${clip.duration}`} value={clip.duration} onCommit={(duration) => void changeMovement(s, { duration })} />
      <select
        class="tl-again"
        aria-label="How it repeats"
        title="How it repeats"
        value={again(clip)}
        onChange={(e) => {
          const v = e.currentTarget.value;
          const next = v.startsWith('next:') ? v.slice(5) : undefined;
          void changeMovement(s, next !== undefined ? { loop: false, next } : { loop: v === 'loop' ? true : v === 'back' ? 'pingpong' : false, next: null });
        }}
      >
        <option value="loop">Again and again</option>
        <option value="back">There and back</option>
        <option value="once">Once</option>
        {names
          .filter((n) => n !== name)
          .map((n) => (
            <option key={n} value={`next:${n}`}>
              Once, then {n}
            </option>
          ))}
      </select>
    </div>
  );
}

function Length({ value, onCommit }: { value: number; onCommit(seconds: number): void }) {
  return (
    <span class="tl-length">
      <input
        type="number"
        aria-label="Length in seconds"
        title="How long it takes, in seconds. The keys move along: it gets slower or faster."
        inputMode="decimal"
        min={0.05}
        max={600}
        step={0.05}
        defaultValue={String(value)}
        onChange={(e) => {
          const n = Number(e.currentTarget.value.replace(',', '.'));
          if (Number.isFinite(n) && n >= 0.01 && n <= 600 && n !== value) onCommit(tidyTime(n));
          else e.currentTarget.value = String(value);
        }}
      />
      s
    </span>
  );
}

const BETWEEN = [
  { id: 'smooth', label: 'Smooth between keys' },
  { id: 'linear', label: 'Straight between keys' },
  { id: 'step', label: 'Jumps from key to key' },
];

function About({ s, o, clip, name, close }: { s: Studio; o: Open; clip: Clip; name: string; close(): void }) {
  return (
    <>
      <NameForm label="Name" button="Rename" value={name} onName={(to) => void renameMovement(s, to).then(close)} />
      <button type="button" class="choice" aria-pressed={o.body.first === name} onClick={() => void startWith(s)}>
        {o.body.name} starts with it
      </button>
      {BETWEEN.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          class="choice"
          aria-pressed={(clip.interpolation ?? 'linear') === id}
          onClick={() => void changeMovement(s, { interpolation: id })}
        >
          {label}
        </button>
      ))}
      <button type="button" class="choice danger" onClick={() => void deleteMovement(s).then(close)}>
        <IconTrash /> Delete {name}
      </button>
    </>
  );
}

/** Names that are often wanted, and a field for any other. */
function NewMovement({ s, o, done }: { s: Studio; o: Open; done(): void }) {
  const make = (name: string): void => void newMovement(s, name).then((made) => made && done());
  return (
    <>
      <div class="tl-usual">
        {USUAL.filter((n) => !Object.hasOwn(o.body.clips, n)).map((n) => (
          <button key={n} type="button" onClick={() => make(n)}>
            {n}
          </button>
        ))}
      </div>
      <NameForm label="Another name" button="Make" value="" onName={make} />
    </>
  );
}

function NameForm(p: { label: string; button: string; value: string; onName(name: string): void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <form
      class="tl-name"
      onSubmit={(e) => {
        e.preventDefault();
        const name = ref.current?.value.trim() ?? '';
        if (name !== '') p.onName(name);
      }}
    >
      <input ref={ref} type="text" aria-label={p.label} placeholder={p.label} defaultValue={p.value} maxLength={56} autoComplete="off" spellcheck={false} />
      <button type="submit">{p.button}</button>
    </form>
  );
}

function Popover({ label, icon, children }: { label: string; icon: JSX.Element; children: (close: () => void) => ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = (): void => setOpen(false);
  useDismiss(open, close, box);
  return (
    <div class="vp-view" ref={box}>
      <button type="button" class="icon" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {icon}
      </button>
      {open ? (
        <section class="menu vp-menu tl-menu" aria-label={label}>
          {children(close)}
        </section>
      ) : null}
    </div>
  );
}

// -- playing, and poses ------------------------------------------------------------------------------------------

/** What the buttons depend on: whether it plays, and whether there is a key at the moment that is shown. */
function Bar({ s, refocus }: { s: Studio; refocus(): void }) {
  const { ui } = s;
  const posing = useStore(ui.posing);
  const posed = useStore(ui.posed);
  const copy = useStore(copied);
  const o = openOf(s);
  if (!o || !posing) return null;
  const bone = selectedBone(s, o);
  const { playing } = posing;
  const key = !playing && hasKey(o);
  const which = bone !== null && hasKey(o, bone) ? bone : undefined;
  const act = (run: () => unknown) => (e: MouseEvent) => {
    run();
    if (e.detail > 0) refocus();
  };
  const buttons: { label: string; short: string; hint: string; icon: JSX.Element; off: boolean; run(): unknown }[] = [
    {
      label: 'Key here',
      short: 'Key',
      hint: 'Writes the pose of the whole body down at this moment',
      icon: <IconKey />,
      off: playing || !posed,
      run: () => keepPose(s),
    },
    {
      label: 'Copy the pose',
      short: 'Copy',
      hint: 'Copies the pose of the whole body',
      icon: <IconCopy />,
      off: playing || !posed,
      run: () => copied.set(posed?.poses),
    },
    {
      label: 'Paste the pose',
      short: 'Paste',
      hint: 'Puts the copied pose at this moment',
      icon: <IconPaste />,
      off: playing || !copy,
      run: () => copy && putPose(s, copy),
    },
    {
      label: 'Paste the pose mirrored',
      short: 'Mirror',
      hint: 'Puts the copied pose here with left and right changed: the second step of a walk is the first one in the mirror',
      icon: <IconMirror />,
      off: playing || !copy,
      run: () => copy && putPose(s, copy, true),
    },
    {
      label: 'Delete the key',
      short: 'Delete',
      hint: which === undefined ? 'Takes this moment out of the movement' : `Takes the key of ${which} away at this moment`,
      icon: <IconTrash />,
      off: !key,
      run: () => deleteKeys(s, which),
    },
  ];
  return (
    <div class="tl-bar" role="toolbar" aria-label="Playing and poses">
      <button type="button" class="icon" aria-label="Key before" aria-keyshortcuts="," title="To the key before (,)" onClick={act(() => goToKey(s, -1))}>
        <IconBefore />
      </button>
      <button
        type="button"
        class="icon primary"
        aria-label={playing ? 'Stop' : 'Play the movement'}
        aria-keyshortcuts="Space"
        title={playing ? 'Stop (Space)' : 'Play the movement (Space)'}
        onClick={act(() => togglePlay(s))}
      >
        {playing ? <IconPause /> : <IconPlay />}
      </button>
      <button type="button" class="icon" aria-label="Key after" aria-keyshortcuts="." title="To the key after (.)" onClick={act(() => goToKey(s, 1))}>
        <IconAfter />
      </button>
      <span class="tl-time">{posing.time.toFixed(2)} s</span>
      <span class="grow" />
      {buttons.map(({ label, short, hint, icon, off, run }) => (
        <button key={label} type="button" class="tl-act" aria-label={label} title={hint} disabled={off} onClick={act(run)}>
          {icon}
          <span aria-hidden="true">{short}</span>
        </button>
      ))}
    </div>
  );
}

// -- the moments ----------------------------------------------------------------------------------------------------

/** The room at both ends of a lane, so that the first and the last key can be seen and pressed (CSS pixels). */
const PAD = 16;
/** How near a press may miss a key, and how far it may move and still be a press (CSS pixels). */
const KEY_REACH = { mouse: 9, touch: 18 } as const;
const SLOP = { mouse: 3, touch: 8 } as const;

const placeOf = (time: number, duration: number): string => `calc(${PAD}px + (100% - ${2 * PAD}px) * ${duration > 0 ? time / duration : 0})`;

/** The steps that are written on the ruler: at most five, so that there is room for them on a phone. */
const labelled = (duration: number): number[] => {
  const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 300].find((x) => duration / x <= 5.001) ?? 600;
  return Array.from({ length: Math.floor(duration / step + 1e-6) + 1 }, (_, i) => tidyTime(i * step));
};

type Hand = { pointer: number; x: number; kind: 'mouse' | 'touch'; bone: string | undefined; key: number | undefined; moved: boolean };

function Lanes({ s }: { s: Studio }) {
  const { ui } = s;
  const posing = useStore(ui.posing);
  const box = useRef<HTMLDivElement>(null);
  const hand = useRef<Hand | undefined>(undefined);
  const [drag, setDrag] = useState<{ bone: string | undefined; from: number; to: number } | undefined>(undefined);
  // What is dragged may be gone when something else changes the movement.
  useEffect(() => setDrag(undefined), [posing?.clip, posing?.entity]);
  const o = openOf(s);
  const clip = o?.clip;
  if (!o || !clip || !posing) return null;
  const bone = selectedBone(s, o);
  const d = clip.duration;
  const all = keysOf(clip);
  const lanes: { bone: string | undefined; label: string; keys: number[] }[] = [
    { bone: undefined, label: o.body.bones.length > 0 ? 'Whole body' : o.body.name, keys: all },
  ];
  if (bone !== null) lanes.push({ bone, label: bone, keys: keysOf(clip, bone) });

  const timeAt = (x: number): { time: number; perPixel: number } => {
    const r = box.current?.getBoundingClientRect();
    const width = Math.max(1, (r?.width ?? 1) - 2 * PAD);
    return { time: clampTime(((x - (r?.left ?? 0) - PAD) / width) * d, d), perPixel: d / width };
  };
  const down = (e: TargetedPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    const kind = e.pointerType === 'mouse' ? 'mouse' : 'touch';
    const lane = lanes[Number((e.target as Element).closest('[data-lane]')?.getAttribute('data-lane') ?? -1)];
    const { time, perPixel } = timeAt(e.clientX);
    const near = (lane?.keys ?? []).reduce<number | undefined>(
      (best, k) => (best === undefined || Math.abs(k - time) < Math.abs(best - time) ? k : best),
      undefined,
    );
    const key = near !== undefined && Math.abs(near - time) <= KEY_REACH[kind] * perPixel ? near : undefined;
    hand.current = { pointer: e.pointerId, x: e.clientX, kind, bone: lane?.bone, key, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    ui.setPosing({ playing: false, time: key ?? meantTime(time, all, d, KEY_REACH[kind] * 0.7 * perPixel) });
  };
  const move = (e: TargetedPointerEvent<HTMLDivElement>): void => {
    const h = hand.current;
    if (!h || h.pointer !== e.pointerId) return;
    if (!h.moved && Math.abs(e.clientX - h.x) <= SLOP[h.kind]) return;
    h.moved = true;
    const { time, perPixel } = timeAt(e.clientX);
    if (h.key === undefined) ui.setPosing({ time: meantTime(time, all, d, KEY_REACH[h.kind] * 0.7 * perPixel) });
    else setDrag({ bone: h.bone, from: h.key, to: meantTime(time, [], d, 0) });
  };
  const up = (e: TargetedPointerEvent<HTMLDivElement>): void => {
    const h = hand.current;
    if (!h || h.pointer !== e.pointerId) return;
    hand.current = undefined;
    const done = drag;
    if (done && h.moved) void moveKeys(s, done.from, done.to, done.bone).finally(() => setDrag(undefined));
    else setDrag(undefined);
  };
  const keys = (e: TargetedKeyboardEvent<HTMLDivElement>): void => {
    if (e.ctrlKey || e.metaKey) return;
    const step = stepOf(d);
    const way = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (way !== 0) {
      const time = clampTime(tidyTime((Math.round(posing.time / step) + way) * step), d);
      // With Alt the keys of this moment go along: those of the bone that is selected, else of the whole body.
      if (e.altKey) void (hasKey(o, bone ?? undefined) && moveKeys(s, posing.time, time, bone ?? undefined));
      else ui.setPosing({ time, playing: false });
    } else if (e.key === 'Home') ui.setPosing({ time: 0, playing: false });
    else if (e.key === 'End') ui.setPosing({ time: d, playing: false });
    else if (e.key === 'PageUp' || e.key === ',') goToKey(s, -1);
    else if (e.key === 'PageDown' || e.key === '.') goToKey(s, 1);
    else if (e.key === ' ') togglePlay(s);
    else if (e.key === 'Delete' || e.key === 'Backspace') void deleteKeys(s, bone ?? undefined);
    else return;
    e.preventDefault();
  };
  const shown = drag?.to ?? posing.time;
  return (
    <div class="tl-lanes" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div class="tl-names" aria-hidden="true">
        <span />
        {lanes.map((l) => (
          <span key={l.label}>{l.label}</span>
        ))}
      </div>
      <div class="tl-times" ref={box} style={{ '--step': `calc((100% - ${2 * PAD}px) * ${stepOf(d, 25) / d})` }}>
        <div
          class="tl-ruler"
          role="slider"
          tabIndex={0}
          aria-label="Moment"
          aria-valuemin={0}
          aria-valuemax={d}
          aria-valuenow={posing.time}
          aria-valuetext={`${posing.time} seconds${hasKey(o) ? ', a key' : ''}`}
          onKeyDown={keys}
        >
          {labelled(d).map((t) => (
            <span key={t} style={{ left: placeOf(t, d) }}>
              {t}
            </span>
          ))}
        </div>
        {lanes.map((l, i) => (
          <div key={l.label} class="tl-lane" data-lane={i} data-keys={l.keys.join(' ')}>
            {l.keys.map((k) => {
              const going = drag !== undefined && drag.bone === l.bone && drag.from === k;
              return (
                <span
                  key={k}
                  class={`tl-key${Math.abs(k - posing.time) < 0.0005 && !drag ? ' on' : ''}${going ? ' going' : ''}`}
                  style={{ left: placeOf(going ? drag.to : k, d) }}
                />
              );
            })}
          </div>
        ))}
        {bone === null && o.body.bones.length > 0 ? <p class="tl-hint muted">Drag an arm or a leg in the scene: that makes a key at this moment.</p> : null}
        <div class="tl-now" style={{ left: placeOf(shown, d) }} aria-hidden="true">
          <span class="tl-at">{shown.toFixed(2)}</span>
        </div>
      </div>
    </div>
  );
}
