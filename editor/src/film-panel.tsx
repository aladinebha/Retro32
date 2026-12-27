/**
 * What is right of the Cinematic Studio: the fields of the shot, line, key or item that is chosen, of its track, and of the cinematic as a whole. The fields
 * come from the schema that the project is checked against, so there is one for everything that a cinematic can say.
 */
import type { Json, JsonObject } from '@retro32/commands';
import type { CameraTrack, Cinematic, Track } from '@retro32/protocol/cinematic';
import type { VariableKind } from '@retro32/protocol/variables';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import { type FilmStudio, openFilm, patchSpot, removeHere, removeTrack } from './film-edits.ts';
import { clipsOfThing, filmsOf, nameOfFilm, type TrackType, trackName } from './film-model.ts';
import type { EditorHost } from './host.ts';
import { IconTrash } from './icons.tsx';
import { Block, useFolds } from './inspector.tsx';
import { BLACK } from './presets.ts';
import { assetsOf, entityOf, type SceneView, sceneOf, scenesOf } from './project-view.ts';
import { Fields, type FormContext, type Hint, isObject, type JSchema, PickSelect } from './schema-form.tsx';
import { messageOf, toast } from './toasts.ts';
import type { EditorUi, Filming } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';

interface Schemas {
  film: JSchema;
  track(type: TrackType): JSchema;
}
const read = new WeakMap<EditorHost, Promise<Schemas>>();

/** The schema of a cinematic, asked once. */
function schemasOf(host: EditorHost): Promise<Schemas> {
  let ready = read.get(host);
  if (!ready) {
    ready = host.call('project.schema', { part: 'cinematic' }).then((r) => {
      const film = r.schema as unknown as JSchema;
      const tracks = film.properties?.tracks?.items?.oneOf ?? [];
      return { film, track: (type) => tracks.find((t) => t.properties?.type?.const === type) ?? {} };
    });
    read.set(host, ready);
  }
  return ready;
}

const withoutTime = (f: Filming | undefined): string => JSON.stringify([f?.id, f?.track, f?.item, f?.key]);

export function FilmPanel({ host, ui, edits }: { host: EditorHost; ui: EditorUi; edits: Edits }) {
  useSelected(host.state, (s) => s.revision);
  useSelected(ui.film, withoutTime);
  const [schemas, setSchemas] = useState<Schemas | undefined>(undefined);
  const [isOpen, toggle] = useFolds();
  useEffect(() => {
    let live = true;
    schemasOf(host).then(
      (made) => live && setSchemas(made),
      (e) => toast('error', `Could not read what a cinematic can have: ${messageOf(e)}`),
    );
    return () => {
      live = false;
    };
  }, [host]);
  const s: FilmStudio = { host, ui, edits, picture: undefined };
  const o = openFilm(s);
  if (!o || !schemas) return null;
  const { film, track, at } = o;
  const scene = sceneOf(host.project, film.scene);
  const block = (id: string, title: string, children: ComponentChildren) => (
    <Block id={id} title={title} open={isOpen(id)} onToggle={() => toggle(id)}>
      {children}
    </Block>
  );
  return (
    <div class="panel-body film-panel">
      {track && at.item !== undefined
        ? block('film-spot', spotTitle(track, at), <SpotFields key={withoutTime(at)} s={s} track={track} schemas={schemas} scene={scene} />)
        : null}
      {track
        ? block(
            'film-track',
            `Track: ${trackName(track, scene)}`,
            <TrackFields key={track.id} s={s} film={film} track={track} schemas={schemas} scene={scene} />,
          )
        : null}
      {block('film-all', 'Cinematic', <FilmFields key={film.id} s={s} film={film} schemas={schemas} scene={scene} />)}
    </div>
  );
}

const WORD: Readonly<Record<TrackType, string>> = {
  camera: 'Shot',
  move: 'Key',
  clip: 'Clip',
  text: 'Line',
  sound: 'Sound',
  show: 'Seen or not',
  look: 'Key',
  event: 'Event',
};

function spotTitle(track: Track, at: Filming): string {
  const n = (at.item ?? 0) + 1;
  if (track.type !== 'camera') return `${WORD[track.type]} ${n}`;
  return at.key === undefined ? (track.shots[n - 1]?.name ?? `Shot ${n}`) : `Key ${at.key + 1} of shot ${n}`;
}

