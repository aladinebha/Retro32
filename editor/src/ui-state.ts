/**
 * What the person has selected, per open project: which scene is shown and which entity is selected, and which parts of
 * the tree are folded. None of it is part of the project, so none of it is undone with a change; it only has to stay
 * pointing at something that exists.
 */
import { progressOf, type RObject } from '@retro32/commands';
import { bodyOf, characterOf, moverOf, type Poses } from './character-model.ts';
import type { EditorHost } from './host.ts';
import { clampTime } from './lanes-model.ts';
import type { PlaceId } from './places/places.ts';
import { type AssetView, assetsOf, entityOf, prefabsOf, type SceneView, sceneOf, scenesOf } from './project-view.ts';
import { Store } from './store.ts';
import { fitting, oneTile, type Painting } from './tile-model.ts';

export interface Selection {
  scene: string;
  /** The one that was selected last: what the inspector, the painter and the animator work on. */
  entity: number | undefined;
  /** What is selected besides it. */
  others?: readonly number[];
}

/** Something the editor asks for in a window, whatever part of it wants to know. */
export type Asking =
  | 'thing'
  | 'asset'
  | 'sound'
  | 'scene'
  | 'scene name'
  | 'game name'
  | 'dialogue'
  | 'character'
  | 'script'
  | 'shared script'
  | 'cinematic'
  | 'note'
  | 'act'
  | 'chapter'
  | 'quest'
  | 'ending'
  | 'prefab name'
  | 'group name'
  | 'publish'
  | 'find'
  | 'keys';

/** A character (or another thing in 3D) that is being animated: the movement that is open, and the moment of it that the scene shows. */
export interface Posing {
  entity: number;
  /** Undefined as long as it has no movements. */
  clip: string | undefined;
  time: number;
  playing: boolean;
}

/** The cinematic that is open in Animate, the moment of it that is shown, and what of it is worked on. */
export interface Filming {
  id: string;
  time: number;
  playing: boolean;
  track?: string | undefined;
  /** A shot, a key or an item of that track. */
  item?: number | undefined;
  /** A key of that shot. */
  key?: number | undefined;
}

/** How everything that moves stands at the moment that is shown, as the engine worked it out. */
export interface Posed {
  entity: number;
  clip: string;
  time: number;
  poses: Poses;
}

/** What the scene view can be asked to do from outside of it: by the list of actions. */
export interface SceneTools {
  setTool(tool: 'move' | 'rotate' | 'scale' | 'pan'): void;
  toggleGrid(): void;
  toggleSnap(): void;
  toggleColliders(): void;
  zoomStep(dir: 1 | -1): void;
  fitAll(): void;
  frameSelection(): void;
  /** Shows what the player sees first. */
  showGame(): void;
}

/** The cinematics of a project, as much of them as is asked for here. */
export const filmsIn = (project: RObject): readonly { id: string; name?: string; scene: string; seconds: number }[] =>
  (project.cinematics ?? []) as unknown as { id: string; name?: string; scene: string; seconds: number }[];

