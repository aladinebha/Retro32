/** What the buttons and keys of the Cinematic Studio do to the cinematic that is open. */
import type { JsonObject } from '@retro32/commands';
import type { Cinematic, Track } from '@retro32/protocol/cinematic';
import type { Edits } from './edit.ts';
import type { FilmController } from './film-controller.ts';
import {
  addedAt,
  type CameraPlace,
  type Changed,
  cameraAt,
  filmOf,
  momentsOf,
  moved,
  type NewTrack,
  patched,
  placeAt,
  putCamera,
  putMove,
  type Refusal,
  type Spot,
  shotAt,
  spotAt,
  timeOf,
  trackFor,
  trackName,
  without,
} from './film-model.ts';
import { pictureSize } from './geometry2d.ts';
import type { EditorHost } from './host.ts';
import type { Span } from './lanes.tsx';
import { nextKey } from './lanes-model.ts';
import { BLACK, presetsFor } from './presets.ts';
import { entityOf, freeName, sceneOf } from './project-view.ts';
import { toast } from './toasts.ts';
import type { EditorUi, Filming } from './ui-state.ts';

export interface FilmStudio {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  /** The picture, as soon as it is there. */
  picture: FilmController | undefined;
}

export interface OpenFilm {
  film: Cinematic;
  at: Filming;
  track: Track | undefined;
}

/** The cinematic that is open, and what is worked on in it. */
export function openFilm(s: Pick<FilmStudio, 'host' | 'ui'>): OpenFilm | undefined {
  const at = s.ui.film.get();
  const film = at && filmOf(s.host.project, at.id);
  return film && { film, at, track: film.tracks.find((t) => t.id === at.track) };
}

/** Sends a changed track to the project, and works on what has changed. */
export async function keepTrack(s: FilmStudio, film: Cinematic, changed: Changed | Refusal | undefined, goThere = false): Promise<boolean> {
  if (!changed) return false;
  if ('problem' in changed) {
    toast('error', changed.problem);
    return false;
  }
  const same = film.tracks.some((t) => t === changed.track);
  if (!same && !(await s.edits.does('cinematic.setTrack', { id: film.id, track: changed.track as unknown as JsonObject }))) return false;
  const now = filmOf(s.host.project, film.id);
  const time = goThere && now ? timeOf(now, changed.spot) : undefined;
  s.ui.setFilm({ item: undefined, key: undefined, ...changed.spot, ...(time === undefined ? {} : { time }) });
  return true;
}

export const moveMark = (s: FilmStudio, spot: Spot, to: Span): Promise<boolean> => {
  const o = openFilm(s);
  return o ? keepTrack(s, o.film, moved(o.film, spot, to), true) : Promise.resolve(false);
};

/** Changes values of what is chosen. A time moves it, and everything else is written into it. */
export async function patchSpot(s: FilmStudio, patch: JsonObject): Promise<boolean> {
  const o = openFilm(s);
  if (!o?.track || o.at.item === undefined) return false;
  const spot: Spot = { track: o.track.id, item: o.at.item, key: o.at.key };
  const { time, ...rest } = patch;
  const track = Object.keys(rest).length > 0 ? patched(o.track, spot, rest) : o.track;
  if (typeof time !== 'number') return keepTrack(s, o.film, { track, spot });
  const film = { ...o.film, tracks: o.film.tracks.map((t) => (t.id === track.id ? track : t)) };
  // The keys of a shot count from the shot, and so does their field.
  const from = spot.key === undefined ? 0 : (timeOf(film, { track: spot.track, item: spot.item }) ?? 0);
  return keepTrack(s, o.film, moved(film, spot, { time: from + time }), true);
}

/** The camera as it is at this moment: as the shot has it, and where that says nothing, as the picture shows it. */
export function cameraHere(s: FilmStudio, o: OpenFilm, view: '2d' | '3d'): CameraPlace | undefined {
  const now = s.picture?.cameraNow(view);
  const shot = o.track?.type === 'camera' ? o.track.shots[shotAt(o.track, o.at.time)] : undefined;
  // Seen from somebody, the places are not those of the scene.
  return shot && shot.follow === undefined ? { ...now, ...cameraAt(shot, o.at.time) } : now;
}
const viewOf = (s: FilmStudio, track: { view?: '2d' | '3d' | undefined }): '2d' | '3d' => track.view ?? (s.host.project.kind === '2d' ? '2d' : '3d');

/** A cut, a line, a sound, an event: whatever the chosen track is made of, at this moment. */
export async function addHere(s: FilmStudio): Promise<void> {
  const o = openFilm(s);
  if (!o?.track) return;
  s.ui.setFilm({ playing: false });
  const now = o.track.type === 'camera' ? cameraHere(s, o, viewOf(s, o.track)) : undefined;
  await keepTrack(s, o.film, addedAt(s.host.project, o.film, o.track, o.at.time, now), true);
}

