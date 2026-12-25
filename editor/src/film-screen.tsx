/**
 * The Cinematic Studio, in Animate: the picture as the player sees it, and under it the tracks of the cinematic on the timeline. It loads when a cinematic
 * is first opened. What its buttons do is in `film-edits.ts`, the picture is `film-controller.ts`, and the fields of what is chosen are in `film-panel.tsx`.
 */
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import { FilmController, type FilmState } from './film-controller.ts';
import { addHere, addTrack, type FilmStudio, goToNext, goToTrack, keyHere, moveMark, openFilm, removeHere } from './film-edits.ts';
import {
  castOf,
  filmOf,
  lanesOf,
  momentsOf,
  type NewTrack,
  nameOfFilm,
  newTracks,
  spotOf,
  TRACK_TONE,
  type TrackType,
  textOfFilms,
  withTrack,
} from './film-model.ts';
import type { EditorHost } from './host.ts';
import {
  IconCamera,
  IconCut,
  IconEye,
  IconLetters,
  IconLight,
  IconMove,
  IconPause,
  IconPerson,
  IconPlay,
  IconPlus,
  IconRestart,
  IconSound,
  IconSparkle,
  IconTrash,
  IconZoomIn,
  IconZoomOut,
  make,
} from './icons.tsx';
import { Lanes } from './lanes.tsx';
import { stepOf } from './lanes-model.ts';
import { sceneOf } from './project-view.ts';
import { Store } from './store.ts';
import { messageOf } from './toasts.ts';
import { useDismiss } from './ui/menu.tsx';
import type { EditorUi, Filming } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';

const IconBefore = make('M11.5 3.5v9L6 8zM3.5 3.5v9');
const IconAfter = make('M4.5 3.5v9L10 8zM12.5 3.5v9');
const IconKey = make('M6 3.5 10 8 6 12.5 2 8zM12.5 9.5v4M10.5 11.5h4');

const TRACK_ICON: Readonly<Record<TrackType, () => JSX.Element>> = {
  camera: IconCamera,
  move: IconMove,
  clip: IconPerson,
  text: IconLetters,
  sound: IconSound,
  show: IconEye,
  look: IconLight,
  event: IconSparkle,
};

/** What the button that puts something on the chosen track is called. */
const ADD: Readonly<Record<TrackType, { label: string; hint: string }>> = {
  camera: { label: 'Cut', hint: 'Another shot begins here, seen from where the camera is now' },
  move: { label: 'Key', hint: 'Writes down where it is at this moment' },
  clip: { label: 'Clip', hint: 'Another clip begins here' },
  text: { label: 'Line', hint: 'Another line begins here' },
  sound: { label: 'Sound', hint: 'Another sound begins here' },
  show: { label: 'Show', hint: 'It appears here, or goes away' },
  look: { label: 'Key', hint: 'Writes down the light and the look at this moment' },
  event: { label: 'Event', hint: 'Something is told to the scripts here' },
};

/** What a drag in the picture does. */
const HINTS: Partial<Record<TrackType, Record<'2d' | '3d', string>>> = {
  camera: {
    '2d': 'Drag the picture to move the camera, turn the wheel to go nearer. That makes a key at this moment.',
    '3d': 'Drag to go around, with Shift to slide, and turn the wheel to go nearer. That makes a key at this moment.',
  },
  move: {
    '2d': 'Drag in the picture to move it. That makes a key at this moment.',
    '3d': 'Drag in the picture to move it over the ground, with Shift up and down. That makes a key at this moment.',
  },
};

const IDLE = new Store<FilmState>({ ready: false, note: undefined, changed: undefined, again: false, sound: true });
const withoutTime = (f: Filming | undefined): string => JSON.stringify([f?.id, f?.playing, f?.track, f?.item, f?.key]);