export class EditorUi {
  /** Takes the picture of the scene for the start page. */
  onCover: ((picture: Promise<Blob | null>) => void) | undefined;
  /** The place that is open. What belongs to another place takes the person there: a dialogue to Story, a sheet to Animate. */
  readonly place = new Store<PlaceId>('scene');
  /** The scene view that is on the screen. */
  readonly tools = new Store<SceneTools | undefined>(undefined);
  readonly selection: Store<Selection>;
  readonly folded = new Store<ReadonlySet<number>>(new Set());
  /** An entity that the scene view is to bring into sight. The view takes it away when it has. */
  readonly sought = new Store<number | undefined>(undefined);
  /** The asset open in the asset browser. */
  readonly asset = new Store<string | undefined>(undefined);
  /** The sprite sheet open in the sprite editor, which takes the place of the viewport. */
  readonly sheet = new Store<string | undefined>(undefined);
  /** Picture files that are being brought in, or the one that takes the place of an asset's picture. */
  readonly bring = new Store<{ files: readonly File[]; replace?: string } | undefined>(undefined);
  /** A model file that is being brought in, with the files that came along with it, or the one that takes the place of a figure (its id). */
  readonly bringModel = new Store<{ file: File; beside: readonly File[]; replace?: string } | undefined>(undefined);
  /** The tile map that is being painted, and with what; undefined when the viewport is not for painting. */
  readonly painting = new Store<Painting | undefined>(undefined);
  /** While painting: which cell the pointer is on and what is there, or how large the rectangle is that is being dragged. */
  readonly cell = new Store<string>('');
  /** Where the pointer is in the scene, as its numbers. */
  readonly pointed = new Store<string>('');
  /** Who is being animated; undefined when the viewport shows everything as it stands. */
  readonly posing = new Store<Posing | undefined>(undefined);
  /** The pose at the moment that is shown, for the fields and for copying it. */
  readonly posed = new Store<Posed | undefined>(undefined);
  /** The cinematic that is open. */
  readonly film = new Store<Filming | undefined>(undefined);
  /** The window that is open. */
  readonly asking = new Store<Asking | undefined>(undefined);
  /** The prefab that is open in the inspector, in place of a thing of the scene. */
  readonly prefab = new Store<string | undefined>(undefined);
  /** A tap in the list adds to the selection, for a finger that has no Ctrl key. */
  readonly several = new Store(false);
  /** How each scene was looked at, for the next time the project is open: the numbers of its camera. */
  readonly looks = new Map<string, readonly number[]>();
  /** Whether Story shows the map of the whole story, and not the open dialogue. */
  readonly map = new Store(false);
  /** Whether Story shows the open note, and not the open dialogue. */
  readonly noting = new Store(false);
  /** Whether Story shows the languages of the game, over all of these. */
  readonly languages = new Store(false);
  /** The chapter, the quest or the ending that is selected on the map. */
  readonly part = new Store<string | undefined>(undefined);
  /** Counts the changes of `looks`. */
  readonly looked = new Store(0);
  /** Who was animated when the person went to the scene: Animate goes on with it. */
  private resting: Posing | undefined;
  /** What was painted with the last time, for when painting goes on. */
  private lastPaint: Omit<Painting, 'entity'> = { tool: 'brush', stamp: oneTile(0) };
  private readonly host: EditorHost;
  private readonly unsubscribe: () => void;

  constructor(host: EditorHost) {
    this.host = host;
    const scenes = scenesOf(host.project);
    const entry = typeof host.project.entryScene === 'string' ? host.project.entryScene : '';
    this.selection = new Store<Selection>({ scene: scenes.some((s) => s.id === entry) ? entry : (scenes[0]?.id ?? ''), entity: undefined });
    // A change (an undo, a delete) can remove what is selected.
    this.unsubscribe = host.state.subscribe(() => this.repair());
  }

  get scene(): string {
    return this.selection.get().scene;
  }

  get entity(): number | undefined {
    return this.selection.get().entity;
  }

  keepLook(scene: string, look: readonly number[]): void {
    this.looks.set(
      scene,
      look.map((n) => Math.round(n * 1e4) / 1e4),
    );
    this.looked.update((n) => n + 1);
  }

  /** Everything that is selected, the last one first. */
  get chosen(): readonly number[] {
    const { entity, others = [] } = this.selection.get();
    return entity === undefined ? [] : [entity, ...others];
  }

  /** Selects several things; the first one is the one that the inspector shows. */
  choose(ids: readonly number[]): void {
    const [entity, ...others] = [...new Set(ids)];
    if (others.length === 0) {
      this.select(entity);
      return;
    }
    this.paint(undefined);
    this.prefab.set(undefined);
    this.selection.set({ scene: this.scene, entity, others });
  }

  /** Takes a thing into the selection, or out of it. */
  toggle(id: number): void {
    const now = this.chosen;
    this.choose(now.includes(id) ? now.filter((x) => x !== id) : [id, ...now]);
  }

  /** Opens a prefab in the inspector; undefined closes it. */
  openPrefab(id: string | undefined): void {
    if (id !== undefined) {
      this.go('scene');
      this.select(undefined);
    }
    if (this.prefab.get() !== id) this.prefab.set(id);
  }

  /**
   * Goes to a place. A tile map is painted in the scene and a character is animated in Animate, so leaving those ends the one and rests the other;
   * the open sheet, dialogue and script stay as they are.
   */
  go(place: PlaceId): void {
    if (place === this.place.get()) return;
    if (place === 'scene' && this.posing.get()) {
      const posing = this.posing.get();
      this.pose(undefined);
      this.resting = posing;
    }
    if (place === 'animate') this.paint(undefined);
    else this.setFilm({ playing: false });
    this.place.set(place);
    const resting = this.resting;
    if (place === 'animate' && resting && !this.sheet.get() && !this.film.get()) {
      this.resting = undefined;
      this.pose(resting.entity, resting.clip);
      this.setPosing({ time: resting.time });
    }
  }

  /** Selects an entity and brings it into sight. */
  show(entity: number): void {
    this.go('scene');
    this.select(entity);
    this.sought.set(entity);
  }

