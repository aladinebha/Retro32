/**
 * The 2D viewport's behaviour. It keeps the picture (the engine's frame, drawn by the engine's renderer) and the overlay
 * (grid, outlines, handles) up to date, and turns what the person does with a mouse, a finger or the keyboard into a new
 * view of the scene or into commands. The project changes only through `Edits`: a drag shows its result as a preview on a
 * copy of the project and sends one command, with the final values, when the pointer is lifted.
 *
 * Nothing is drawn continuously: a frame is drawn when something changed, in the next animation frame.
 */
import type { JsonObject } from '@retro32/commands';
import { surfaceOf } from './asset-preview.ts';
import { CoverTaker, cut } from './cover.ts';
import type { Edits } from './edit.ts';
import {
  chooseTarget,
  contentBounds,
  type DragStart,
  dragMove,
  dragRotate,
  dragScale,
  frameRect,
  type GameFrame,
  gameFrame,
  type HandleId,
  handlesFor,
  hitHandle,
  localOf,
  middleOf,
  NO_SNAP,
  nearestTo,
  type Pt,
  pickAll,
  SNAP_DEGREES,
  SNAP_SCALE,
  type Snapping,
  type T2,
  type TextBox,
  type Tool,
  type TransformPatch,
  transformPatch,
  type Visual,
  visualsOf,
  withPatch,
  worldTransforms,
} from './geometry2d.ts';
import type { EditorHost } from './host.ts';
import { drawOverlay, shownWorld } from './overlay2d.ts';
import { imageOfSource } from './pictures.ts';
import { entityOf, type SceneView, sceneOf, topOf } from './project-view.ts';
import { ScenePicture } from './scene-view.ts';
import { Store } from './store.ts';
import { stillScene } from './story-still.ts';
import type { PaintTool } from './tile-model.ts';
import { TilePainter } from './tile-painter.ts';
import { toast } from './toasts.ts';
import type { EditorUi } from './ui-state.ts';
import { type Preview, projectForView } from './view-project.ts';
import { clampZoom, fitCrisp, fitRect, gridStepFor, panBy, pinch, type Rect, type Size, stepZoom, toWorld, type View, zoomAt } from './view2d.ts';
import { VIEWPORT_START, type ViewportState } from './viewport-state.ts';

export interface ViewportParts {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  /** The element that holds both canvases; its size is the viewport's size. It takes the keyboard focus. */
  area: HTMLElement;
  /** Where the canvas with the picture is put (see `ScenePicture`). */
  picture: HTMLElement;
  overlay: HTMLCanvasElement;
  wasmUrl: string;
}

/** How far a pointer may move and still be a tap (CSS pixels): a finger moves more than a mouse. */
const SLOP = { mouse: 4, touch: 9, pen: 6 } as const;
/** How near a click or tap may miss a shape and still hit it (CSS pixels). */
const REACH = { mouse: 5, touch: 18, pen: 10 } as const;
const MAX_SIDE = 4096;
/** How long after the last press of an arrow key the change is made (ms): presses that follow each other quickly are one change. */
const NUDGE_REST = 180;

type Pointer = { x: number; y: number; kind: 'mouse' | 'touch' | 'pen' };
type DragTool = 'move' | 'rotate' | 'scale';

interface Drag {
  entity: number;
  scene: string;
  tool: DragTool;
  handle: HandleId;
  start: DragStart;
  end: T2;
  /** The pointer is in the game's picture (pixels from its top-left) instead of the world: for what the HUD draws. */
  picture: boolean;
  revision: number;
  /** The project's values the drag started from, to leave out a drag that ends where it began. */
  was: T2;
  patch: TransformPatch | undefined;
  /** The other selected things, when all of them are moved: each goes as far as this one does. */
  mates: readonly { entity: number; start: T2; parent: T2 | undefined; patch?: TransformPatch }[];
  /** It goes on from a change that is made already, so it is one too even if it ends where it began. */
  again?: true;
}

type Gesture =
  | { kind: 'none' }
  | { kind: 'pan'; pointer: number; x: number; y: number }
  | { kind: 'pinch'; ids: [number, number]; start: { view: View; a: [number, number]; b: [number, number] } }
  | {
      kind: 'press';
      pointer: number;
      x: number;
      y: number;
      candidates: number[];
      /** A drag from here moves the selected entity (the press began on it, with the Move tool). */
      grab: boolean;
      /** Lifting the pointer without moving passes the selection on to the entity below. */
      cycle: boolean;
      /** Lifting the pointer without moving takes the entity into the selection, or out of it. */
      add: boolean;
      kindOf: 'mouse' | 'touch' | 'pen';
    }
  /** A frame is drawn around things; what is inside it will be selected. */
  | { kind: 'frame'; pointer: number; x: number; y: number; to: { x: number; y: number }; add: boolean }
  | { kind: 'drag'; pointer: number; drag: Drag }
  /** A tile map is painted; the painter knows the stroke. */
  | { kind: 'paint'; pointer: number };

/** The keys that choose a tool while a tile map is painted. */
const PAINT_KEYS: Readonly<Record<string, PaintTool>> = { b: 'brush', r: 'rect', g: 'fill', e: 'erase', i: 'pick', h: 'hand' };

const sameTransform = (a: T2, b: T2): boolean => a.x === b.x && a.y === b.y && a.rotation === b.rotation && a.sx === b.sx && a.sy === b.sy;
const degrees = (r: number): string => `${Math.round(((r * 180) / Math.PI) * 10) / 10}°`;
const fixed = (n: number, places = 3): string => String(Math.round(n * 10 ** places) / 10 ** places);