export function FilmScreen({ host, ui, edits, onPlay }: { host: EditorHost; ui: EditorUi; edits: Edits; onPlay(id: string): void }) {
  const area = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [picture, setPicture] = useState<FilmController | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  useSelected(host.state, (s) => s.revision);
  const at = ui.film.get();
  useSelected(ui.film, withoutTime);
  const state = useStore(picture?.state ?? IDLE);
  useEffect(() => {
    const [a, b] = [area.current, box.current];
    if (!a || !b) return;
    let live = true;
    let made: FilmController | undefined;
    FilmController.start({ host, ui, edits, area: a, picture: b, wasmUrl: new URL('retro32_ffi.wasm', document.baseURI).href }).then(
      (c) => {
        if (!live) return c.dispose();
        made = c;
        setPicture(c);
      },
      (e) => live && setFailure(messageOf(e)),
    );
    return () => {
      live = false;
      made?.dispose();
    };
  }, [host, ui, edits]);
  const film = at && filmOf(host.project, at.id);
  if (!film) return null;
  const s: FilmStudio = { host, ui, edits, picture };
  const track = film.tracks.find((t) => t.id === at.track);
  const kind = host.project.kind as '2d' | '3d' | 'hybrid';
  const scene = sceneOf(host.project, film.scene);
  const deep =
    track?.type === 'camera'
      ? (track.view ?? (kind === '2d' ? '2d' : '3d')) === '3d'
      : track?.type === 'move' && scene?.entities.find((e) => e.id === track.entity)?.components.Transform3D !== undefined;
  const hint = track && HINTS[track.type]?.[deep ? '3d' : '2d'];
  const note = failure ?? state.note;
  return (
    <div class="vp film">
      <div class="vp-bar" role="toolbar" aria-label="Cinematic">
        <div class="vp-float film-title">
          <strong>{nameOfFilm(film)}</strong>
          <span class="muted">in {scene?.name}</span>
        </div>
        <span class="grow" />
        <div class="vp-float">
          <button
            type="button"
            class="icon"
            aria-label="Sound"
            title="Sound in the studio"
            aria-pressed={state.sound}
            onClick={() => picture?.setSound(!state.sound)}
          >
            <IconSound />
          </button>
          <button
            type="button"
            class="icon"
            aria-label="Again and again"
            title="Again and again"
            aria-pressed={state.again}
            onClick={() => picture?.setAgain(!state.again)}
          >
            <IconRestart />
          </button>
          <button
            type="button"
            title="Begins the game with this cinematic, as a player sees it: it can be skipped, and the game goes on after it"
            onClick={() => onPlay(film.id)}
          >
            <IconPlay /> In the game
          </button>
        </div>
      </div>
      <div
        class={`vp-area${hint ? ' holds' : ''}`}
        ref={area}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a drawing surface that handles its own keys is what role="application" is for
        tabIndex={0}
        role="application"
        aria-label="Picture of the cinematic"
        aria-describedby="film-help"
      >
        <div class="vp-picture-box" ref={box} />
        {!state.ready && !failure ? <p class="vp-loading muted">Loading the picture…</p> : null}
        {note ? <output class="vp-note warn">{note}</output> : null}
      </div>
      <p id="film-help" class="film-hint muted">
        {hint ??
          (film.tracks.length === 0
            ? 'What happens? Add a track: a camera for what the player sees, words, somebody who walks in.'
            : 'Choose a track to change it. Drag along the times to look through the cinematic.')}
      </p>
      <section class="timeline" aria-label="Timeline">
        <FilmBar s={s} refocus={() => area.current?.focus({ preventScroll: true })} />
        <FilmLanes s={s} changed={state.changed} refocus={() => area.current?.focus({ preventScroll: true })} />
      </section>
    </div>
  );
}

// -- the buttons --------------------------------------------------------------------------------------------------

/** How much wider than the page the timeline is drawn. */
const zoom = new Store(1);
const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16];

const clock = (t: number): string => (t < 60 ? `${t.toFixed(2)} s` : `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`);

