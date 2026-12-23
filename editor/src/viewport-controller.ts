/**
 * The 2D viewport's behaviour. It keeps the picture (the engine's frame, drawn by the engine's renderer) and the overlay
 * (grid, outlines, handles) up to date, and turns what the person does with a mouse, a finger or the keyboard into a new
 * view of the scene or into commands. The project changes only through `Edits`: a drag shows its result as a preview on a
 * copy of the project and sends one command, with the final values, when the pointer is lifted.
 *
 * Nothing is drawn continuously: a frame is drawn when something changed, in the next animation frame.
 */
import type { JsonObject } from '@retro32/commands';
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
  NO_SNAP,
  nearestTo,
  type Pt,
  pickAll,
  SNAP_DEGREES,
  SNAP_SCALE,
  type Snapping,
  type T2,
  type Tool,
  type TransformPatch,
  transformPatch,
  type Visual,
  visualsOf,
  withPatch,
  worldTransforms,
} from './geometry2d.ts';
import type { EditorHost } from './host.ts';
import { drawOverlay } from './overlay2d.ts';
import { entityOf, type SceneView, sceneOf } from './project-view.ts';
import { ScenePicture } from './scene-view.ts';
import { Store } from './store.ts';
import type { EditorUi } from './ui-state.ts';
import { type Preview, projectForView } from './view-project.ts';
import { clampZoom, fitCrisp, fitRect, gridStepFor, panBy, pinch, type Size, stepZoom, toWorld, type View, zoomAt } from './view2d.ts';

export interface ViewportState {
  tool: Tool;
  grid: boolean;
  snap: boolean;
  colliders: boolean;
  /** CSS pixels on the screen for one world unit. */
  zoom: number;
  /** The grid step in world units that is drawn, and snapped to when snapping is on. */
  step: number;
  /** Something the person should know about the picture (it could not be drawn), or undefined. */
  note: string | undefined;
  /** The first picture has been drawn. */
  ready: boolean;
}

export interface ViewportParts {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  /** The element that holds both canvases; its size is the viewport's size. It takes the keyboard focus. */
  area: HTMLElement;
  picture: HTMLCanvasElement;
  overlay: HTMLCanvasElement;
  wasmUrl: string;
}