type Named = readonly { id: string | number; name: string }[];
const thingsIn = (scene: SceneView | undefined, ...parts: string[]): Named =>
  (scene?.entities ?? []).filter((e) => parts.length === 0 || parts.some((n) => e.components[n] !== undefined)).map((e) => ({ id: e.id, name: e.name }));

/** The variables of the project, or those that are true or false. */
interface Declared {
  id: string;
  type: VariableKind;
}
const variables = (host: EditorHost): readonly Declared[] => (host.project.variables ?? []) as unknown as readonly Declared[];
/** The variables that can do what is asked of them. */
const SWITCH = ['bool'];
const COUNTS = ['int', 'number'];
/** An event has one value: a list is not set by it. */
const HOLDS = ['any', 'bool', 'int', 'number', 'text'];
const variablesIn = (host: EditorHost, kinds: readonly string[]): Named =>
  variables(host).flatMap((v) => (kinds.includes(v.type) ? [{ id: v.id, name: v.id }] : []));

/** What a variable is set to first, when nobody has said yet to what. */
const firstValue = (host: EditorHost, id: string | undefined): Json => {
  const type = variables(host).find((v) => v.id === id)?.type;
  return type === 'text' ? '' : COUNTS.includes(type ?? '') ? 1 : true;
};
/** The value of an event has the kind of its variable. */
function valueSchema(host: EditorHost, id: unknown, now: unknown, own: JSchema | undefined): JSchema {
  const type = variables(host).find((v) => v.id === id)?.type;
  const { description } = own ?? {};
  const of = type === 'bool' ? 'boolean' : type === 'int' ? 'integer' : type === 'number' ? 'number' : type === 'text' ? 'string' : typeof now;
  return of !== 'object' ? { type: of, ...(description === undefined ? {} : { description }) } : (own ?? {});
}

const LABELS: Readonly<Record<string, string>> = {
  'shot.time': 'Begins at',
  'shot.blend': 'Goes over in',
  'shot.interpolation': 'Between keys',
  'camera.time': 'Seconds after the shot begins',
  'camera.centre': 'Middle of the picture',
  'camera.rotation': 'Turned',
  'camera.eye': 'Where it is',
  'camera.target': 'What it looks at',
  'camera.fovY': 'Angle of view',
  'camera.roll': 'Leans',
  'text.time': 'Begins at',
  'text.seconds': 'Is seen for',
  'text.who': 'Who says it',
  'text.text': 'Words',
  'sound.time': 'Begins at',
  'sound.entity': 'Comes from',
  'clip.time': 'Begins at',
  'event.var': 'Variable',
  'event.time': 'At',
  'show.time': 'At',
  'show.visible': 'It is seen',
  'move.time': 'At',
  'look.time': 'At',
  'look.fadeColor': 'Colour of the fade',
  'look.clearColor': 'Background',
  'look.fogNear': 'Fog begins at',
  'look.fogFar': 'Fog is thick at',
  'look.fogColor': 'Colour of the fog',
  'look.light': 'Light in 2D',
  'look.sun': 'Light of the sun',
  'look.ambient': 'Light from all around',
  'look.ground': 'Light from below',
  'track.entity': 'Who or what',
  'track.speaker': 'Text for the name',
  'track.back': 'Back to the camera of the game in',
  'track.interpolation': 'Between keys',
  'film.seconds': 'Length in seconds',
  'film.opens': 'Plays when the scene begins',
  'film.once': 'Only once: the variable that remembers it',
  'film.skippable': 'Can be skipped',
  'film.skipHint': 'Says how to skip',
  'film.hud': 'The game’s own display stays',
  'film.bars': 'Black bars',
  'film.next.scene': 'Goes on in',
  'film.next.at': 'Comes in at',
};

interface PartProps {
  s: FilmStudio;
  schemas: Schemas;
  scene: SceneView | undefined;
}

const contextFor = (
  { s, scene }: PartProps,
  hints: Readonly<Record<string, Hint>>,
  defaults?: Readonly<Record<string, unknown>>,
  entity?: number,
): FormContext => ({
  project: s.host.project,
  files: s.host.files,
  scene,
  entity: entityOf(scene, entity),
  hints,
  labels: LABELS,
  defaults,
  ids: 'film-',
});