function FilmBar({ s, refocus }: { s: FilmStudio; refocus(): void }) {
  const { ui } = s;
  useStore(ui.film);
  const wide = useStore(zoom);
  const o = openFilm(s);
  if (!o) return null;
  const { at, track, film } = o;
  const act = (run: () => unknown) => (e: MouseEvent) => {
    run();
    if (e.detail > 0) refocus();
  };
  const add = track && ADD[track.type];
  const step = (way: 1 | -1): void => zoom.set(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(wide) + way))] ?? 1);
  return (
    <div class="tl-bar" role="toolbar" aria-label="Playing and tracks">
      <button type="button" class="icon" aria-label="Before" aria-keyshortcuts="," title="To what comes before (,)" onClick={act(() => goToNext(s, -1))}>
        <IconBefore />
      </button>
      <button
        type="button"
        class="icon primary"
        aria-label={at.playing ? 'Stop' : 'Play the cinematic'}
        aria-keyshortcuts="Space"
        title={at.playing ? 'Stop (Space)' : 'Play the cinematic (Space)'}
        onClick={act(() => ui.setFilm({ playing: !at.playing }))}
      >
        {at.playing ? <IconPause /> : <IconPlay />}
      </button>
      <button type="button" class="icon" aria-label="After" aria-keyshortcuts="." title="To what comes after (.)" onClick={act(() => goToNext(s, 1))}>
        <IconAfter />
      </button>
      <span class="tl-time">{clock(at.time)}</span>
      <span class="grow" />
      {film.tracks.length > 0 ? <AddTrack s={s} refocus={refocus} /> : null}
      {track && add ? (
        <button type="button" class="tl-act" aria-label={`Add here: ${add.label}`} title={add.hint} onClick={act(() => addHere(s))}>
          {track.type === 'camera' ? <IconCut /> : track.type === 'move' ? <IconKey /> : <IconPlus />}
          <span aria-hidden="true">{add.label}</span>
        </button>
      ) : null}
      {track?.type === 'camera' ? (
        <button type="button" class="tl-act" aria-label="Key here" title="Writes down where the camera is at this moment" onClick={act(() => keyHere(s))}>
          <IconKey />
          <span aria-hidden="true">Key</span>
        </button>
      ) : null}
      <button
        type="button"
        class="tl-act film-delete"
        aria-label="Delete what is chosen"
        title="Takes what is chosen on the track away"
        disabled={at.item === undefined}
        onClick={act(() => removeHere(s))}
      >
        <IconTrash />
        <span aria-hidden="true">Delete</span>
      </button>
      <button type="button" class="icon" aria-label="Show more of it at once" title="Show more of it at once" disabled={wide <= 1} onClick={() => step(-1)}>
        <IconZoomOut />
      </button>
      <button type="button" class="icon" aria-label="Show it larger" title="Show it larger" disabled={wide >= 16} onClick={() => step(1)}>
        <IconZoomIn />
      </button>
    </div>
  );
}

// -- another track ----------------------------------------------------------------------------------------------------

