/**
 * What the person has selected, per open project: which scene is shown and which entity is selected, and which parts of
 * the tree are folded. None of it is part of the project, so none of it is undone with a change; it only has to stay
 * pointing at something that exists.
 */
import { bodyOf, characterOf, clampTime, moverOf, type Poses } from './character-model.ts';
import type { EditorHost } from './host.ts';
import { type AssetView, assetsOf, entityOf, type SceneView, sceneOf, scenesOf } from './project-view.ts';
import { Store } from './store.ts';
import { fitting, oneTile, type Painting } from './tile-model.ts';

export interface Selection {
  scene: string;
  entity: number | undefined;
}

/** A character (or another thing in 3D) that is being animated: the movement that is open, and the moment of it that the scene shows. */
export interface Posing {
  entity: number;
  /** Undefined as long as it has no movements. */
  clip: string | undefined;
  time: number;
  playing: boolean;
}

/** How everything that moves stands at the moment that is shown, as the engine worked it out. */
export interface Posed {
  entity: number;
  clip: string;
  time: number;
  poses: Poses;
}

export class EditorUi {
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
  /** The tile map that is being painted, and with what; undefined when the viewport is not for painting. */
  readonly painting = new Store<Painting | undefined>(undefined);
  /** While painting: which cell the pointer is on and what is there, or how large the rectangle is that is being dragged. */
  readonly cell = new Store<string>('');
  /** Who is being animated; undefined when the viewport shows everything as it stands. */
  readonly posing = new Store<Posing | undefined>(undefined);
  /** The pose at the moment that is shown, for the fields and for copying it. */
  readonly posed = new Store<Posed | undefined>(undefined);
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

  /** Selects an entity and brings it into sight. */
  show(entity: number): void {
    this.select(entity);
    this.sought.set(entity);
  }

  select(entity: number | undefined): void {
    const cur = this.selection.get();
    if (this.sought.get() !== entity) this.sought.set(undefined);
    if (cur.entity !== entity) this.selection.set({ scene: cur.scene, entity });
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
    const body = who === undefined || !scene ? undefined : bodyOf(scene, who);
    const cur = this.posing.get();
    if (!body || entity === undefined) {
      if (cur) {
        this.posing.set(undefined);
        this.posed.set(undefined);
      }
      return;
    }
    this.paint(undefined);
    const shown = clip !== undefined && Object.hasOwn(body.clips, clip) ? clip : cur?.entity === body.id && cur.clip !== undefined ? cur.clip : body.first;
    if (cur?.entity !== body.id || cur.clip !== shown) this.posing.set({ entity: body.id, clip: shown, time: 0, playing: false });
    if (this.entity !== entity) this.selection.set({ scene: this.scene, entity });
  }

  /** Goes to another moment or another movement of the character that is animated, or plays it. */
  setPosing(change: Partial<Omit<Posing, 'entity'>>): void {
    const cur = this.posing.get();
    const scene = sceneOf(this.host.project, this.scene);
    const clips = cur && scene ? bodyOf(scene, cur.entity)?.clips : undefined;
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
    if (this.sheet.get() !== id) this.sheet.set(id);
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
    const asset = this.asset.get();
    if (asset !== undefined && !assetsOf(project).some((a) => a.id === asset)) this.asset.set(undefined);
    const sheet = this.sheet.get();
    if (sheet !== undefined && !assetsOf(project, 'atlas').some((a) => a.id === sheet)) this.sheet.set(undefined);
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
    if (cur.entity !== undefined && !entityOf(scene, cur.entity)) this.selection.set({ scene: cur.scene, entity: undefined });
  }

  /** The character that is animated may be gone, its movement may be gone or shorter. */
  private repairPosing(scene: SceneView | undefined): void {
    const cur = this.posing.get();
    if (!cur) return;
    const body = scene && moverOf(scene, cur.entity) === cur.entity ? bodyOf(scene, cur.entity) : undefined;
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