export class ViewportController {
  readonly state: Store<ViewportState>;
  private readonly parts: ViewportParts;
  private picture: ScenePicture | undefined;
  private view: View = { cx: 160, cy: 120, zoom: 1 };
  private size: Size = { width: 0, height: 0 };
  private ratio = 1;
  private views = new Map<string, View>();
  private shown = '';
  private fitPending = true;
  private frame: GameFrame | undefined;
  private world = new Map<number, T2>();
  private visuals: Visual[] = [];
  private preview: Preview | undefined;
  /** The picture that is drawn now only puts back what was there before the cover was taken. */
  private covering = false;
  private readonly cover = new CoverTaker(
    () => this.takeCover(),
    (picture) => this.parts.ui.onCover?.(picture),
  );
  private gesture: Gesture = { kind: 'none' };
  private nudging: Drag | undefined;
  private nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the arrow keys changed last, until the scene shows it: another press goes on from there. */
  private nudged: Drag | undefined;
  private readonly pointers = new Map<number, Pointer>();
  private spaceDown = false;
  private lastRevision: number;
  private projectDirty = true;
  private pictureDirty = true;
  private overlayDirty = true;
  private rendering = false;
  private renderAgain = false;
  private drawn = 0;
  private raf = 0;
  private disposed = false;
  private pictureNote: string | undefined;
  private readonly cleanup: (() => void)[] = [];
  private readonly painter: TilePainter;

  private constructor(parts: ViewportParts, picture: ScenePicture | undefined, note: string | undefined) {
    this.parts = parts;
    this.picture = picture;
    this.pictureNote = note;
    this.lastRevision = parts.host.state.get().revision;
    this.state = new Store<ViewportState>({ ...VIEWPORT_START, note });
    this.painter = new TilePainter({
      ui: parts.ui,
      map: () => this.visuals.find((v) => v.id === parts.ui.painting.get()?.entity)?.map,
      inView: () => shownWorld(this.view, this.size),
      show: (entity, edits) => {
        this.picture?.paint(entity, edits);
        this.invalidate('picture');
      },
      commit: (entity, edits) => parts.edits.paintTiles(entity, edits),
      stale: () => this.invalidate('project'),
      redraw: () => this.invalidate('overlay'),
      reveal: (box) => this.reveal(box),
      say: (said) => this.patchState({ said }),
      explain: (text) => toast('info', text),
    });
  }

  /** Makes the viewport on the parts' canvases. When the engine's picture cannot be made (no WebGL2, no WebAssembly) the viewport still works on outlines, and says so. */
  static async start(parts: ViewportParts): Promise<ViewportController> {
    let picture: ScenePicture | undefined;
    let note: string | undefined;
    let controller: ViewportController | undefined;
    const warnings: string[] = [];
    try {
      picture = await ScenePicture.create(parts.picture, parts.wasmUrl, { onWarning: (m) => warnings.push(m), onChange: () => controller?.onPicture() });
    } catch (e) {
      note = `The scene cannot be drawn in this browser (${e instanceof Error ? e.message : String(e)}). You can still select things on their outlines and change them.`;
    }
    controller = new ViewportController(parts, picture, note);
    controller.attach();
    return controller;
  }

  /** The browser has taken the graphics of the picture away, or given them back. Everything else goes on. */
  private onPicture(): void {
    if (!this.disposed) this.invalidate('project');
  }

  // -- wiring -----------------------------------------------------------------------------------------

  private attach(): void {
    const { host, ui, area, overlay } = this.parts;
    this.shown = ui.scene;
    this.recall();
    const listen = <K extends keyof HTMLElementEventMap>(
      el: HTMLElement,
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ): void => {
      el.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };
    listen(overlay, 'pointerdown', (e) => this.onPointerDown(e));
    listen(overlay, 'pointermove', (e) => this.onPointerMove(e));
    listen(overlay, 'pointerup', (e) => this.onPointerUp(e));
    listen(overlay, 'pointercancel', (e) => this.onPointerCancel(e));
    listen(overlay, 'pointerleave', () => {
      this.painter.hover(undefined);
      ui.pointed.set('');
    });
    listen(overlay, 'wheel', (e) => this.onWheel(e), { passive: false });
    listen(overlay, 'contextmenu', (e) => e.preventDefault());
    listen(area, 'keydown', (e) => this.onKeyDown(e));
    listen(area, 'keyup', (e) => this.onKeyUp(e));
    listen(area, 'blur', () => this.onBlur());
    this.cleanup.push(
      host.state.subscribe(() => this.onHostChange()),
      ui.selection.subscribe(() => this.onSelection()),
      ui.painting.subscribe(() => this.onPainting()),
      ui.sought.subscribe(() => this.requestFrame()),
    );
    const observer = new ResizeObserver(() => this.requestFrame());
    observer.observe(area);
    this.cleanup.push(() => observer.disconnect());
    this.cleanup.push(() => this.picture?.destroy());
    overlay.style.touchAction = 'none';
    this.requestFrame();
  }

  dispose(): void {
    if (this.disposed) return;
    this.commitNudge();
    this.cover.dispose();
    this.disposed = true;
    if (this.raf !== 0) cancelAnimationFrame(this.raf);
    for (const c of this.cleanup.splice(0)) c();
  }

  private patchState(change: Partial<ViewportState>): void {
    const cur = this.state.get();
    const next = { ...cur, ...change };
    if ((Object.keys(next) as (keyof ViewportState)[]).some((k) => next[k] !== cur[k])) this.state.set(next);
  }

  // -- toolbar commands -------------------------------------------------------------------------------

  setTool(tool: Tool): void {
    if (this.state.get().tool === tool) return;
    this.cancelGesture();
    this.patchState({ tool });
    this.invalidate('overlay');
  }

  toggleGrid(): void {
    this.patchState({ grid: !this.state.get().grid });
    this.invalidate('overlay');
  }

  toggleSnap(): void {
    this.patchState({ snap: !this.state.get().snap });
  }