/** The fields of what is chosen on the timeline. */
function SpotFields(p: PartProps & { track: Track }) {
  const { s, track, schemas, scene } = p;
  const at = s.ui.film.get();
  const own = schemas.track(track.type).properties ?? {};
  const list = track.type === 'camera' ? track.shots : 'keys' in track ? track.keys : track.items;
  const part = at?.item === undefined ? undefined : list[at.item];
  if (!part) return null;
  let schema = (own.shots ?? own.keys ?? own.items)?.items ?? {};
  let value = part as unknown as Record<string, unknown>;
  let scope: string = track.type === 'camera' ? 'shot' : track.type;
  let skip: string[] = [];
  let hints: Record<string, Hint> = {};
  let defaults: Record<string, unknown> | undefined;
  const { project } = s.host;
  const flat = track.type === 'camera' && viewOf(track, project.kind) === '2d';
  if (track.type === 'camera' && at?.key !== undefined) {
    schema = schema.properties?.keys?.items ?? {};
    value = (track.shots[at.item ?? 0]?.keys[at.key] ?? {}) as unknown as Record<string, unknown>;
    scope = 'camera';
    skip = flat ? ['eye', 'target', 'fovY', 'roll'] : ['centre', 'zoom', 'rotation'];
    hints = { 'camera.rotation': { kind: 'angle' }, 'camera.roll': { kind: 'angle' } };
  } else if (track.type === 'camera') {
    skip = ['keys'];
    hints = { 'shot.follow': { kind: 'pick', from: thingsIn(scene, flat ? 'Transform2D' : 'Transform3D'), none: '(nobody)' } };
    defaults = { blend: 0, interpolation: 'smooth', speed: 8 };
  } else if (track.type === 'move') {
    const deep = entityOf(scene, track.entity)?.components.Transform3D !== undefined;
    const three = (more: Partial<JSchema> = {}): JSchema => ({
      type: 'array',
      items: { type: 'number' },
      minItems: deep ? 3 : 2,
      maxItems: deep ? 3 : 2,
      ...more,
    });
    schema = {
      ...schema,
      properties: {
        ...(schema.properties?.time ? { time: schema.properties.time } : {}),
        position: three(),
        rotation: deep ? three() : { type: 'number' },
        scale: three(),
      },
    };
    hints = { 'move.rotation': deep ? { kind: 'turns' } : { kind: 'angle' } };
  } else if (track.type === 'clip') {
    hints = { 'clip.clip': { kind: 'pick', from: clipsOfThing(project, entityOf(scene, track.entity)).map((id) => ({ id, name: id })), none: '' } };
    if (entityOf(scene, track.entity)?.components.AnimationPlayer === undefined) skip = ['speed', 'blend'];
    defaults = { speed: 1, blend: 0 };
  } else if (track.type === 'text') {
    const people = (project.story as { characters?: { id: string; name: string }[] } | undefined)?.characters ?? [];
    hints = { 'text.text': { kind: 'lines' }, 'text.who': { kind: 'pick', from: people, none: '(nobody: it is told)' } };
    skip = ['id'];
  } else if (track.type === 'sound') {
    hints = {
      'sound.sound': { kind: 'pick', from: assetsOf(project, 'sound').map((a) => ({ id: a.id, name: a.id })), none: '(silence)' },
      'sound.entity': { kind: 'pick', from: thingsIn(scene, 'Transform2D', 'Transform3D'), none: '(everywhere)' },
    };
    defaults = { as: 'sound', volume: 1, fade: 1 };
    if ((value.as ?? 'sound') === 'sound') skip = ['fade'];
  } else if (track.type === 'event') {
    schema = schema.oneOf?.find((o) => o.properties?.type?.const === value.type) ?? schema;
    skip = ['type'];
    hints = { 'event.var': { kind: 'pick', from: variablesIn(s.host, value.type === 'add' ? COUNTS : HOLDS), none: '' } };
    if (value.type === 'set')
      schema = { ...schema, properties: { ...schema.properties, value: valueSchema(s.host, value.var, value.value, schema.properties?.value) } };
  } else if (track.type === 'look') {
    defaults = { glow: 0, grain: 0, vignette: 0, fade: 0, fadeColor: BLACK };
    skip = project.kind === '2d' ? ['fogNear', 'fogFar', 'fogColor', 'sun', 'ambient', 'ground'] : project.kind === '3d' ? ['light'] : [];
  }
  return (
    <>
      {track.type === 'event' ? <EventKind s={s} value={value} /> : null}
      <Fields
        schema={schema}
        value={value}
        scope={scope}
        ctx={contextFor(p, hints, defaults)}
        skip={skip}
        commit={(patch) => {
          const change = shaped(patch as JsonObject, value);
          void patchSpot(s, value.type === 'set' && typeof change.var === 'string' ? { ...change, value: firstValue(s.host, change.var) } : change);
        }}
      />
      <div class="actions">
        <button type="button" class="danger" onClick={() => void removeHere(s)}>
          <IconTrash /> Delete
        </button>
      </div>
    </>
  );
}

