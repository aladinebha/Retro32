/**
 * What the person has selected, per open project: which scene is shown and which entity is selected, and which parts of
 * the tree are folded. None of it is part of the project, so none of it is undone with a change; it only has to stay
 * pointing at something that exists.
 */
import type { EditorHost } from './host.ts';
import { type AssetView, assetsOf, entityOf, sceneOf, scenesOf } from './project-view.ts';
import { Store } from './store.ts';
import { fitting, oneTile, type Painting } from './tile-model.ts';

export interface Selection {
  scene: string;
  entity: number | undefined;
}

export class EditorUi {
  readonly selection: Store<Selection>;
  readonly folded = new Store<ReadonlySet<number>>(new Set());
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

  select(entity: number | undefined): void {
    const cur = this.selection.get();
    if (cur.entity !== entity) this.selection.set({ scene: cur.scene, entity });
    // Picking another tile map goes on painting there; picking anything else ends the painting.
    if (this.painting.get() && this.painting.get()?.entity !== entity) this.paint(entity);
  }

  showScene(scene: string): void {
    if (scene === this.scene) return;
    this.paint(undefined);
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
    if (!scene) {
      const entry = typeof project.entryScene === 'string' ? sceneOf(project, project.entryScene) : undefined;
      scene = entry ?? scenesOf(project)[0];
      this.selection.set({ scene: scene?.id ?? '', entity: undefined });
      return;
    }
    if (cur.entity !== undefined && !entityOf(scene, cur.entity)) this.selection.set({ scene: cur.scene, entity: undefined });
  }

  dispose(): void {
    this.unsubscribe();
  }
}
