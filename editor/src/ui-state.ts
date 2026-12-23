/**
 * What the person has selected, per open project: which scene is shown and which entity is selected, and which parts of
 * the tree are folded. None of it is part of the project, so none of it is undone with a change; it only has to stay
 * pointing at something that exists.
 */
import type { EditorHost } from './host.ts';
import { assetsOf, entityOf, sceneOf, scenesOf } from './project-view.ts';
import { Store } from './store.ts';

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
  }

  showScene(scene: string): void {
    if (scene !== this.scene) this.selection.set({ scene, entity: undefined });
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