const viewOf = (track: CameraTrack, kind: unknown): '2d' | '3d' => track.view ?? (kind === '2d' ? '2d' : '3d');

/** A shake has a strength: its speed alone gets one, and without a strength there is no shake. */
function shaped(patch: JsonObject, was: Record<string, unknown>): JsonObject {
  const { shake } = patch;
  if (!isObject(shake)) return patch;
  if (shake.strength === null) return { ...patch, shake: null };
  return isObject(was.shake) || shake.strength !== undefined ? patch : { ...patch, shake: { strength: 1, ...shake } };
}

/** What an event does: it is another one when that changes. */
function EventKind({ s, value }: { s: FilmStudio; value: Record<string, unknown> }) {
  const [holds, counts] = [variablesIn(s.host, HOLDS), variablesIn(s.host, COUNTS)];
  const change = (type: string): void => {
    if (type === 'event') return void patchSpot(s, { type, name: 'now', var: null, value: null });
    const from = type === 'add' ? counts : holds;
    const id = from.find((v) => v.id === value.var)?.id ?? from[0]?.id;
    if (id !== undefined) void patchSpot(s, { type, name: null, var: String(id), value: type === 'add' ? 1 : firstValue(s.host, String(id)) });
  };
  return (
    <div class="field-row">
      <div class="field-head">
        <label for="film-event-kind">What happens</label>
      </div>
      <select id="film-event-kind" value={String(value.type)} onChange={(e) => change(e.currentTarget.value)}>
        <option value="event">The scripts are told</option>
        <option value="set" disabled={holds.length === 0}>
          A variable is set
        </option>
        <option value="add" disabled={counts.length === 0}>
          Something is added to a variable
        </option>
      </select>
    </div>
  );
}

function TrackFields(p: PartProps & { film: Cinematic; track: Track }) {
  const { s, film, track, schemas, scene } = p;
  const parts = NEEDS[track.type];
  const hints: Record<string, Hint> = {
    'track.entity': { kind: 'pick', from: thingsIn(scene, ...parts), none: '' },
    'track.speaker': { kind: 'pick', from: thingsIn(scene, 'Text2D'), none: '(before the words)' },
  };
  const set = (patch: JsonObject): void => {
    const next = { ...(track as unknown as JsonObject) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete next[k];
      else next[k] = v;
    }
    void s.edits.does('cinematic.setTrack', { id: film.id, track: next });
  };
  const at = film.tracks.indexOf(track);
  const before = film.tracks[at - 1]?.id;
  const after = film.tracks[at + 2]?.id;
  const put = (where: string | undefined): void =>
    void s.edits.does('cinematic.setTrack', { id: film.id, track: track as unknown as JsonObject, ...(where === undefined ? {} : { before: where }) });
  return (
    <>
      <Fields
        schema={schemas.track(track.type)}
        value={track as unknown as Record<string, unknown>}
        scope="track"
        ctx={contextFor(p, hints, { back: 0, interpolation: 'smooth' })}
        skip={['id', 'type', 'view', 'shots', 'keys', 'items']}
        commit={(patch) => set(patch as JsonObject)}
      />
      <div class="actions">
        <button
          type="button"
          disabled={before === undefined}
          title="Of two tracks that change the same thing, the lower one counts"
          onClick={() => put(before)}
        >
          Further up
        </button>
        <button
          type="button"
          disabled={at >= film.tracks.length - 1}
          title="Of two tracks that change the same thing, the lower one counts"
          onClick={() => {
            // Before the one after the next, or, at the end, the next one goes in front of this one.
            if (after !== undefined) put(after);
            else void s.edits.does('cinematic.setTrack', { id: film.id, track: film.tracks[at + 1] as unknown as JsonObject, before: track.id });
          }}
        >
          Further down
        </button>
        <button type="button" class="danger" onClick={() => void removeTrack(s)}>
          <IconTrash /> Delete the track
        </button>
      </div>
    </>
  );
}

const NEEDS: Readonly<Record<TrackType, readonly string[]>> = {
  camera: [],
  move: ['Transform2D', 'Transform3D'],
  clip: ['AnimationPlayer', 'SpriteAnimator'],
  text: ['Text2D'],
  sound: [],
  show: [],
  look: [],
  event: [],
};