/** Writes down where the camera or the thing is at this moment. */
export async function keyHere(s: FilmStudio): Promise<void> {
  const o = openFilm(s);
  if (!o?.track) return;
  s.ui.setFilm({ playing: false });
  const { track, film, at } = o;
  if (track.type === 'camera') {
    const shot = track.shots[shotAt(track, at.time)];
    await keepTrack(s, film, putCamera(track, at.time, shot ? cameraAt(shot, at.time) : (cameraHere(s, o, viewOf(s, track)) ?? {})));
  } else if (track.type === 'move') {
    const thing = entityOf(sceneOf(s.host.project, film.scene), track.entity);
    const { position, rotation } = placeAt(track, thing, at.time);
    // How it is turned is written down once something turns it.
    const turns = track.keys.some((k) => k.rotation !== undefined);
    await keepTrack(s, film, putMove(track, at.time, { ...(position ? { position } : {}), ...(turns && rotation !== undefined ? { rotation } : {}) }));
  }
}

/** Takes away what is chosen. The last shot goes with its track. */
export async function removeHere(s: FilmStudio): Promise<void> {
  const o = openFilm(s);
  if (!o?.track || o.at.item === undefined) return;
  const left = without(o.track, { track: o.track.id, item: o.at.item, key: o.at.key });
  if (left) await keepTrack(s, o.film, left);
  else await removeTrack(s);
}

export async function removeTrack(s: FilmStudio): Promise<void> {
  const o = openFilm(s);
  if (!o?.track) return;
  const name = trackName(o.track, sceneOf(s.host.project, o.film.scene));
  if (!(await s.edits.does('cinematic.removeTrack', { id: o.film.id, track: o.track.id }))) return;
  s.ui.setFilm({ track: undefined });
  toast('info', `Took "${name}" out of the cinematic.`, { action: { label: 'Undo', run: () => void s.edits.undo() } });
}

/** Goes to the next moment at which something happens: on the chosen track, or on any of them. */
export function goToNext(s: FilmStudio, way: 1 | -1): void {
  const o = openFilm(s);
  if (!o) return;
  const time = nextKey(momentsOf(o.film, o.track?.id), o.at.time, way, false);
  if (time === undefined) return;
  s.ui.setFilm({ time, playing: false, ...(o.track ? { item: undefined, key: undefined, ...spotAt(o.film, o.track, time) } : {}) });
}

/** Chooses the track above or below. */
export function goToTrack(s: FilmStudio, way: 1 | -1): void {
  const o = openFilm(s);
  if (!o || o.film.tracks.length === 0) return;
  const { tracks } = o.film;
  const i = o.track ? tracks.indexOf(o.track) + way : way > 0 ? 0 : tracks.length - 1;
  const track = tracks[i];
  if (track) s.ui.setFilm({ ...spotAt(o.film, track, o.at.time) });
}

/** Adds a track. Words need a text to stand on: when the scene has none, one is made at the bottom of the picture. */
export async function addTrack(s: FilmStudio, n: Pick<NewTrack, 'type' | 'view'>, thing?: number): Promise<boolean> {
  const o = openFilm(s);
  if (!o) return false;
  s.ui.setFilm({ playing: false });
  const text = n.type === 'text' && thing === undefined ? await newWords(s, o.film) : thing;
  if (n.type === 'text' && text === undefined) return false;
  const now = n.type === 'camera' ? s.picture?.cameraNow(n.view ?? viewOf(s, {})) : undefined;
  const film = filmOf(s.host.project, o.film.id) ?? o.film;
  return keepTrack(s, film, trackFor(s.host.project, film, n, text, o.at.time, now));
}

async function newWords(s: FilmStudio, film: Cinematic): Promise<number | undefined> {
  const { project, files } = s.host;
  const scene = sceneOf(project, film.scene);
  const plan = presetsFor('2d')
    .find((p) => p.id === 'text')
    ?.plan(project, scene ?? { id: film.scene, name: '', entities: [] }, files);
  if (!scene || !plan || !('steps' in plan)) return undefined;
  const [width, height] = pictureSize(project);
  const side = Math.round(width / 16);
  const steps = plan.steps.map((step) => {
    if (step.method !== 'entity.create') return step;
    const { components } = step.params as { components: { Text2D: JsonObject } };
    const text = { ...components.Text2D, text: '', width: width - 2 * side, speed: 40, shadow: BLACK };
    return {
      ...step,
      params: {
        scene: scene.id,
        name: freeName(new Set(scene.entities.map((e) => e.name)), 'Subtitles', ' '),
        components: { Transform2D: { position: [Math.round(width / 2), Math.round(height * 0.86)] }, Text2D: text },
      },
    };
  });
  const had = new Set(scene.entities.map((e) => e.id));
  if (!(await s.edits.run(steps))) return undefined;
  return sceneOf(s.host.project, film.scene)?.entities.find((e) => !had.has(e.id))?.id;
}