  select(entity: number | undefined): void {
    const cur = this.selection.get();
    if (this.sought.get() !== entity) this.sought.set(undefined);
    if (entity !== undefined) this.prefab.set(undefined);
    if (cur.entity !== entity || cur.others) this.selection.set({ scene: cur.scene, entity });
    // Picking another tile map goes on painting there; picking anything else ends the painting.
    if (this.painting.get() && this.painting.get()?.entity !== entity) this.paint(entity);
    // The bones and shapes of the character that is animated are picked while it is; anything else ends that.
    const posing = this.posing.get();
    if (posing && entity !== posing.entity && !this.isPartOf(posing.entity, entity)) this.pose(undefined);
  }

  showScene(scene: string): void {
    if (scene === this.scene) return;
    this.paint(undefined);
    this.pose(undefined);
    this.prefab.set(undefined);
    this.selection.set({ scene, entity: undefined });
  }

  /** Starts painting an entity's tile map, with the tool and the piece of the last time, or stops (undefined, or an entity without a map). */
  paint(entity: number | undefined): void {
    const sheet = this.sheetOfMap(entity);
    if (entity === undefined || sheet === undefined) {
      if (this.painting.get()) this.painting.set(undefined);
      return;
    }
    if (this.painting.get()?.entity === entity) return;
    this.pose(undefined);
    this.go('scene');
    this.painting.set({ entity, tool: this.lastPaint.tool, stamp: fitting(this.lastPaint.stamp, sheet) });
    if (this.entity !== entity) this.selection.set({ scene: this.scene, entity });
  }

  /** Takes another tool or another piece while painting. */
  setPaint(change: Partial<Omit<Painting, 'entity'>>): void {
    const cur = this.painting.get();
    if (!cur) return;
    const next = { ...cur, ...change };
    this.painting.set(next);
    this.lastPaint = { tool: next.tool === 'pick' || next.tool === 'hand' ? this.lastPaint.tool : next.tool, stamp: next.stamp };
  }

  /** The tool that was last drawn with: what follows a look at the map or a piece that was taken from it. */
  get drawingTool(): Painting['tool'] {
    return this.lastPaint.tool === 'erase' ? 'brush' : this.lastPaint.tool;
  }

  /**
   * Starts animating the character that an entity is or belongs to (or the thing itself, when it has no bones), with one of its movements; undefined, or
   * something that cannot be animated, stops it.
   */
  pose(entity: number | undefined, clip?: string): void {
    const scene = sceneOf(this.host.project, this.scene);
    const who = entity === undefined || !scene ? undefined : moverOf(scene, entity);
    const body = who === undefined || !scene ? undefined : bodyOf(scene, who, this.host.project);
    const cur = this.posing.get();
    if (!body || entity === undefined) {
      if (cur) {
        this.posing.set(undefined);
        this.posed.set(undefined);
      }
      return;
    }
    this.paint(undefined);
    this.resting = undefined;
    this.openSheet(undefined);
    this.film.set(undefined);
    this.go('animate');
    const shown = clip !== undefined && Object.hasOwn(body.clips, clip) ? clip : cur?.entity === body.id && cur.clip !== undefined ? cur.clip : body.first;
    if (cur?.entity !== body.id || cur.clip !== shown) this.posing.set({ entity: body.id, clip: shown, time: 0, playing: false });
    if (this.entity !== entity) this.selection.set({ scene: this.scene, entity });
  }

  /** Goes to another moment or another movement of the character that is animated, or plays it. */
  setPosing(change: Partial<Omit<Posing, 'entity'>>): void {
    const cur = this.posing.get();
    const scene = sceneOf(this.host.project, this.scene);
    const clips = cur && scene ? bodyOf(scene, cur.entity, this.host.project)?.clips : undefined;
    if (!cur || !clips) return;
    const clip = change.clip !== undefined && Object.hasOwn(clips, change.clip) ? change.clip : cur.clip;
    const shown = clip === undefined ? undefined : clips[clip];
    const time = shown ? clampTime(change.time ?? (clip === cur.clip ? cur.time : 0), shown.duration) : 0;
    const playing = shown !== undefined && (change.playing ?? cur.playing);
    if (clip !== cur.clip || time !== cur.time || playing !== cur.playing) this.posing.set({ entity: cur.entity, clip, time, playing });
  }

  private isPartOf(character: number, entity: number | undefined): boolean {
    const scene = sceneOf(this.host.project, this.scene);
    return scene !== undefined && entity !== undefined && characterOf(scene, entity) === character;
  }

  private sheetOfMap(entity: number | undefined): AssetView | undefined {
    const map = entityOf(sceneOf(this.host.project, this.scene), entity)?.components.Tilemap2D as { atlas?: string } | undefined;
    return map && assetsOf(this.host.project, 'atlas').find((a) => a.id === map.atlas);
  }