/** How far a pointer may move and still be a tap (CSS pixels): a finger moves more than a mouse. */
const SLOP = { mouse: 4, touch: 9, pen: 6 } as const;
/** How near a click or tap may miss a shape and still hit it (CSS pixels). */
const REACH = { mouse: 5, touch: 18, pen: 10 } as const;
const MAX_SIDE = 4096;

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
      kindOf: 'mouse' | 'touch' | 'pen';
    }
  | { kind: 'drag'; pointer: number; drag: Drag };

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
  private gesture: Gesture = { kind: 'none' };
  private nudging: Drag | undefined;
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

  private constructor(parts: ViewportParts, picture: ScenePicture | undefined, note: string | undefined) {
    this.parts = parts;
    this.picture = picture;
    this.pictureNote = note;
    this.lastRevision = parts.host.state.get().revision;
    this.state = new Store<ViewportState>({ tool: 'move', grid: true, snap: false, colliders: false, zoom: 1, step: 16, note, ready: false });
  }

  /** Makes the viewport on the parts' canvases. When the engine's picture cannot be made (no WebGL2, no WebAssembly) the viewport still works on outlines, and says so. */
  static async start(parts: ViewportParts): Promise<ViewportController> {
    let picture: ScenePicture | undefined;
    let note: string | undefined;
    const warnings: string[] = [];
    try {
      picture = await ScenePicture.create(parts.picture, parts.wasmUrl, (m) => warnings.push(m));
    } catch (e) {
      note = `The scene cannot be drawn in this browser (${e instanceof Error ? e.message : String(e)}). You can still select things on their outlines and change them.`;
    }
    const controller = new ViewportController(parts, picture, note);
    controller.attach();
    return controller;
  }

  // -- wiring -----------------------------------------------------------------------------------------

  private attach(): void {
    const { host, ui, area, overlay } = this.parts;
    this.shown = ui.scene;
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
    listen(overlay, 'wheel', (e) => this.onWheel(e), { passive: false });
    listen(overlay, 'contextmenu', (e) => e.preventDefault());
    listen(area, 'keydown', (e) => this.onKeyDown(e));
    listen(area, 'keyup', (e) => this.onKeyUp(e));
    listen(area, 'blur', () => this.onBlur());
    this.cleanup.push(
      host.state.subscribe(() => this.onHostChange()),
      ui.selection.subscribe(() => this.onSelection()),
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

  private hasSize(): boolean {
    return this.size.width >= 2 && this.size.height >= 2;
  }

  private setView(view: View): void {
    this.view = { cx: view.cx, cy: view.cy, zoom: clampZoom(view.zoom) };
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
      else this.fitPending = true;
      this.invalidate('project');
      return;
    }
    if (this.gesture.kind === 'drag' && this.gesture.drag.entity !== ui.entity) this.cancelGesture();
    this.invalidate('overlay');
  }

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
    const { area, picture: canvas, overlay } = this.parts;
    const box = area.getBoundingClientRect();
    const ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, 3, MAX_SIDE / Math.max(1, box.width), MAX_SIDE / Math.max(1, box.height)));
    if (box.width !== this.size.width || box.height !== this.size.height || ratio !== this.ratio) {
      this.size = { width: box.width, height: box.height };
      this.ratio = ratio;
      const w = Math.max(1, Math.round(box.width * ratio));
      const h = Math.max(1, Math.round(box.height * ratio));
      for (const c of [canvas, overlay]) {
        if (c.width !== w) c.width = w;
        if (c.height !== h) c.height = h;
      }
      this.pictureDirty = true;
      this.overlayDirty = true;
    }
    if (!this.hasSize()) return;
    if (this.projectDirty) {
      this.rebuild();
      this.projectDirty = false;
    }
    if (this.fitPending && this.frame) {
      this.fitPending = false;
      this.view = fitCrisp(frameRect(this.frame), this.size);
      this.pictureDirty = true;
      this.overlayDirty = true;
    }
    if (this.pictureDirty) this.drawPicture();
    if (this.overlayDirty) this.paintOverlay();
  }

  /** Works out the scene again: the view copy of the project goes to the core, and the shapes and handles are worked out from the project. */
  private rebuild(): void {
    const { host, ui } = this.parts;
    const project = host.project;
    const sceneId = ui.scene;
    const scene = sceneOf(project, sceneId);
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
    }
    this.world = worldTransforms(scene, override);
    let frame: GameFrame | undefined;
    let note = this.pictureNote;
    if (this.picture) {
      const loaded = this.picture.load(projectForView(project, preview, sceneId), host.files);
      if (loaded.ok) frame = loaded.frame;
      else note = `The picture of this scene could not be made: ${loaded.error}`;
      if (this.picture.artProblem) note = `The art of this project could not be loaded: ${this.picture.artProblem}`;
      if (loaded.ok && !this.picture.artProblem) note = undefined;
    }
    this.frame = frame ?? gameFrame(project, scene, this.world);
    this.visuals = visualsOf(project, scene, this.world, this.frame);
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
    const { picture: canvas, area } = this.parts;
    const params = { width: canvas.width, height: canvas.height, cx: this.view.cx, cy: this.view.cy, zoom: this.view.zoom * this.ratio };
    picture.draw(params).then(
      (result) => {
        this.rendering = false;
        if (this.disposed) return;
        if (result.ok) {
          this.drawn++;
          area.dataset.drawn = String(this.drawn);
          if (!this.state.get().ready) this.patchState({ ready: true });
        } else {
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
      tool,
      handles: handlesFor(tool, selected, this.view, this.size),
      active: this.gesture.kind === 'drag' ? this.gesture.drag.handle : undefined,
      grid: { show: state.grid, step },
      colliders: state.colliders,
      readout: drag?.patch ? { text: this.readoutOf(drag.patch), at: this.pointerAt(drag) } : undefined,
    });
    overlay.dataset.view = `${this.view.cx},${this.view.cy},${this.view.zoom}`;
    area.dataset.tool = tool;
    area.dataset.gesture = this.gesture.kind;
    this.patchState({ zoom: this.view.zoom, step });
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
    if (p.kind === 'mouse' && e.button !== 0 && e.button !== 1) return;
    const tool = this.state.get().tool;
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
    let grab = onSelected && tool === 'move';
    let cycle = under;
    if (p.kind === 'mouse' && !onSelected && candidates.length > 0 && tool === 'move') {
      // With a mouse a press on something else picks it up at once, as in most editors.
      this.parts.ui.select(candidates[0]);
      grab = true;
      cycle = false;
    }
    this.gesture = { kind: 'press', pointer: e.pointerId, x: p.x, y: p.y, candidates, grab, cycle, kindOf: p.kind };
    this.invalidate('overlay');
  }

  private onPointerMove(e: PointerEvent): void {
    if (this.disposed) return;
    const prev = this.pointers.get(e.pointerId);
    const p = this.pointOf(e);
    if (!prev) return;
    this.pointers.set(e.pointerId, p);
    const g = this.gesture;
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
      // A drag that does not pick anything up moves the view.
      this.gesture = { kind: 'pan', pointer: e.pointerId, x: g.x, y: g.y };
      this.setView(panBy(this.view, p.x - g.x, p.y - g.y));
      this.gesture = { kind: 'pan', pointer: e.pointerId, x: p.x, y: p.y };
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
    } else if (g.kind === 'press' && p) {
      const chosen = chooseTarget(g.candidates, this.parts.ui.entity, g.cycle);
      this.parts.ui.select(chosen);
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
    if (this.gesture.kind === 'drag') this.cancelGesture();
    this.gesture = { kind: 'pinch', ids: [ids[0] as number, ids[1] as number], start: { view: this.view, a: [a.x, a.y], b: [b.x, b.y] } };
    this.invalidate('overlay');
  }

  /** Ends what is going on without changing the project. */
  private cancelGesture(): void {
    const had = this.gesture.kind !== 'none' || this.nudging !== undefined || this.preview !== undefined;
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
    };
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
    this.preview = { scene: drag.scene, entity: drag.entity, component: 'Transform2D', value: { ...drag.patch } };
    this.invalidate('project');
  }

  /** Sends the one command a drag amounts to, and takes the preview away when the project has the result. */
  private async commitDrag(drag: Drag): Promise<void> {
    const patch = drag.patch;
    if (!patch || sameTransform(withPatch(drag.was, patch), drag.was)) {
      this.cancelGesture();
      return;
    }
    this.committing = true;
    try {
      await this.parts.edits.setComponent(drag.entity, 'Transform2D', patch as unknown as JsonObject);
    } finally {
      this.committing = false;
      if (!this.disposed) {
        this.preview = undefined;
        this.invalidate('project');
      }
    }
  }

  // -- the keyboard ---------------------------------------------------------------------------------------

  private onKeyDown(e: KeyboardEvent): void {
    if (this.disposed || e.ctrlKey || e.metaKey || e.altKey) return;
    const { ui, edits } = this.parts;
    const key = e.key;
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
          void edits.deleteEntity(ui.entity);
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
      default:
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (e.key === ' ') this.spaceDown = false;
    if (e.key.startsWith('Arrow') && this.nudging) {
      const drag = this.nudging;
      this.nudging = undefined;
      void this.commitDrag(drag);
    }
  }

  private onBlur(): void {
    this.spaceDown = false;
    if (this.nudging) {
      const drag = this.nudging;
      this.nudging = undefined;
      void this.commitDrag(drag);
    }
  }

  /** Keys move the selected entity: one unit (or one grid step with snapping on), ten times that with Shift; a held key is one change, made when it is released. */
  private nudge(v: Visual, [dx, dy]: [number, number], big: boolean): void {
    if (this.gesture.kind !== 'none') return;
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