  toggleColliders(): void {
    this.patchState({ colliders: !this.state.get().colliders });
    this.invalidate('overlay');
  }

  /** Switches the game's look (its dark, its effects, its palette) on or off. */
  toggleLook(): void {
    this.patchState({ look: !this.state.get().look });
    this.invalidate('picture');
  }

  /** Steps the zoom through the usual levels about the middle of the viewport. */
  zoomStep(dir: 1 | -1): void {
    this.setView({ ...this.view, zoom: clampZoom(stepZoom(this.view.zoom, dir)) });
  }

  zoomTo(zoom: number): void {
    this.setView({ ...this.view, zoom: clampZoom(zoom) });
  }

  /** Shows the game's own picture, as large as fits, with whole pixels. */
  gameView(): void {
    if (this.frame && this.hasSize()) this.setView(fitCrisp(frameRect(this.frame), this.size));
  }

  /** Shows the game's picture and everything else the scene has. */
  fitAll(): void {
    if (!this.hasSize()) return;
    const content = contentBounds(this.visuals);
    const f = this.frame ? frameRect(this.frame) : undefined;
    const box =
      content && f
        ? {
            minX: Math.min(content.minX, f.minX),
            minY: Math.min(content.minY, f.minY),
            maxX: Math.max(content.maxX, f.maxX),
            maxY: Math.max(content.maxY, f.maxY),
          }
        : (content ?? f);
    if (box) this.setView(fitRect(box, this.size));
  }

  /** Shows the selected entity close up, or everything when nothing is selected. */
  frameSelection(): void {
    const v = this.selectedVisual();
    if (!v || !this.hasSize()) {
      this.fitAll();
      return;
    }
    const b = contentBounds([{ ...v, hud: false }]);
    if (!b) return;
    const pad = 12;
    const fitted = fitRect({ minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad }, this.size, 64);
    this.setView({ ...fitted, zoom: Math.min(fitted.zoom, 8) });
  }

  /** Moves the view just as far as it takes to show a box, with a little room around it. */
  private reveal(box: Rect): void {
    const seen = shownWorld(this.view, this.size);
    const room = 24 / this.view.zoom;
    const shift = (lo: number, hi: number, from: number, to: number): number => (lo - room < from ? lo - room - from : hi + room > to ? hi + room - to : 0);
    const dx = shift(box.minX, box.maxX, seen.minX, seen.maxX);
    const dy = shift(box.minY, box.maxY, seen.minY, seen.maxY);
    if (dx !== 0 || dy !== 0) this.setView({ ...this.view, cx: this.view.cx + dx, cy: this.view.cy + dy });
  }

  private hasSize(): boolean {
    return this.size.width >= 2 && this.size.height >= 2;
  }

  /** Looks at the scene as the person did the last time the project was open. */
  private recall(): void {
    const [cx, cy, zoom] = this.parts.ui.looks.get(`2d/${this.shown}`) ?? [];
    if (cx === undefined || cy === undefined || zoom === undefined) return;
    this.view = { cx, cy, zoom: clampZoom(zoom) };
    this.fitPending = false;
  }

  /** What the player sees first, for the list of actions. */
  showGame(): void {
    this.gameView();
  }

  private setView(view: View): void {
    this.view = { cx: view.cx, cy: view.cy, zoom: clampZoom(view.zoom) };
    this.parts.ui.keepLook(`2d/${this.shown}`, [this.view.cx, this.view.cy, this.view.zoom]);
    this.invalidate('picture');
  }

  // -- keeping up with the project ----------------------------------------------------------------------

  private onHostChange(): void {
    const revision = this.parts.host.state.get().revision;
    if (revision === this.lastRevision) return;
    this.lastRevision = revision;
    // A change that is not this drag's (an undo, a deleted entity) ends the drag: what it was moving may be gone.
    if (!this.committing) {
      const going = this.gesture.kind === 'drag' ? this.gesture.drag : this.nudging;
      if (going && going.revision !== revision) this.cancelGesture();
    }
    this.invalidate('project');
  }

  private committing = false;

  private onSelection(): void {
    const { ui } = this.parts;
    if (ui.scene !== this.shown) {
      this.cancelGesture();
      this.views.set(this.shown, this.view);
      this.shown = ui.scene;
      const remembered = this.views.get(ui.scene);
      if (remembered) this.view = remembered;
      else {
        this.fitPending = true;
        this.recall();
      }
      this.invalidate('project');
      return;
    }
    if (this.gesture.kind === 'drag' && this.gesture.drag.entity !== ui.entity) this.cancelGesture();
    this.nudged = undefined;
    // Some parts of a dialogue are only seen while they are selected.
    if (sceneOf(this.parts.host.project, ui.scene)?.entities.some((e) => e.components.DialoguePlayer !== undefined)) this.invalidate('project');
    this.invalidate('overlay');
  }

  private onPainting(): void {
    const entity = this.parts.ui.painting.get()?.entity;
    if (entity !== this.painted) {
      this.painted = entity;
      this.cancelGesture();
      this.painter.changed();
    }
    this.invalidate('overlay');
  }

  /** The map that is being painted. */
  private painted: number | undefined;

  private invalidate(what: 'project' | 'picture' | 'overlay'): void {
    if (what === 'project') this.projectDirty = true;
    if (what === 'project' || what === 'picture') this.pictureDirty = true;
    this.overlayDirty = true;
    this.requestFrame();
  }