function AddTrack({ s, refocus }: { s: FilmStudio; refocus(): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const close = (): void => setOpen(false);
  useDismiss(open, close, box);
  return (
    <div class="vp-view" ref={box}>
      <button type="button" class="tl-act" aria-label="Add a track" title="Something else that happens" aria-expanded={open} onClick={() => setOpen(!open)}>
        <IconPlus />
        <span aria-hidden="true">Track</span>
      </button>
      {open ? (
        <section class="menu vp-menu tl-menu film-menu" aria-label="Add a track">
          <TrackKinds
            s={s}
            done={() => {
              close();
              refocus();
            }}
          />
        </section>
      ) : null}
    </div>
  );
}

/** The kinds of tracks; one that is about a thing asks which. */
function TrackKinds({ s, done }: { s: FilmStudio; done(): void }) {
  const o = openFilm(s);
  const [about, setAbout] = useState<NewTrack | undefined>(undefined);
  const which = useRef<HTMLSelectElement>(null);
  useEffect(() => which.current?.focus(), [about]);
  if (!o) return null;
  const add = (n: NewTrack, thing?: number): void => void addTrack(s, n, thing).then((made) => made && done());
  if (about) {
    const { entity } = s.ui.selection.get();
    // Words get a text of their own, or the one that other cinematics use: any other text of the scene belongs to the game.
    const words = about.type === 'text';
    const first = words ? textOfFilms(s.host.project, o.film.scene) : (about.things?.find((e) => e.id === entity) ?? about.things?.[0])?.id;
    return (
      <form
        class="film-which"
        onSubmit={(e) => {
          e.preventDefault();
          add(about, which.current?.value ? Number(which.current.value) : undefined);
        }}
      >
        <label for="film-thing">{words ? 'On which text?' : `${about.label}: who or what?`}</label>
        <select id="film-thing" ref={which} defaultValue={first === undefined ? '' : String(first)}>
          {words ? <option value="">A new text for subtitles</option> : null}
          {about.things?.map((e) => (
            <option key={e.id} value={String(e.id)}>
              {e.name}
            </option>
          ))}
        </select>
        <button type="submit" class="primary">
          Add
        </button>
      </form>
    );
  }
  return (
    <div class="film-kinds">
      {newTracks(s.host.project, o.film).map((n) => {
        const Icon = TRACK_ICON[n.type];
        const { things } = n;
        return (
          <button
            key={`${n.type}${n.view ?? ''}`}
            type="button"
            class="choice"
            data-tone={TRACK_TONE[n.type]}
            onClick={() => (things === undefined || things.length < (n.type === 'text' ? 1 : 2) ? add(n, things?.[0]?.id) : setAbout(n))}
          >
            <Icon />
            <span>
              <strong>{n.label}</strong>
              <small>{n.about}</small>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// -- the tracks ----------------------------------------------------------------------------------------------------------

function FilmLanes({ s, changed, refocus }: { s: FilmStudio; changed: FilmState['changed']; refocus(): void }) {
  const { ui, host } = s;
  const at = useStore(ui.film);
  const wide = useStore(zoom);
  const o = openFilm(s);
  const film = o && (changed ? withTrack(o.film, changed) : o.film);
  const scene = film && sceneOf(host.project, film.scene);
  // A drag in the picture makes a key: it is chosen when it is there, not before.
  const lanes = useMemo(
    () => (film ? lanesOf(film, scene, { track: at?.track, item: at?.item, key: at?.key }, castOf(host.project)) : []),
    [o?.film, changed, scene, at?.track, at?.item, at?.key],
  );
  const moments = useMemo(() => (film ? momentsOf(film) : []), [o?.film, changed]);
  if (!film || !at) return null;
  if (film.tracks.length === 0) return <TrackKinds s={s} done={refocus} />;
  return (
    <Lanes
      seconds={film.seconds}
      time={at.time}
      lanes={lanes}
      zoom={wide}
      step={stepOf(film.seconds / wide, 240)}
      finds={moments}
      sticks={moments}
      markers={film.markers ?? []}
      says={moments.some((m) => Math.abs(m - at.time) < 0.0005) ? 'something begins here' : ''}
      write={(t) => (film.seconds < 60 ? String(t) : `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`)}
      onTime={(time) => ui.setFilm({ time, playing: false })}
      onName={(lane) => ui.setFilm({ item: undefined, key: undefined, ...spotOf(lane.id, undefined) })}
      onPress={(lane, mark) => ui.setFilm({ item: undefined, key: undefined, ...spotOf(lane.id, mark?.id) })}
      onMove={(lane, mark, to) => moveMark(s, spotOf(lane.id, mark.id), to)}
      onNudge={(to) => {
        const { track, item, key } = ui.film.get() ?? {};
        if (track !== undefined && item !== undefined) void moveMark(s, { track, item, key }, { time: to });
      }}
      onWish={(wish) => {
        if (wish === 'before' || wish === 'after') goToNext(s, wish === 'before' ? -1 : 1);
        else if (wish === 'up' || wish === 'down') goToTrack(s, wish === 'up' ? -1 : 1);
        else if (wish === 'play') ui.setFilm({ playing: !at.playing });
        else void removeHere(s);
      }}
    />
  );
}