  selectAsset(id: string | undefined): void {
    if (this.asset.get() !== id) this.asset.set(id);
  }

  /** Opens a sprite sheet in the sprite editor; undefined closes it. */
  openSheet(id: string | undefined): void {
    if (id !== undefined) {
      this.pose(undefined);
      this.resting = undefined;
      this.film.set(undefined);
    }
    if (this.sheet.get() !== id) this.sheet.set(id);
    if (id !== undefined) this.go('animate');
  }

  /** Opens a cinematic in Animate, in its scene; undefined closes it. */
  openFilm(id: string | undefined): void {
    const film = filmsIn(this.host.project).find((c) => c.id === id);
    if (!film) {
      this.film.set(undefined);
      return;
    }
    this.openSheet(undefined);
    this.pose(undefined);
    this.resting = undefined;
    this.showScene(film.scene);
    this.go('animate');
    if (this.film.get()?.id !== film.id) this.film.set({ id: film.id, time: 0, playing: false });
  }

  /** Goes to another moment of the cinematic that is open, plays it, or works on something else in it. */
  setFilm(change: Partial<Omit<Filming, 'id'>>): void {
    const cur = this.film.get();
    const film = cur && filmsIn(this.host.project).find((c) => c.id === cur.id);
    if (!cur || !film) return;
    // Another track has other items, and another item has other keys.
    const track = 'track' in change ? change.track : cur.track;
    const item = 'item' in change ? change.item : track === cur.track ? cur.item : undefined;
    const key = 'key' in change ? change.key : track === cur.track && item === cur.item ? cur.key : undefined;
    const next = { id: cur.id, time: clampTime(change.time ?? cur.time, film.seconds), playing: change.playing ?? cur.playing, track, item, key };
    if (Object.keys(next).some((k) => next[k as keyof Filming] !== cur[k as keyof Filming])) this.film.set(next);
  }

  toggleFolded(id: number): void {
    const next = new Set(this.folded.get());
    if (!next.delete(id)) next.add(id);
    this.folded.set(next);
  }

  /** Points the selection at something that exists: the entry scene if the shown scene went away, nothing if the entity did. */
  repair(): void {
    const cur = this.selection.get();
    const project = this.host.project;
    const part = this.part.get();
    if (part !== undefined && !progressOf(project).some((n) => n.id === part)) this.part.set(undefined);
    const asset = this.asset.get();
    if (asset !== undefined && !assetsOf(project).some((a) => a.id === asset)) this.asset.set(undefined);
    const sheet = this.sheet.get();
    if (sheet !== undefined && !assetsOf(project, 'atlas').some((a) => a.id === sheet)) this.sheet.set(undefined);
    const film = this.film.get();
    if (film) {
      if (filmsIn(project).some((c) => c.id === film.id)) this.setFilm({});
      else this.film.set(undefined);
    }
    let scene = sceneOf(project, cur.scene);
    const painting = this.painting.get();
    if (painting) {
      const sheet = this.sheetOfMap(painting.entity);
      const stamp = fitting(painting.stamp, sheet);
      if (!sheet) this.painting.set(undefined);
      else if (stamp !== painting.stamp) this.setPaint({ stamp });
    }
    this.repairPosing(scene);
    if (!scene) {
      const entry = typeof project.entryScene === 'string' ? sceneOf(project, project.entryScene) : undefined;
      scene = entry ?? scenesOf(project)[0];
      this.selection.set({ scene: scene?.id ?? '', entity: undefined });
      return;
    }
    const prefab = this.prefab.get();
    if (prefab !== undefined && !prefabsOf(project).some((p) => p.id === prefab)) this.prefab.set(undefined);
    if (cur.others) {
      const there = new Set(scene.entities.map((e) => e.id));
      const left = this.chosen.filter((id) => there.has(id));
      if (left.length !== cur.others.length + 1) this.choose(left);
      return;
    }
    if (cur.entity !== undefined && !entityOf(scene, cur.entity)) this.selection.set({ scene: cur.scene, entity: undefined });
  }

  /** The character that is animated may be gone, its movement may be gone or shorter. */
  private repairPosing(scene: SceneView | undefined): void {
    const cur = this.posing.get();
    if (!cur) return;
    const body = scene && moverOf(scene, cur.entity) === cur.entity ? bodyOf(scene, cur.entity, this.host.project) : undefined;
    if (!body) {
      this.pose(undefined);
      return;
    }
    const clip = cur.clip !== undefined && Object.hasOwn(body.clips, cur.clip) ? cur.clip : body.first;
    if (clip === cur.clip) this.setPosing({});
    else this.posing.set({ entity: cur.entity, clip, time: 0, playing: false });
  }

  dispose(): void {
    this.unsubscribe();
  }
}