/** When it plays, how long it is, how it is skipped, and what comes after it. */
function FilmFields(p: PartProps & { film: Cinematic }) {
  const { s, film, schemas, scene } = p;
  const at = useStore(s.ui.film);
  const set = (patch: JsonObject): void => void s.edits.does('cinematic.update', { id: film.id, ...patch });
  const hints: Record<string, Hint> = {
    'film.once': { kind: 'pick', from: variablesIn(s.host, SWITCH), none: '(every time)' },
    'film.skipHint': { kind: 'pick', from: thingsIn(scene), none: '(nothing)' },
  };
  const others = scenesOf(s.host.project).map((x) => ({ id: x.id, name: x.name }));
  const markers = film.markers ?? [];
  const time = at?.time ?? 0;
  const here = markers.find((m) => Math.abs(m.time - time) < 0.005);
  return (
    <>
      <Fields
        schema={schemas.film}
        value={film as unknown as Record<string, unknown>}
        scope="film"
        ctx={contextFor(p, hints, { opens: false, skippable: true, hud: false, bars: 0 })}
        skip={['id', 'scene', 'next', 'markers', 'tracks']}
        commit={(patch) => set(patch as JsonObject)}
      />
      <div class="field-row">
        <div class="field-head">
          <label for="film-next">{LABELS['film.next.scene']}</label>
        </div>
        <PickSelect
          id="film-next"
          value={film.next?.scene}
          from={others}
          none="(this scene)"
          onCommit={(next) => set({ next: next === null ? null : { scene: next } })}
        />
        <p class="help">The scene in which the game goes on after it.</p>
      </div>
      {film.next ? (
        <div class="field-row">
          <div class="field-head">
            <label for="film-next-at">{LABELS['film.next.at']}</label>
          </div>
          <PickSelect
            id="film-next-at"
            value={film.next.at}
            from={(sceneOf(s.host.project, film.next.scene)?.entities ?? []).map((e) => ({ id: e.name, name: e.name }))}
            none="(where the player stands there)"
            onCommit={(to) => film.next && set({ next: { scene: film.next.scene, ...(to === null ? {} : { at: to }) } })}
          />
        </div>
      ) : null}
      <div class="field-row">
        <div class="field-head">
          <label for="film-marker">Name of this moment</label>
        </div>
        <input
          key={`${time}/${here?.name ?? ''}`}
          id="film-marker"
          type="text"
          maxLength={128}
          autoComplete="off"
          defaultValue={here?.name ?? ''}
          placeholder="The bridge breaks"
          onChange={(e) => {
            const name = e.currentTarget.value.trim();
            const rest = markers.filter((m) => m !== here);
            const next = name === '' ? rest : [...rest, { time, name }];
            set({ markers: next.length === 0 ? null : next });
          }}
        />
        <p class="help">For you: it stands over the timeline, and the player never sees it.</p>
      </div>
      <PlayedBy s={s} film={film} />
      <div class="actions">
        <button
          type="button"
          class="danger"
          onClick={() =>
            void s.edits.does('cinematic.delete', { id: film.id }).then((ok) => {
              if (ok)
                toast('info', `Deleted "${nameOfFilm(film)}".`, {
                  action: { label: 'Undo', run: () => void s.edits.undo().then(() => s.ui.openFilm(film.id)) },
                });
            })
          }
        >
          <IconTrash /> Delete the cinematic
        </button>
      </div>
    </>
  );
}

/** Where the game plays it: a cinematic that nothing plays is a mistake that is easily made. */
function PlayedBy({ s, film }: { s: FilmStudio; film: Cinematic }) {
  const revision = useSelected(s.host.state, (x) => x.revision);
  const [who, setWho] = useState<readonly string[] | undefined>(undefined);
  useEffect(() => {
    let live = true;
    if (!filmsOf(s.host.project).some((c) => c.id === film.id)) return;
    void s.host.call('cinematic.get', { id: film.id }).then(
      (r) => live && setWho(r.playedBy as unknown as string[]),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [revision, film.id]);
  if (!who) return null;
  return who.length > 0 ? (
    <p class="muted">Played by {who.join(', ')}.</p>
  ) : (
    <p class="muted">
      Nothing plays it yet. Let the scene begin with it, or write <code>[cinematic {film.id}]</code> in a dialogue.
    </p>
  );
}