  private requestFrame(): void {
    if (this.raf !== 0 || this.disposed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.disposed) this.step();
    });
  }

  // -- one frame ---------------------------------------------------------------------------------------

  private step(): void {
    const { area, overlay } = this.parts;
    const box = area.getBoundingClientRect();
    const ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, 3, MAX_SIDE / Math.max(1, box.width), MAX_SIDE / Math.max(1, box.height)));
    if (box.width !== this.size.width || box.height !== this.size.height || ratio !== this.ratio) {
      this.size = { width: box.width, height: box.height };
      this.ratio = ratio;
      const w = Math.max(1, Math.round(box.width * ratio));
      const h = Math.max(1, Math.round(box.height * ratio));
      for (const c of [this.picture?.canvas, overlay]) {
        if (c && c.width !== w) c.width = w;
        if (c && c.height !== h) c.height = h;
      }
      this.pictureDirty = true;
      this.overlayDirty = true;
    }
    if (!this.hasSize()) return;
    if (this.projectDirty) {
      this.rebuild();
      this.projectDirty = false;
      if (!this.committing) this.nudged = undefined;
    }
    if (this.fitPending && this.frame) {
      this.fitPending = false;
      this.view = fitCrisp(frameRect(this.frame), this.size);
      this.pictureDirty = true;
      this.overlayDirty = true;
    }
    this.seek();
    if (this.pictureDirty) this.drawPicture();
    if (this.overlayDirty) this.paintOverlay();
  }

  /** Moves the view to an entity that somebody asked for, and shows as much around it as the game shows at once. */
  private seek(): void {
    const { sought } = this.parts.ui;
    const v = this.visuals.find((o) => o.id === sought.get());
    if (!v || !this.frame) return;
    // Things on the screen itself are where the game's picture is.
    const at = contentBounds([v]);
    const view = fitCrisp(frameRect(this.frame), this.size);
    this.view = at ? { ...view, cx: (at.minX + at.maxX) / 2, cy: (at.minY + at.maxY) / 2 } : view;
    this.fitPending = false;
    this.pictureDirty = true;
    this.overlayDirty = true;
    sought.set(undefined);
  }

  /** Works out the scene again: the view copy of the project goes to the core, and the shapes and handles are worked out from the project. */
  private rebuild(): void {
    const { host, ui } = this.parts;
    const project = host.project;
    const sceneId = ui.scene;
    const own = sceneOf(project, sceneId);
    const scene = own && stillScene(project, own, ui.entity);
    if (!scene) {
      this.world = new Map();
      this.visuals = [];
      this.frame = undefined;
      return;
    }
    const preview = this.preview?.scene === sceneId ? this.preview : undefined;
    let override: Map<number, T2> | undefined;
    if (preview) {
      const local = localOf(entityOf(scene, preview.entity)?.components ?? {});
      if (local) override = new Map([[preview.entity, withPatch(local, preview.value as TransformPatch)]]);
      for (const o of preview.others ?? []) {
        const mate = localOf(entityOf(scene, o.entity)?.components ?? {});
        if (mate) override?.set(o.entity, withPatch(mate, o.value as TransformPatch));
      }
    }
    this.world = worldTransforms(scene, override);
    let frame: GameFrame | undefined;
    let texts: ReadonlyMap<number, TextBox> | undefined;
    let note = this.pictureNote;
    if (this.picture) {
      const loaded = this.picture.load(projectForView(project, preview, sceneId, ui.entity), host.files);
      if (loaded.ok) ({ frame, texts } = loaded);
      else note = `The picture of this scene could not be made: ${loaded.error}`;
      if (this.picture.artProblem) note = `The art of this project could not be loaded: ${this.picture.artProblem}`;
      if (loaded.ok && !this.picture.artProblem) note = undefined;
      note = this.picture.loss ?? note;
    }
    this.frame = frame ?? gameFrame(project, scene, this.world);
    this.visuals = visualsOf(project, scene, this.world, this.frame, texts);
    this.painter.reloaded();
    this.patchState({ note });
  }

  private drawPicture(): void {
    this.pictureDirty = false;
    const picture = this.picture;
    if (!picture) {
      this.patchState({ ready: true });
      return;
    }
    if (this.rendering) {
      this.renderAgain = true;
      return;
    }
    this.rendering = true;
    const { area } = this.parts;
    const { canvas } = picture;
    const { cx, cy, zoom } = this.view;
    const params = { width: canvas.width, height: canvas.height, cx, cy, zoom: zoom * this.ratio, look: this.state.get().look };
    picture.draw(params).then(
      (result) => {
        this.rendering = false;
        if (this.disposed) return;
        if (result.ok) {
          this.drawn++;
          area.dataset.drawn = String(this.drawn);
          this.patchState({ ready: true, crowded: result.leftOut });
          if (!this.covering) this.cover.changed();
          this.covering = false;
        } else if (!result.lost) {
          this.patchState({ note: `The picture could not be drawn: ${result.error}`, ready: true });
        }
        if (this.renderAgain) {
          this.renderAgain = false;
          this.invalidate('picture');
        }
      },
      (e: unknown) => {
        this.rendering = false;
        this.patchState({ note: `The picture could not be drawn: ${e instanceof Error ? e.message : String(e)}`, ready: true });
      },
    );
  }

  /**
   * What the game's own camera shows. It is drawn on the canvas of the scene view, copied, and drawn over with what the person looks at, all before the
   * browser shows the canvas again.
   */
  private takeCover(): HTMLCanvasElement | undefined {
    const { picture, frame } = this;
    if (!picture || picture.loss || !frame || this.rendering || this.gesture.kind !== 'none') return undefined;
    const { canvas } = picture;
    if (canvas.width < 2 || canvas.height < 2) return undefined;
    const [w, h] = [frame.vw / frame.zoom, frame.vh / frame.zoom];
    const zoom = Math.min(canvas.width / w, canvas.height / h);
    picture.draw({ width: canvas.width, height: canvas.height, cx: frame.cx, cy: frame.cy, zoom, look: true }).catch(() => undefined);
    const out = cut(canvas, { x: (canvas.width - w * zoom) / 2, y: (canvas.height - h * zoom) / 2, w: w * zoom, h: h * zoom });
    this.covering = true;
    // A change that waits for the next frame still has to be drawn then.
    const due = this.pictureDirty;
    this.drawPicture();
    this.pictureDirty = due;
    return out;
  }

  private snapping(invert: boolean): Snapping {
    const on = this.state.get().snap !== invert;
    return on ? { grid: this.gridStep(), degrees: SNAP_DEGREES, scale: SNAP_SCALE } : NO_SNAP;
  }

  private gridStep(): number {
    return gridStepFor(this.view.zoom);
  }

  private paintOverlay(): void {
    this.overlayDirty = false;
    const { overlay, area } = this.parts;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    const tool = this.state.get().tool;
    const selected = this.selectedVisual();
    const drag = this.gesture.kind === 'drag' ? this.gesture.drag : this.nudging;
    const step = this.gridStep();
    const state = this.state.get();
    drawOverlay(ctx, {
      size: this.size,
      view: this.view,
      ratio: this.ratio,
      frame: this.frame,
      visuals: this.visuals,
      selected,
      others: this.othersShown(),
      framed: this.gesture.kind === 'frame' ? this.gesture : undefined,
      tool,
      handles: handlesFor(tool, selected, this.view, this.size),
      active: this.gesture.kind === 'drag' ? this.gesture.drag.handle : undefined,
      grid: { show: state.grid, step },
      colliders: state.colliders,
      paint: this.painter.overlay(this.tilePicture()),
      readout: drag?.patch ? { text: this.readoutOf(drag.patch), at: this.pointerAt(drag) } : undefined,
    });
    const cell = this.painter.label();
    if (this.parts.ui.cell.get() !== cell) this.parts.ui.cell.set(cell);
    overlay.dataset.view = `${this.view.cx},${this.view.cy},${this.view.zoom}`;
    area.dataset.tool = this.parts.ui.painting.get()?.tool ?? tool;
    area.dataset.look = state.look ? 'on' : 'off';
    area.dataset.gesture = this.gesture.kind;
    this.patchState({ zoom: this.view.zoom, step });
  }

  /** The picture behind the tiles that are painted with. */
  private tilePicture(): CanvasImageSource | undefined {
    const { host, ui } = this.parts;
    const source = this.visuals.find((v) => v.id === ui.painting.get()?.entity)?.map?.sheet?.source;
    const image = source === undefined ? undefined : imageOfSource(source, host.files);
    return image && surfaceOf(image);
  }

  private pointerAt(drag: Drag): Pt {
    const v = this.visuals.find((x) => x.id === drag.entity);
    if (!v) return { x: 0, y: 0 };
    const [sx, sy] = [(v.world.x - this.view.cx) * this.view.zoom + this.size.width / 2, (v.world.y - this.view.cy) * this.view.zoom + this.size.height / 2];
    return { x: sx, y: sy };
  }

  private readoutOf(p: TransformPatch): string {
    if (p.position) return `x ${fixed(p.position[0])}   y ${fixed(p.position[1])}`;
    if (p.rotation !== undefined) return degrees(p.rotation);
    if (p.scale) return `scale ${fixed(p.scale[0], 2)} × ${fixed(p.scale[1], 2)}`;
    return '';
  }

  // -- looking things up --------------------------------------------------------------------------------

  private selectedVisual(): Visual | undefined {
    const id = this.parts.ui.entity;
    return id === undefined ? undefined : this.visuals.find((v) => v.id === id);
  }

  /** What is outlined besides the entity that has the handles: the rest of the selection, or what a frame would select. */
  private othersShown(): Visual[] {
    const { ui } = this.parts;
    const ids = new Set(this.gesture.kind === 'frame' ? this.framed(this.gesture) : ui.chosen.slice(1));
    return ids.size === 0 ? [] : this.visuals.filter((v) => ids.has(v.id) && v.id !== ui.entity);
  }

  /** The things whose middle is in a frame. A level is not one of them: it is under everything. */
  private framed(g: { x: number; y: number; to: { x: number; y: number } }): number[] {
    const [a, b] = [this.worldAt(g.x, g.y), this.worldAt(g.to.x, g.to.y)];
    const [minX, maxX, minY, maxY] = [Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(a.y, b.y), Math.max(a.y, b.y)];
    return this.visuals.flatMap((v) => {
      if ((v.map && !v.sprite) || (v.sprite && !v.sprite.visible)) return [];
      const { x, y } = middleOf(v);
      return x >= minX && x <= maxX && y >= minY && y <= maxY ? [v.id] : [];
    });
  }

  private scene(): SceneView | undefined {
    return sceneOf(this.parts.host.project, this.parts.ui.scene);
  }

  private pointOf(e: PointerEvent): Pointer {
    const r = this.parts.overlay.getBoundingClientRect();
    const kind = e.pointerType === 'touch' ? 'touch' : e.pointerType === 'pen' ? 'pen' : 'mouse';
    return { x: e.clientX - r.left, y: e.clientY - r.top, kind };
  }

  private worldAt(x: number, y: number): Pt {
    const [wx, wy] = toWorld(this.view, this.size, x, y);
    return { x: wx, y: wy };
  }

  /** The entities at a screen point, the one on top first; when none is on it, the closest within reach (a finger lands near, not on). */
  private candidatesAt(x: number, y: number, kind: Pointer['kind']): number[] {
    const reach = REACH[kind] / this.view.zoom;
    const w = this.worldAt(x, y);
    const hits = pickAll(this.visuals, w, reach);
    if (hits.length > 0) return hits;
    const near = nearestTo(this.visuals, w, reach);
    return near === undefined ? [] : [near];
  }

  // -- pointers -----------------------------------------------------------------------------------------

  private onPointerDown(e: PointerEvent): void {
    if (this.disposed) return;
    const p = this.pointOf(e);
    this.commitNudge();
    this.parts.area.focus({ preventScroll: true });
    this.pointers.set(e.pointerId, p);
    try {
      this.parts.overlay.setPointerCapture(e.pointerId);
    } catch {
      // A pointer that is already gone cannot be captured; the events that follow tell the same.
    }
    e.preventDefault();
    if (this.pointers.size >= 2) {
      this.startPinch();
      return;
    }
    const painting = this.parts.ui.painting.get();
    // While painting, the right mouse button and the back of a pen take tiles away.
    const erase = painting !== undefined && (e.button === 2 || e.button === 5);
    if (p.kind === 'mouse' && e.button !== 0 && e.button !== 1 && !erase) return;
    if (painting && painting.tool !== 'hand' && e.button !== 1 && !this.spaceDown) {
      this.gesture = { kind: 'paint', pointer: e.pointerId };
      this.painter.press(this.worldAt(p.x, p.y), { erase, pick: e.altKey });
      return;
    }
    const tool = painting ? 'pan' : this.state.get().tool;
    if (e.button === 1 || this.spaceDown || tool === 'pan') {
      this.gesture = { kind: 'pan', pointer: e.pointerId, x: p.x, y: p.y };
      this.invalidate('overlay');
      return;
    }
    const selected = this.selectedVisual();
    const handle = hitHandle(handlesFor(tool, selected, this.view, this.size), p.x, p.y);
    // The middle of the Move tool is the entity itself: a press there is a press on the entity (a tap passes on to the one below, a drag moves it).
    if (handle && handle.id !== 'move' && selected && (tool === 'move' || tool === 'rotate' || tool === 'scale')) {
      const drag = this.beginDrag(selected, tool, handle.id, p.x, p.y);
      if (drag) {
        this.gesture = { kind: 'drag', pointer: e.pointerId, drag };
        this.invalidate('overlay');
        return;
      }
    }
    const candidates = this.candidatesAt(p.x, p.y, p.kind);
    const under = selected !== undefined && candidates.includes(selected.id);
    const onSelected = under || (handle?.id === 'move' && selected !== undefined);
    // A level is under nearly every press: it is moved by its handle, so that nobody drags it away when they meant the view.
    const isMap = (id: number | undefined): boolean => this.visuals.some((v) => v.id === id && v.map && !v.sprite);
    let grab = onSelected && tool === 'move' && (handle?.id === 'move' || !isMap(selected?.id));
    let cycle = under;
    const { ui } = this.parts;
    const add = e.shiftKey || e.ctrlKey || e.metaKey || ui.several.get();
    const mate = ui.chosen.slice(1).find((id) => candidates.includes(id));
    if (!add && mate !== undefined && !under && tool === 'move') {
      // A press on one of the others takes hold of all of them; lifting the pointer without moving leaves this one alone.
      ui.choose([mate, ...ui.chosen]);
      grab = true;
      cycle = false;
    } else if (!add && p.kind === 'mouse' && !onSelected && candidates.length > 0 && tool === 'move' && !isMap(candidates[0])) {
      // With a mouse a press on something else picks it up at once, as in most editors.
      this.parts.ui.select(candidates[0]);
      grab = true;
      cycle = false;
    }
    this.gesture = { kind: 'press', pointer: e.pointerId, x: p.x, y: p.y, candidates, grab, cycle, add, kindOf: p.kind };
    this.invalidate('overlay');
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.disposed) return;
    const prev = this.pointers.get(e.pointerId);
    const p = this.pointOf(e);
    if (!prev) {
      if (p.kind !== 'touch') {
        const at = this.worldAt(p.x, p.y);
        this.painter.hover(at);
        this.parts.ui.pointed.set(`${Math.round(at.x)}, ${Math.round(at.y)}`);
      }
      return;
    }
    this.pointers.set(e.pointerId, p);
    const g = this.gesture;
    if (g.kind === 'paint' && g.pointer === e.pointerId) {
      // The browser gathers the places a fast pointer went through; a stroke follows all of them.
      const all = e.getCoalescedEvents?.() ?? [];
      for (const q of all.length > 0 ? all : [e]) {
        const at = this.pointOf(q);
        this.painter.drag(this.worldAt(at.x, at.y));
      }
      return;
    }
    if (g.kind === 'pinch') {
      const [ia, ib] = g.ids;
      const a = this.pointers.get(ia);
      const b = this.pointers.get(ib);
      if (a && b) this.setView(pinch(g.start, { a: [a.x, a.y], b: [b.x, b.y] }, this.size));
      return;
    }
    if (g.kind === 'pan' && g.pointer === e.pointerId) {
      this.setView(panBy(this.view, p.x - g.x, p.y - g.y));
      this.gesture = { ...g, x: p.x, y: p.y };
      return;
    }
    if (g.kind === 'press' && g.pointer === e.pointerId) {
      if (Math.hypot(p.x - g.x, p.y - g.y) <= SLOP[g.kindOf]) return;
      const selected = this.selectedVisual();
      if (g.grab && selected) {
        const drag = this.beginDrag(selected, 'move', 'move', g.x, g.y);
        if (drag) {
          this.gesture = { kind: 'drag', pointer: e.pointerId, drag };
          this.moveDrag(drag, p, e.shiftKey);
          return;
        }
      }
      if (g.kindOf !== 'touch') {
        // A mouse has a wheel, a middle button and the space bar for the view: a drag of it that picks nothing up draws a frame.
        this.gesture = { kind: 'frame', pointer: e.pointerId, x: g.x, y: g.y, to: { x: p.x, y: p.y }, add: g.add };
        this.invalidate('overlay');
        return;
      }
      // A finger that does not pick anything up moves the view.
      this.gesture = { kind: 'pan', pointer: e.pointerId, x: g.x, y: g.y };
      this.setView(panBy(this.view, p.x - g.x, p.y - g.y));
      this.gesture = { kind: 'pan', pointer: e.pointerId, x: p.x, y: p.y };
      return;
    }
    if (g.kind === 'frame' && g.pointer === e.pointerId) {
      this.gesture = { ...g, to: { x: p.x, y: p.y } };
      this.invalidate('overlay');
      return;
    }
    if (g.kind === 'drag' && g.pointer === e.pointerId) this.moveDrag(g.drag, p, e.shiftKey);
  }

  private onPointerUp(e: PointerEvent): void {
    if (this.disposed) return;
    const p = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (g.kind === 'pinch') {
      if (g.ids.includes(e.pointerId)) this.gesture = { kind: 'none' };
      this.invalidate('overlay');
      return;
    }
    if (!('pointer' in g) || g.pointer !== e.pointerId) return;
    this.gesture = { kind: 'none' };
    if (g.kind === 'drag') {
      void this.commitDrag(g.drag);
    } else if (g.kind === 'paint') {
      this.painter.release();
      if (p?.kind === 'touch') this.painter.hover(undefined);
    } else if (g.kind === 'press' && p) {
      const { ui } = this.parts;
      const chosen = chooseTarget(g.candidates, ui.entity, g.cycle && !g.add);
      if (!g.add) ui.select(chosen);
      else if (chosen !== undefined) ui.toggle(chosen);
    } else if (g.kind === 'frame') {
      const inside = this.framed(g);
      this.parts.ui.choose(g.add ? [...inside, ...this.parts.ui.chosen] : inside);
    }
    this.invalidate('overlay');
  }

  private onPointerCancel(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.gesture.kind === 'pinch' ? this.gesture.ids.includes(e.pointerId) : 'pointer' in this.gesture && this.gesture.pointer === e.pointerId)
      this.cancelGesture();
  }

  private startPinch(): void {
    const ids = [...this.pointers.keys()];
    const a = this.pointers.get(ids[0] as number);
    const b = this.pointers.get(ids[1] as number);
    if (!a || !b) return;
    // The first finger may have started something; two fingers are only for the view.
    if (this.gesture.kind === 'drag' || this.gesture.kind === 'paint') this.cancelGesture();
    this.painter.hover(undefined);
    this.gesture = { kind: 'pinch', ids: [ids[0] as number, ids[1] as number], start: { view: this.view, a: [a.x, a.y], b: [b.x, b.y] } };
    this.invalidate('overlay');
  }

  /** Ends what is going on without changing the project. */
  private cancelGesture(): void {
    const had = this.gesture.kind !== 'none' || this.nudging !== undefined || this.preview !== undefined;
    this.painter.cancel();
    this.gesture = { kind: 'none' };
    this.nudging = undefined;
    if (this.preview) {
      this.preview = undefined;
      this.invalidate('project');
    }
    if (had) this.invalidate('overlay');
  }

  private onWheel(e: WheelEvent): void {
    if (this.disposed) return;
    e.preventDefault();
    const r = this.parts.overlay.getBoundingClientRect();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015));
    this.setView(zoomAt(this.view, this.size, e.clientX - r.left, e.clientY - r.top, factor));
  }

  // -- dragging -----------------------------------------------------------------------------------------

  private pointerInSpace(x: number, y: number, picture: boolean): Pt {
    const w = this.worldAt(x, y);
    if (!picture || !this.frame) return w;
    const r = frameRect(this.frame);
    return { x: (w.x - r.minX) * this.frame.zoom, y: (w.y - r.minY) * this.frame.zoom };
  }

  private beginDrag(visual: Visual, tool: DragTool, handle: HandleId, x: number, y: number): Drag | undefined {
    const scene = this.scene();
    const entity = entityOf(scene, visual.id);
    const world = this.world.get(visual.id);
    const was = entity ? localOf(entity.components) : undefined;
    if (!scene || !entity || !world || !was) return undefined;
    const parent = entity.parent !== undefined ? this.world.get(entity.parent) : undefined;
    const picture = visual.hud;
    return {
      entity: entity.id,
      scene: scene.id,
      tool,
      handle,
      start: { world, parent, pointer: this.pointerInSpace(x, y, picture) },
      end: world,
      picture,
      revision: this.parts.host.state.get().revision,
      was,
      patch: undefined,
      mates: tool === 'move' ? this.matesOf(visual, scene) : [],
    };
  }

  /** What goes along when an entity is moved: the other selected things that are measured as it is (in the world, or in the picture) and are not below one of them. */
  private matesOf(visual: Visual, scene: SceneView): Drag['mates'] {
    const { ui } = this.parts;
    if (ui.chosen.length < 2) return [];
    return topOf(scene, ui.chosen).flatMap((id) => {
      const start = this.world.get(id);
      const e = entityOf(scene, id);
      if (id === visual.id || !e || !start || this.visuals.find((v) => v.id === id)?.hud !== visual.hud) return [];
      return [{ entity: id, start, parent: e.parent === undefined ? undefined : this.world.get(e.parent) }];
    });
  }

  private moveDrag(drag: Drag, at: { x: number; y: number }, invertSnap: boolean): void {
    const pointer = this.pointerInSpace(at.x, at.y, drag.picture);
    const snap = this.snapping(invertSnap);
    if (drag.tool === 'move') {
      const axis = drag.handle === 'moveX' ? 'x' : drag.handle === 'moveY' ? 'y' : undefined;
      drag.end = dragMove(drag.start, pointer, snap, axis);
    } else if (drag.tool === 'rotate') {
      drag.end = dragRotate(drag.start, pointer, snap);
    } else {
      drag.end = dragScale(drag.start, pointer, drag.handle, snap);
    }
    this.showPreview(drag);
  }

  private showPreview(drag: Drag): void {
    drag.patch = transformPatch(drag.tool, drag.start, drag.end);
    const [dx, dy] = [drag.end.x - drag.start.world.x, drag.end.y - drag.start.world.y];
    drag.mates = drag.mates.map((m) => {
      const { x, y } = m.start;
      return { ...m, patch: transformPatch('move', { ...drag.start, world: m.start, parent: m.parent }, { ...m.start, x: x + dx, y: y + dy }) };
    });
    const others = drag.mates.map((m) => ({ entity: m.entity, value: { ...m.patch } }));
    this.preview = { scene: drag.scene, entity: drag.entity, component: 'Transform2D', value: { ...drag.patch }, others };
    this.invalidate('project');
  }

  /** Sends the one command a drag amounts to, and takes the preview away when the project has the result. */
  private async commitDrag(drag: Drag): Promise<void> {
    const patch = drag.patch;
    if (!patch || (!drag.again && sameTransform(withPatch(drag.was, patch), drag.was))) {
      this.cancelGesture();
      return;
    }
    this.committing = true;
    try {
      const all = [drag, ...drag.mates].map((m) => ({ entity: m.entity, value: m.patch as unknown as JsonObject }));
      if (all.length === 1) await this.parts.edits.setComponent(drag.entity, 'Transform2D', patch as unknown as JsonObject);
      else await this.parts.edits.setTransforms(drag.scene, 'Transform2D', all);
    } finally {
      this.committing = false;
      if (!this.disposed) {
        if (!this.nudging) this.preview = undefined;
        this.invalidate('project');
      }
    }
  }

  // -- the keyboard ---------------------------------------------------------------------------------------

  private onKeyDown(e: KeyboardEvent): void {
    if (this.disposed) return;
    // What the arrow keys did so far is a change before anything else happens; another press of them goes on with it.
    if (e.key.startsWith('Arrow')) clearTimeout(this.nudgeTimer);
    else if (e.key !== 'Escape' && e.key !== 'Shift') this.commitNudge();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const { ui, edits } = this.parts;
    const key = e.key;
    if (ui.painting.get() && this.paintKey(key, e.shiftKey)) {
      e.preventDefault();
      return;
    }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const arrow = arrows[key];
    if (arrow) {
      e.preventDefault();
      const v = this.selectedVisual();
      if (v) this.nudge(v, arrow, e.shiftKey);
      else this.setView(panBy(this.view, -arrow[0] * 48, -arrow[1] * 48));
      return;
    }
    switch (key) {
      case ' ':
        e.preventDefault();
        this.spaceDown = true;
        return;
      case 'Escape':
        if (this.gesture.kind !== 'none' || this.nudging) this.cancelGesture();
        else ui.select(undefined);
        return;
      case 'Delete':
      case 'Backspace':
        if (ui.entity !== undefined) {
          e.preventDefault();
          void edits.deleteEntities(ui.chosen);
        }
        return;
      case '+':
      case '=':
        this.zoomStep(1);
        return;
      case '-':
      case '_':
        this.zoomStep(-1);
        return;
      case '0':
        this.zoomTo(1);
        return;
      case 'Home':
        this.gameView();
        return;
      case 'End':
        this.fitAll();
        return;
      case 'f':
      case 'F':
        this.frameSelection();
        return;
      case 'v':
      case 'V':
        this.setTool('move');
        return;
      case 'r':
      case 'R':
        this.setTool('rotate');
        return;
      case 's':
      case 'S':
        this.setTool('scale');
        return;
      case 'h':
      case 'H':
        this.setTool('pan');
        return;
      case 't':
      case 'T':
        void edits.startPainting();
        return;
      default:
    }
  }

  /** The keys that mean something else while a tile map is painted; false for the ones that do not. */
  private paintKey(key: string, shift: boolean): boolean {
    const { ui } = this.parts;
    if (this.painter.key(key, shift)) return true;
    const tool = PAINT_KEYS[key.toLowerCase()];
    if (tool) {
      this.painter.cancel();
      ui.setPaint({ tool });
      return true;
    }
    switch (key) {
      case 'Escape':
        if (this.painter.busy) this.cancelGesture();
        else ui.paint(undefined);
        return true;
      case 'v':
      case 'V':
        ui.paint(undefined);
        this.setTool('move');
        return true;
      case 's':
      case 'S':
        return true;
      default:
        return false;
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (e.key === ' ') this.spaceDown = false;
    if (e.key.startsWith('Arrow') && this.nudging) {
      clearTimeout(this.nudgeTimer);
      this.nudgeTimer = setTimeout(() => this.commitNudge(), NUDGE_REST);
    }
  }

  private onBlur(): void {
    this.spaceDown = false;
    this.commitNudge();
  }

  /** Makes the change that the arrow keys amount to, if there is one. */
  private commitNudge(): void {
    clearTimeout(this.nudgeTimer);
    const drag = this.nudging;
    if (!drag) return;
    this.nudging = undefined;
    this.nudged = drag;
    void this.commitDrag(drag);
  }

  /** Keys move the selected entity: one unit (or one grid step with snapping on), ten times that with Shift; a held key is one change, made when it is released. */
  private nudge(v: Visual, [dx, dy]: [number, number], big: boolean): void {
    if (this.gesture.kind !== 'none') return;
    if (!this.nudging && this.nudged?.entity === v.id) {
      this.nudged.again = true;
      this.nudging = this.nudged;
    }
    if (!this.nudging) {
      const drag = this.beginDrag(v, 'move', 'move', 0, 0);
      if (!drag) return;
      drag.start = { ...drag.start, pointer: { x: 0, y: 0 } };
      this.nudging = drag;
    }
    const n = this.nudging;
    const unit = (this.state.get().snap ? this.gridStep() : 1) * (big ? 10 : 1);
    n.end = { ...n.end, x: n.end.x + dx * unit, y: n.end.y + dy * unit };
    this.showPreview(n);
  }
}
