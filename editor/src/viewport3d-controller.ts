/**
 * The 3D viewport's behaviour. It keeps the picture (the engine's 3D pass, drawn by the engine's renderer through the viewport's
 * camera) and the overlay (grid, helpers, outlines, handles) up to date, and turns what the person does with a mouse, a finger or
 * the keyboard into a new view of the scene or into commands. The project changes only through `Edits`: a drag shows its result as
 * a preview on a copy of the project and sends one command, with the final values, when the pointer is lifted.
 *
 * Nothing is drawn continuously: a frame is drawn when something changed, in the next animation frame.
 */
import { type Clip, type JsonObject, type Pose, withPose } from '@retro32/commands';
import { type BoneLine, boneLines, bonesAt } from './bones3d.ts';
import { deleteKeys, goToKey, selectedBone, togglePlay } from './character-edits.ts';
import { anglesNear, type Body, bodyOf, changed, characterOf, keyedAt, playedTime, poseBetween, posesOf, tapOrder } from './character-model.ts';
import { CoverTaker, cut } from './cover.ts';
import type { Edits } from './edit.ts';
import { chooseTarget, NO_SNAP, type Snapping } from './geometry2d.ts';
import {
  boundsOf3,
  contentBounds3,
  frustumDepth,
  gameCameraOf,
  localOf3,
  nearestTo3,
  type OutlineOptions,
  overviewBounds3,
  type PickOptions,
  pickAll3,
  type T3,
  toLocal3,
  type Visual3,
  visualsOf3,
  worldTransforms3,
} from './geometry3d.ts';
import {
  beginDrag3,
  type DragContext,
  dragAim,
  dragMoveDelta,
  dragWorld,
  type Gizmo,
  type GizmoSubject,
  gizmoFor,
  type HandleId3,
  hitGizmo,
  SNAP_DEGREES_3D,
  SNAP_SCALE_3D,
  sameTransform3,
  type Tool3,
  type TransformPatch3,
  transformPatch3,
  withPatch3,
} from './gizmo3d.ts';
import type { EditorHost } from './host.ts';
import { quatToEuler, type Vec3 } from './math.ts';
import { add, mul, qAxisAngle, qMul, qRotate, sub } from './math3d.ts';
import { meshLookup } from './mesh-shapes.ts';
import { drawOverlay3 } from './overlay3d.ts';
import { type Game3D, pictureSizeFor } from './packet-view.ts';
import { entityOf, type SceneView, sceneOf, subtreeIds, topOf } from './project-view.ts';
import { ScenePicture } from './scene-view.ts';
import { Store } from './store.ts';
import type { EditorUi } from './ui-state.ts';
import { type Preview, projectForView, type ShownPose } from './view-project.ts';
import type { Size } from './view2d.ts';
import {
  type Cam,
  cameraOf,
  DEFAULT_VIEW,
  fitSphere,
  gridStep3,
  groundAxes,
  matrices,
  orbitBy,
  PRESET_VIEWS,
  panView,
  pinchView,
  pixelSize,
  projectPoint,
  type View3,
  viewFromEye,
  zoomView,
} from './view3d.ts';

export interface Viewport3State {
  tool: Tool3;
  grid: boolean;
  snap: boolean;
  colliders: boolean;
  /** Draw the picture with the game's own look (its low resolution, vertex snapping and colour depth) instead of a clean one. */
  look: boolean;
  /** The grid step in world units that is drawn, and snapped to when snapping is on. */
  step: number;
  /** Something the person should know about the picture (it could not be drawn), or undefined. */
  note: string | undefined;
  /** The first picture has been drawn. */
  ready: boolean;
}

export interface Viewport3Parts {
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
/** How near a click or tap may miss a thin shape or a marker (CSS pixels). */
const REACH = { mouse: 6, touch: 20, pen: 10 } as const;
/** The room of the tools that float at the top of the picture (CSS pixels). */
const FLOATING_TOOLS = 56;
/** How near a press may miss a handle of the gizmo (CSS pixels). */
const HANDLE_REACH = { mouse: 7, touch: 20, pen: 12 } as const;
/** How near a press may be to the middle of the Move handle and still be a press on the entity itself (CSS pixels), not on the start of one of the arrows. */
const ORIGIN_REACH = { mouse: 12, touch: 20, pen: 14 } as const;
const MAX_SIDE = 4096;
/** The size, in picture pixels, of the game's own picture when the game does not say. */
const DEFAULT_INTERNAL = { width: 320, height: 240 } as const;
/** Radians for one press of an arrow key that turns the view. */
const KEY_ORBIT = 0.12;
/** World units for one press of an arrow key that moves an entity, with no snapping. */
const NUDGE = 0.25;
/** How long after the last press of an arrow key the change is made (ms): presses that follow each other quickly are one change. */
const NUDGE_REST = 180;
const isNudgeKey = (key: string): boolean => key.startsWith('Arrow') || key === 'PageUp' || key === 'PageDown';
/** The same for a bone that is posed, and the degrees that it turns; with Shift it is the second one. */
const BONE_NUDGE = { turn: [5, 15], move: [0.01, 0.05] } as const;
/** How near a press may miss the line of a bone and still mean the bone and not what is seen there (CSS pixels). */
const BONE_REACH = { mouse: 6, touch: 11, pen: 8 } as const;
/** The most time between two frames of a movement that is played (s): a page that was in the background goes on where it was. */
const MOST_BETWEEN = 0.4;

type Pointer = { x: number; y: number; kind: 'mouse' | 'touch' | 'pen' };
type DragTool = 'move' | 'rotate' | 'scale';

const round = (v: number, places: number): number => {
  const f = 10 ** places;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};
const rounded = (v: Vec3, places: number): [number, number, number] => [round(v[0], places), round(v[1], places), round(v[2], places)];

/** The key that a drag makes while a character is animated. */
interface PoseDrag {
  /** The bone; null for the character itself. */
  name: string | null;
  character: number;
  clipName: string;
  clip: Clip;
  time: number;
  /** The angles of the bone about this time, as the keys beside it say. */
  like: Vec3;
  /** The pose when the drag began, and what has changed of it. */
  first: Required<Pose>;
  change: Pose;
}

/** What a drag changes. */
interface Drag3 {
  entity: number;
  scene: string;
  /** A transform (Transform3D), the place of a camera that follows something (Camera3D.offset), the way a light shines (Light.direction), or a pose. */
  target: 'transform' | 'eye' | 'light' | 'pose';
  component: 'Transform3D' | 'Camera3D' | 'Light' | 'AnimationPlayer';
  tool: DragTool;
  handle: HandleId3;
  ctx: DragContext;
  /** The entity in the world when the drag began, and its parent's (for the local values the project holds). */
  start: T3;
  parent: T3 | undefined;
  /** Where the entity is now (a transform drag). */
  end: T3;
  /** The value being changed now (an eye drag: the offset; a light drag: the direction). */
  value: Vec3;
  /** What the project had when the drag began, to leave out a drag that ends where it began. */
  was: T3 | undefined;
  wasValue: Vec3;
  revision: number;
  patch: JsonObject | undefined;
  /** The other selected things, when all of them are moved: each goes as far as this one does. */
  mates: readonly { entity: number; start: T3; parent: T3 | undefined; patch?: JsonObject }[];
  pose?: PoseDrag;
  /** It goes on from a change that is made already, so it is one too even if it ends where it began. */
  again?: true;
}

type Gesture =
  | { kind: 'none' }
  /** `tap` is what lifting the pointer takes into the selection, or out of it, as long as it has not moved. */
  | { kind: 'orbit' | 'pan' | 'dolly'; pointer: number; x: number; y: number; tap?: number }
  | { kind: 'pinch'; ids: [number, number]; start: { view: View3; a: [number, number]; b: [number, number] } }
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
      /** While a character is animated: the bone that a drag from here turns or moves. */
      limb: number | undefined;
    }
  | { kind: 'drag'; pointer: number; drag: Drag3 };

/** The shape of the picture on the canvas: how many canvas pixels make a picture pixel, how many picture pixels the canvas holds, and what the projection is made for. */
interface Shape {
  pixel: number;
  picture: { width: number; height: number };
  aspect: number;
}

export class Viewport3Controller {
  readonly state: Store<Viewport3State>;
  private readonly parts: Viewport3Parts;
  private picture: ScenePicture | undefined;
  private view: View3 = DEFAULT_VIEW;
  private size: Size = { width: 0, height: 0 };
  private ratio = 1;
  private shape: Shape = { pixel: 1, picture: { width: 1, height: 1 }, aspect: 1 };
  private views = new Map<string, View3>();
  private shown = '';
  private fitPending = true;
  private game: Game3D | undefined;
  private world = new Map<number, T3>();
  private visuals: Visual3[] = [];
  private preview: Preview | undefined;
  /** The picture that is drawn now only puts back what was there before the cover was taken. */
  private covering = false;
  private readonly cover = new CoverTaker(
    () => this.takeCover(),
    (picture) => this.parts.ui.onCover?.(picture),
  );
  /** The bones that are shown: those of the character that is animated, or that something is selected of. */
  private bones: BoneLine[] = [];
  /** The character that is animated, as the project has it. */
  private body: Body | undefined;
  /** The open movement with the change of a drag that is not in the project yet. */
  private moved: Clip | undefined;
  /** Who was animated the last time that was looked at, and what the view was like before. */
  private animated: number | undefined;
  private before: { view: View3; tool: Tool3; unseen: boolean } | undefined;
  private framePending = false;
  /** The view that shows all of the character, as long as nobody has turned or moved it. */
  private framed: View3 | undefined;
  /** The movement that is played: from which moment, since when, and how many steps the engine has made. */
  private playing: { clip: Clip; from: number; since: number | undefined; done: number } | undefined;
  /** This is the one who says that the moment has changed. */
  private telling = false;
  private gesture: Gesture = { kind: 'none' };
  private nudging: Drag3 | undefined;
  private nudgeTimer: ReturnType<typeof setTimeout> | undefined;
  /** What the arrow keys changed last, until the scene shows it: another press goes on from there. */
  private nudged: Drag3 | undefined;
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
  private committing = false;
  private pictureNote: string | undefined;
  private readonly cleanup: (() => void)[] = [];

  private constructor(parts: Viewport3Parts, picture: ScenePicture | undefined, note: string | undefined) {
    this.parts = parts;
    this.picture = picture;
    this.pictureNote = note;
    this.lastRevision = parts.host.state.get().revision;
    this.state = new Store<Viewport3State>({ tool: 'move', grid: true, snap: false, colliders: false, look: true, step: 1, note, ready: false });
  }

  /** Makes the viewport on the parts' canvases. When the engine's picture cannot be made (no WebGL2, no WebAssembly) the viewport still works on outlines, and says so. */
  static async start(parts: Viewport3Parts): Promise<Viewport3Controller> {
    let picture: ScenePicture | undefined;
    let note: string | undefined;
    let controller: Viewport3Controller | undefined;
    const warnings: string[] = [];
    try {
      picture = await ScenePicture.create(parts.picture, parts.wasmUrl, { onWarning: (m) => warnings.push(m), onChange: () => controller?.onPicture() });
    } catch (e) {
      note = `The scene cannot be drawn in this browser (${e instanceof Error ? e.message : String(e)}). You can still select things on their outlines and change them.`;
    }
    controller = new Viewport3Controller(parts, picture, note);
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
    listen(overlay, 'wheel', (e) => this.onWheel(e), { passive: false });
    listen(overlay, 'contextmenu', (e) => e.preventDefault());
    listen(area, 'keydown', (e) => this.onKeyDown(e));
    listen(area, 'keyup', (e) => this.onKeyUp(e));
    listen(area, 'blur', () => this.onBlur());
    this.cleanup.push(
      host.state.subscribe(() => this.onHostChange()),
      ui.selection.subscribe(() => this.onSelection()),
      ui.posing.subscribe(() => this.onPosing()),
      ui.sought.subscribe(() => this.requestFrame()),
    );
    // A hybrid project shows its 3D part because somebody began to animate a character there.
    this.onPosing();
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

  private patchState(change: Partial<Viewport3State>): void {
    const cur = this.state.get();
    const next = { ...cur, ...change };
    if ((Object.keys(next) as (keyof Viewport3State)[]).some((k) => next[k] !== cur[k])) this.state.set(next);
  }

  // -- toolbar commands -------------------------------------------------------------------------------

  setTool(tool: Tool3): void {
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

  /** Switches the game's own look (low resolution, vertex snapping, colour depth) on or off. */
  toggleLook(): void {
    this.patchState({ look: !this.state.get().look });
    this.invalidate('picture');
  }

  /** Moves the camera toward what it looks at (1) or away from it (-1). */
  zoomStep(dir: 1 | -1): void {
    this.setView(zoomView(this.view, dir > 0 ? 0.8 : 1.25));
  }

  /** The view the game's own camera has (where it is, what it looks at, its field of view). */
  gameCamera(): void {
    const c = gameCameraOf(this.visuals);
    this.setView(viewFromEye(c.eye, c.target, c.fovY));
  }

  /** The view a scene starts with: everything it has in sight, seen from the front and a little above. */
  resetView(): void {
    this.setView(this.overview());
  }

  /** Looks from above, from the front or from the side, at what the camera was looking at. */
  preset(name: keyof typeof PRESET_VIEWS): void {
    this.setView({ ...this.view, ...PRESET_VIEWS[name] });
  }

  /** Shows everything the scene has, but not all of a sea or a sky around it. */
  fitAll(): void {
    if (!this.hasSize()) return;
    const content = overviewBounds3(this.visuals);
    this.setView(content ? fitSphere(this.view, content.centre, content.radius, this.shape.aspect) : { ...this.view, target: [0, 0, 0] });
  }

  /** Shows the selected entity close up, or everything when nothing is selected. */
  frameSelection(): void {
    const v = this.selectedVisual();
    if (!v || !this.hasSize()) {
      this.fitAll();
      return;
    }
    const b = this.ballOf(v);
    this.setView(fitSphere(this.view, b.centre, b.radius, this.shape.aspect));
  }

  /** The ball that holds an entity and what hangs from it: a character is all of its shapes. */
  private ballOf(v: Visual3): { centre: Vec3; radius: number } {
    const scene = this.scene();
    const below = new Set(scene ? subtreeIds(scene, v.id) : [v.id]);
    const shapes = below.size > 1 ? this.visuals.filter((o) => below.has(o.id) && o.mesh) : [];
    return contentBounds3(shapes) ?? boundsOf3(v, 0.5);
  }

  private overview(): View3 {
    const content = overviewBounds3(this.visuals);
    return content ? fitSphere(DEFAULT_VIEW, content.centre, content.radius, this.shape.aspect) : DEFAULT_VIEW;
  }

  private hasSize(): boolean {
    return this.size.width >= 2 && this.size.height >= 2;
  }

  /** Looks at the scene as the person did the last time the project was open. */
  private recall(): void {
    const [x, y, z, yaw, pitch, distance, fovY] = this.parts.ui.looks.get(`3d/${this.shown}`) ?? [];
    if (x === undefined || y === undefined || z === undefined || yaw === undefined || pitch === undefined || !distance || !fovY) return;
    this.view = { ...DEFAULT_VIEW, target: [x, y, z], yaw, pitch, distance, fovY };
    this.fitPending = false;
  }

  /** What the player sees first, for the list of actions. */
  showGame(): void {
    this.gameCamera();
  }

  private setView(view: View3): void {
    this.view = view;
    // How a character is looked at while it is animated is not how the scene is.
    if (this.animated === undefined) this.parts.ui.keepLook(`3d/${this.shown}`, [...view.target, view.yaw, view.pitch, view.distance, view.fovY]);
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
    this.showBones();
    this.invalidate('overlay');
  }

  /** Somebody began or stopped animating a character, went to another moment or movement, or pressed play. */
  private onPosing(): void {
    if (this.telling) return;
    const posing = this.parts.ui.posing.get();
    if (posing?.entity === this.animated && !posing) return;
    if (posing?.entity !== this.animated) {
      this.cancelGesture();
      this.animated = posing?.entity;
      if (posing) {
        // The character fills the view while it is animated, and bones are mostly turned; afterwards everything is as it was.
        this.before ??= { view: this.view, tool: this.state.get().tool, unseen: this.fitPending };
        this.framePending = true;
        this.setTool('rotate');
      } else if (this.before) {
        this.framed = undefined;
        this.setTool(this.before.tool);
        this.setView(this.before.view);
        if (this.before.unseen) this.fitPending = true;
        this.before = undefined;
      }
    } else if (posing?.playing) this.cancelGesture();
    this.invalidate('project');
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
    const { area, overlay } = this.parts;
    const box = area.getBoundingClientRect();
    const ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, 2, MAX_SIDE / Math.max(1, box.width), MAX_SIDE / Math.max(1, box.height)));
    if (box.width !== this.size.width || box.height !== this.size.height || ratio !== this.ratio) {
      this.size = { width: box.width, height: box.height };
      this.ratio = ratio;
      const w = Math.max(1, Math.round(box.width * ratio));
      const h = Math.max(1, Math.round(box.height * ratio));
      if (overlay.width !== w) overlay.width = w;
      if (overlay.height !== h) overlay.height = h;
      this.pictureDirty = true;
      this.overlayDirty = true;
      // The timeline has come up, or the phone is held the other way: the character is fitted into the room that there is now.
      if (this.framed && this.view === this.framed) this.framePending = true;
    }
    if (!this.hasSize()) return;
    if (this.projectDirty) {
      this.rebuild();
      this.projectDirty = false;
      if (!this.committing) this.nudged = undefined;
    }
    if (this.playing) this.goOn(this.playing);
    this.layoutPicture();
    this.seek();
    if (this.framePending) {
      this.framePending = false;
      const v = this.animated === undefined ? undefined : this.visuals.find((o) => o.id === this.animated);
      if (v) {
        const b = this.ballOf(v);
        // From in front of it, a little to the side: there the arms, the legs and the face are seen at once.
        const [x, , z] = qRotate(v.world.rotation, [0, 0, -1]);
        this.view = fitSphere({ ...this.view, yaw: Math.atan2(x, z) + 0.6, pitch: 0.2 }, b.centre, b.radius * 1.15, this.shape.aspect);
        this.framed = this.view;
        this.fitPending = false;
        this.pictureDirty = true;
        this.overlayDirty = true;
      }
    }
    if (this.fitPending) {
      this.fitPending = false;
      this.view = this.overview();
      this.pictureDirty = true;
      this.overlayDirty = true;
    }
    if (this.pictureDirty) this.drawPicture();
    if (this.overlayDirty) this.paintOverlay();
  }

  /** Turns the view to an entity that somebody asked for, with enough around it to see where it is. */
  private seek(): void {
    const { sought } = this.parts.ui;
    const v = this.visuals.find((o) => o.id === sought.get());
    if (!v) return;
    const b = this.ballOf(v);
    // A little from above: from the height of the ground, whatever stands in front would hide it.
    const view = { ...this.view, pitch: Math.max(this.view.pitch, 0.5) };
    this.view = fitSphere(view, b.centre, Math.max(b.radius * 5, 2), this.shape.aspect);
    this.fitPending = false;
    this.pictureDirty = true;
    this.overlayDirty = true;
    sought.set(undefined);
  }

  /** The movement that is played goes on for as long as has passed since the last frame. */
  private goOn(p: NonNullable<Viewport3Controller['playing']>): void {
    const { ui } = this.parts;
    if (!this.picture) return;
    const hz = this.picture.stepHz;
    const now = performance.now();
    p.since ??= now;
    let steps = Math.floor(((now - p.since) / 1000) * hz) - p.done;
    const most = Math.round(MOST_BETWEEN * hz);
    if (steps > most) {
      p.since += ((steps - most) / hz) * 1000;
      steps = most;
    }
    if (steps > 0) {
      this.picture.advance(steps);
      p.done += steps;
      this.pictureDirty = true;
      const { time, over } = playedTime(p.clip, p.from + p.done / hz);
      this.telling = !over;
      ui.setPosing({ time, playing: !over });
      this.telling = false;
      this.markPosing();
    }
    this.requestFrame();
  }

  /** What is animated and which moment is shown, for the checks. */
  private markPosing(): void {
    const posing = this.parts.ui.posing.get();
    this.parts.area.dataset.posing = posing ? `${posing.clip ?? ''}@${posing.time}${posing.playing ? ' playing' : ''}` : '';
  }

  /**
   * The size of the picture's canvas. With the game's look on, one picture pixel is as many canvas pixels as the game's own picture would
   * have if it were shown as large as fits in this canvas (a whole number of them); the canvas is made a whole number of those, so that the
   * renderer fills it exactly and the overlay, which maps the same camera to the same rectangle, lands on the picture.
   */
  private layoutPicture(): void {
    const canvas = this.picture?.canvas;
    const deviceW = Math.max(1, Math.round(this.size.width * this.ratio));
    const deviceH = Math.max(1, Math.round(this.size.height * this.ratio));
    const fit = Math.min(
      deviceW / Math.max(1, this.game?.internalWidth ?? DEFAULT_INTERNAL.width),
      deviceH / Math.max(1, this.game?.internalHeight ?? DEFAULT_INTERNAL.height),
    );
    const k = this.state.get().look && !this.game?.fine ? Math.max(1, Math.min(16, Math.round(fit))) : 1;
    const width = Math.max(k, Math.round(deviceW / k) * k);
    const height = Math.max(k, Math.round(deviceH / k) * k);
    if (canvas && (canvas.width !== width || canvas.height !== height)) {
      canvas.width = width;
      canvas.height = height;
      this.pictureDirty = true;
    }
    const picture = pictureSizeFor(width, height, k);
    const aspect = picture.width / picture.height;
    if (aspect !== this.shape.aspect || k !== this.shape.pixel) {
      this.pictureDirty = true;
      this.overlayDirty = true;
    }
    this.shape = { pixel: k, picture, aspect };
  }

  /** Works out the scene again: the view copy of the project goes to the core, and the helpers and handles are worked out from the project. */
  private rebuild(): void {
    const { host, ui } = this.parts;
    const project = host.project;
    const sceneId = ui.scene;
    const scene = sceneOf(project, sceneId);
    if (!scene) {
      this.world = new Map();
      this.visuals = [];
      this.bones = [];
      this.game = undefined;
      return;
    }
    const posing = ui.posing.get();
    this.body = posing ? bodyOf(scene, posing.entity, project) : undefined;
    const clip = posing?.clip === undefined ? undefined : this.body?.clips[posing.clip];
    const pose: ShownPose | undefined =
      posing?.clip !== undefined && clip
        ? { entity: posing.entity, clip: posing.clip, time: posing.time, playing: posing.playing, moved: this.moved }
        : undefined;
    this.playing = pose?.playing && clip ? { clip, from: pose.time, since: undefined, done: 0 } : undefined;
    const preview = this.preview?.scene === sceneId ? this.preview : undefined;
    let override: Map<number, T3> | undefined;
    if (preview?.component === 'Transform3D') {
      const local = localOf3(entityOf(scene, preview.entity)?.components ?? {});
      if (local) override = new Map([[preview.entity, withPatch3(local, preview.value as TransformPatch3)]]);
      for (const o of preview.others ?? []) {
        const mate = localOf3(entityOf(scene, o.entity)?.components ?? {});
        if (mate) override?.set(o.entity, withPatch3(mate, o.value as TransformPatch3));
      }
    }
    this.world = worldTransforms3(scene, override);
    let game: Game3D | undefined;
    let note = this.pictureNote;
    if (this.picture) {
      const loaded = this.picture.load(projectForView(project, preview, sceneId, undefined, pose), host.files, '3d');
      if (loaded.ok) game = loaded.game3d;
      else note = `The picture of this scene could not be made: ${loaded.error}`;
      if (this.picture.artProblem) note = `The art of this project could not be loaded: ${this.picture.artProblem}`;
      if (loaded.ok && !this.picture.artProblem) note = undefined;
      note = this.picture.loss ?? note;
      // Where a movement has put the character is known by the engine, and not by its authored values.
      if (pose && !pose.playing) for (const [id, at] of this.picture.placesOf(subtreeIds(scene, pose.entity))) this.world.set(id, at);
    }
    this.game = game;
    this.visuals = visualsOf3(scene, this.world, meshLookup(project, host.files), preview);
    this.showBones();
    this.tellPose(scene, pose, this.moved ?? clip);
    this.patchState({ note });
  }

  /** Works out which bones are shown: of the character that is animated, else of the one that is selected or has the selected part. */
  private showBones(): void {
    const { ui } = this.parts;
    const scene = this.scene();
    const who = ui.posing.get()?.entity ?? (scene && ui.entity !== undefined ? characterOf(scene, ui.entity) : undefined);
    const body = who === undefined || !scene ? undefined : who === this.body?.id ? this.body : bodyOf(scene, who, this.parts.host.project);
    this.bones = body && !this.playing ? boneLines(body.bones, this.world) : [];
  }

  /** Tells the fields and the timeline how the character stands at the moment that is shown. While it plays they keep what they had. */
  private tellPose(scene: SceneView, pose: ShownPose | undefined, clip: Clip | undefined): void {
    const { ui } = this.parts;
    const body = this.body;
    if (!pose || !clip || !body || !this.picture) {
      if (ui.posed.get()) ui.posed.set(undefined);
      return;
    }
    if (pose.playing) return;
    const own = entityOf(scene, body.id);
    const parent = own?.parent === undefined ? undefined : this.world.get(own.parent);
    const poses = posesOf(body, clip, pose.time, this.world, parent, (id) => localOf3(entityOf(scene, id)?.components ?? {}));
    ui.posed.set({ entity: body.id, clip: pose.clip, time: pose.time, poses });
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
    const { view, projection } = matrices(this.view, this.shape.aspect);
    const params = { width: canvas.width, height: canvas.height, pixel: this.shape.pixel, look: this.state.get().look, view, projection };
    picture.draw3D(params).then(
      (result) => {
        this.rendering = false;
        if (this.disposed) return;
        if (result.ok) {
          this.drawn++;
          area.dataset.drawn = String(this.drawn);
          area.dataset.draws = String(result.draws);
          area.dataset.picture = `${result.picture.width}x${result.picture.height}`;
          if (!this.state.get().ready) this.patchState({ ready: true });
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

  /** What the game's own camera sees (see the 2D controller): drawn, copied, and drawn over with what the person looks at. */
  private takeCover(): HTMLCanvasElement | undefined {
    const { picture } = this;
    if (!picture || picture.loss || this.rendering || this.gesture.kind !== 'none' || this.parts.ui.posing.get()) return undefined;
    const { canvas } = picture;
    if (canvas.width < 2 || canvas.height < 2) return undefined;
    const c = gameCameraOf(this.visuals);
    const { view, projection } = matrices(viewFromEye(c.eye, c.target, c.fovY), this.shape.aspect);
    const params = { width: canvas.width, height: canvas.height, pixel: this.shape.pixel, look: true, view, projection };
    picture.draw3D(params).catch(() => undefined);
    const out = cut(canvas, { x: 0, y: 0, w: canvas.width, h: canvas.height });
    this.covering = true;
    // A change that waits for the next frame still has to be drawn then.
    const due = this.pictureDirty;
    this.drawPicture();
    this.pictureDirty = due;
    return out;
  }

  private cam(): Cam {
    return cameraOf(this.view, this.size, this.shape.aspect);
  }

  private gridStep(): number {
    return gridStep3(this.view.distance);
  }

  private snapping(invert: boolean): Snapping {
    const on = this.state.get().snap !== invert;
    return on ? { grid: this.gridStep(), degrees: SNAP_DEGREES_3D, scale: SNAP_SCALE_3D } : NO_SNAP;
  }

  /** The sizes the helpers are drawn at: a camera's frustum is as wide as the game's picture is, and crosses and arrows are a fixed number of pixels. */
  private outlineOptions(cam: Cam): OutlineOptions {
    return {
      aspect: this.game?.aspect ?? 4 / 3,
      depth: frustumDepth(gameCameraOf(this.visuals), this.view.distance),
      locator: pixelSize(cam, this.view.distance) * 12,
      collider: this.state.get().colliders,
    };
  }

  private pickOptions(cam: Cam, kind: Pointer['kind']): PickOptions {
    return { ...this.outlineOptions(cam), selected: this.parts.ui.entity, reach: REACH[kind] };
  }

  private paintOverlay(): void {
    this.overlayDirty = false;
    const { overlay, area } = this.parts;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;
    const state = this.state.get();
    const cam = this.cam();
    const posing = this.parts.ui.posing.get();
    // A movement that plays is only looked at.
    const selected = posing?.playing ? undefined : this.selectedVisual();
    const dragging = this.gesture.kind === 'drag' ? this.gesture.drag : undefined;
    const drag = dragging ?? this.nudging;
    const step = this.gridStep();
    drawOverlay3(ctx, {
      size: this.size,
      ratio: this.ratio,
      cam,
      grid: { show: state.grid, step },
      colliders: state.colliders,
      visuals: this.visuals,
      selected,
      others: posing ? [] : this.visuals.filter((v) => v.id !== selected?.id && this.parts.ui.chosen.includes(v.id)),
      axesBelow: posing ? 0 : FLOATING_TOOLS,
      outline: this.outlineOptions(cam),
      boxes: !this.picture,
      gizmo: selected && !(dragging?.handle === 'swing' || dragging?.handle === 'slide') ? this.gizmoOf(selected, cam) : undefined,
      active: dragging?.handle,
      bones: { lines: this.bones, keyed: this.keyedNow(), selected: selected?.id },
      readout: drag?.patch && selected ? { text: this.readoutOf(drag), at: this.originOnScreen(cam, selected) } : undefined,
    });
    const v = this.view;
    overlay.dataset.view = [...v.target, v.yaw, v.pitch, v.distance, v.fovY, this.shape.aspect].map((n) => round(n, 5)).join(',');
    area.dataset.tool = state.tool;
    area.dataset.look = state.look ? 'on' : 'off';
    area.dataset.colliders = state.colliders ? 'shown' : 'hidden';
    area.dataset.gesture = this.gesture.kind;
    this.markPosing();
    overlay.dataset.bones = JSON.stringify(
      Object.fromEntries(
        this.bones.map((b) => [
          b.name,
          [b.joint, b.end ?? b.joint].flatMap((p) => Object.values(projectPoint(cam, p)).slice(0, 2)).map((n) => round(Number(n), 1)),
        ]),
      ),
    );
    this.patchState({ step });
  }

  /** The bones that have a key at the moment that is shown. */
  private keyedNow(): ReadonlySet<string | null> {
    const posing = this.parts.ui.posing.get();
    const clip = posing?.clip === undefined ? undefined : (this.moved ?? this.body?.clips[posing.clip]);
    return clip && posing ? keyedAt(clip, posing.time) : new Set();
  }

  private originOnScreen(cam: Cam, v: Visual3): { x: number; y: number } {
    const p = projectPoint(cam, v.camera?.eye ?? v.light?.at ?? v.world.position);
    return { x: p.x, y: p.y };
  }

  private readoutOf(drag: Drag3): string {
    const f = (n: number): string => String(round(n, 3));
    const p = drag.patch;
    if (!p) return '';
    if (drag.target === 'eye') return `offset ${drag.value.map(f).join('  ')}`;
    if (drag.pose) return poseText(drag.pose);
    if (drag.target === 'light') return `shines ${drag.value.map((n) => String(round(n, 2))).join('  ')}`;
    const t = p as unknown as TransformPatch3;
    if (t.position) return `x ${f(t.position[0])}   y ${f(t.position[1])}   z ${f(t.position[2])}`;
    if (t.rotation)
      return quatToEuler(t.rotation)
        .map((d) => `${round(d, 1)}°`)
        .join('  ');
    if (t.scale) return `scale ${t.scale.map((n) => String(round(n, 2))).join(' × ')}`;
    return '';
  }

  // -- looking things up --------------------------------------------------------------------------------

  private selectedVisual(): Visual3 | undefined {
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

  /** What a tool changes for an entity: a transform, where a following camera is, or which way a light shines. Undefined when the tool has no handles for it. */
  private subjectOf(v: Visual3, tool: Tool3): GizmoSubject | undefined {
    if (tool === 'pan' || !this.canPose(v)) return undefined;
    if (v.light && !v.light.lamp) {
      if (tool === 'rotate') return { kind: 'light', origin: v.light.at, direction: v.light.direction };
      return tool === 'move' && v.placed ? { kind: 'transform', origin: v.world.position, rotation: v.world.rotation } : undefined;
    }
    if (v.camera?.follow !== undefined) return tool === 'move' ? { kind: 'eye', origin: v.camera.eye } : undefined;
    if (!v.placed) return undefined;
    return { kind: 'transform', origin: v.world.position, rotation: v.world.rotation };
  }

  /** While a character is animated, only it and its bones have handles, and only when there is a movement that gets the key. */
  private canPose(v: Visual3): boolean {
    const posing = this.parts.ui.posing.get();
    if (!posing) return true;
    return !posing.playing && posing.clip !== undefined && this.body !== undefined && (v.id === this.body.id || this.body.bones.some((b) => b.id === v.id));
  }

  private gizmoOf(v: Visual3, cam: Cam): Gizmo | undefined {
    const subject = this.subjectOf(v, this.state.get().tool);
    return subject ? gizmoFor(this.state.get().tool, subject, cam) : undefined;
  }

  /** The entities at a screen point, the one in front first; when none is on it, the closest within reach (a finger lands near, not on). */
  private candidatesAt(x: number, y: number, kind: Pointer['kind']): number[] {
    const cam = this.cam();
    const opt = this.pickOptions(cam, kind);
    const { ui } = this.parts;
    const scene = this.scene();
    const posing = ui.posing.get()?.entity;
    // The bones are drawn over everything else, so a press on one of them means it.
    const hits = [...bonesAt(this.bones, cam, x, y, BONE_REACH[kind]).slice(0, 1), ...pickAll3(this.visuals, cam, x, y, opt)];
    const meant = scene ? tapOrder(scene, hits, ui.entity, posing) : hits;
    if (meant.length > 0) return meant;
    const near = bonesAt(this.bones, cam, x, y, opt.reach)[0] ?? nearestTo3(this.visuals, cam, x, y, opt);
    return near === undefined ? [] : scene ? tapOrder(scene, [near], ui.entity, posing) : [near];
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
    if (p.kind === 'mouse') {
      // The right button slides the view and the middle one moves the camera in and out, whatever the tool.
      if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
        this.startView(e.button === 1 ? 'dolly' : 'pan', e.pointerId, p);
        // A click with Shift takes something into the selection; only a drag with it slides the view.
        const tap = e.button === 0 && !this.parts.ui.posing.get() ? this.candidatesAt(p.x, p.y, p.kind)[0] : undefined;
        if (tap !== undefined && 'pointer' in this.gesture) this.gesture = { kind: 'pan', pointer: e.pointerId, x: p.x, y: p.y, tap };
        return;
      }
      if (e.button !== 0) return;
    }
    const tool = this.state.get().tool;
    const posing = this.parts.ui.posing.get();
    if (this.spaceDown || tool === 'pan' || posing?.playing) {
      this.startView('orbit', e.pointerId, p);
      return;
    }
    const selected = this.selectedVisual();
    const cam = this.cam();
    const gizmo = selected ? this.gizmoOf(selected, cam) : undefined;
    const origin = selected ? this.originOnScreen(cam, selected) : undefined;
    const onOrigin = origin !== undefined && Math.hypot(p.x - origin.x, p.y - origin.y) <= ORIGIN_REACH[p.kind];
    const candidates = this.candidatesAt(p.x, p.y, p.kind);
    // Rings lie across the whole body of a character: where one crosses another limb, the finger has to be right on it.
    const elsewhere = posing !== undefined && candidates[0] !== undefined && !candidates.includes(selected?.id ?? 0);
    // Where one crosses a bone, the bone is meant: to drag a limb is what a hand does most, and a ring can be taken hold of all around.
    const onBone = posing?.clip !== undefined && tool === 'rotate' && bonesAt(this.bones, cam, p.x, p.y, BONE_REACH[p.kind]).length > 0;
    let handle = gizmo && !onBone ? hitGizmo(gizmo, cam, p.x, p.y, elsewhere ? HANDLE_REACH.mouse : HANDLE_REACH[p.kind]) : undefined;
    // The middle of the Move handle is the entity itself, where its three arrows meet: a press there is a press on the entity (a tap passes on to the one below, a drag slides it).
    if (tool === 'move' && onOrigin) handle = undefined;
    if (handle && selected && (tool === 'move' || tool === 'rotate' || tool === 'scale')) {
      const drag = this.beginDrag(selected, tool, handle, [p.x, p.y]);
      if (drag) {
        this.gesture = { kind: 'drag', pointer: e.pointerId, drag };
        this.invalidate('overlay');
        return;
      }
    }
    const under = selected !== undefined && (candidates.includes(selected.id) || onOrigin);
    // A press that begins on the selected entity, with the Move tool, picks it up when it moves. A press on anything else only selects it when it is lifted:
    // in 3D most of what is under the pointer is the floor, and turning the view by dragging must not slide it.
    const grab = under && tool === 'move' && !posing;
    const cycle = under;
    const limb = posing?.clip === undefined ? undefined : under && selected ? selected.id : candidates[0];
    this.gesture = { kind: 'press', pointer: e.pointerId, x: p.x, y: p.y, candidates, grab, cycle, kindOf: p.kind, limb };
    this.invalidate('overlay');
  }

  private startView(kind: 'orbit' | 'pan' | 'dolly', pointer: number, p: Pointer): void {
    this.gesture = { kind, pointer, x: p.x, y: p.y };
    this.invalidate('overlay');
  }

  /** Moves the view for a drag of (dx, dy) CSS pixels. */
  private moveView(kind: 'orbit' | 'pan' | 'dolly', dx: number, dy: number): void {
    if (kind === 'orbit') this.setView(orbitBy(this.view, dx, dy));
    else if (kind === 'pan') this.setView(panView(this.view, this.size, dx, dy));
    else this.setView(zoomView(this.view, Math.exp(dy * 0.008)));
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
      if (a && b) this.setView(pinchView(g.start, { a: [a.x, a.y], b: [b.x, b.y] }, this.size));
      return;
    }
    if ((g.kind === 'orbit' || g.kind === 'pan' || g.kind === 'dolly') && g.pointer === e.pointerId) {
      if (g.tap !== undefined && Math.hypot(p.x - g.x, p.y - g.y) <= SLOP[p.kind]) return;
      this.moveView(g.kind, p.x - g.x, p.y - g.y);
      this.gesture = { kind: g.kind, pointer: g.pointer, x: p.x, y: p.y };
      return;
    }
    if (g.kind === 'press' && g.pointer === e.pointerId) {
      if (Math.hypot(p.x - g.x, p.y - g.y) <= SLOP[g.kindOf]) return;
      const tool = this.state.get().tool;
      if (g.limb !== undefined && (tool === 'rotate' || tool === 'move')) {
        // A limb of a character that is animated goes with the pointer, whatever was selected before.
        this.parts.ui.select(g.limb);
        const limb = this.selectedVisual();
        const drag = limb && this.beginDrag(limb, tool, tool === 'rotate' ? 'swing' : 'slide', [g.x, g.y]);
        if (drag) {
          this.gesture = { kind: 'drag', pointer: e.pointerId, drag };
          this.moveDrag(drag, [p.x, p.y], e.shiftKey);
          return;
        }
      }
      const selected = this.selectedVisual();
      if (g.grab && selected) {
        const drag = this.beginDrag(selected, 'move', 'body', [g.x, g.y]);
        if (drag) {
          this.gesture = { kind: 'drag', pointer: e.pointerId, drag };
          this.moveDrag(drag, [p.x, p.y], e.shiftKey);
          return;
        }
      }
      // A drag that does not pick anything up turns the view around what it looks at.
      this.moveView('orbit', p.x - g.x, p.y - g.y);
      this.gesture = { kind: 'orbit', pointer: e.pointerId, x: p.x, y: p.y };
      return;
    }
    if (g.kind === 'drag' && g.pointer === e.pointerId) this.moveDrag(g.drag, [p.x, p.y], e.shiftKey);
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
    if (g.kind === 'pan' && g.tap !== undefined) this.parts.ui.toggle(g.tap);
    if (g.kind === 'drag') {
      void this.commitDrag(g.drag);
    } else if (g.kind === 'press' && p) {
      const { ui } = this.parts;
      const add = (e.ctrlKey || e.metaKey || ui.several.get()) && !ui.posing.get();
      const one = add ? g.candidates[0] : undefined;
      if (one !== undefined) ui.toggle(one);
      // A press next to the character that is animated means the whole of it.
      else if (!add) ui.select(chooseTarget(g.candidates, ui.entity, g.cycle) ?? ui.posing.get()?.entity);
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
    const had = this.gesture.kind !== 'none' || this.nudging !== undefined || this.preview !== undefined || this.moved !== undefined;
    this.gesture = { kind: 'none' };
    this.nudging = undefined;
    if (this.preview || this.moved) {
      this.preview = undefined;
      this.moved = undefined;
      this.invalidate('project');
    }
    if (had) this.invalidate('overlay');
  }

  private onWheel(e: WheelEvent): void {
    if (this.disposed) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    this.setView(zoomView(this.view, Math.exp(e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015))));
  }

  // -- dragging -----------------------------------------------------------------------------------------

  /** Starts a drag of `visual` by `handle`; undefined when the project has nothing the tool could change for it. */
  private beginDrag(visual: Visual3, tool: DragTool, handle: HandleId3, px: [number, number]): Drag3 | undefined {
    const subject = this.subjectOf(visual, tool);
    const scene = this.scene();
    const entity = entityOf(scene, visual.id);
    const world = this.world.get(visual.id);
    if (!subject || !scene || !entity) return undefined;
    const ctx = beginDrag3(handle, subject, this.cam(), px);
    const revision = this.parts.host.state.get().revision;
    const base = { entity: entity.id, scene: scene.id, tool, handle, ctx, revision, patch: undefined, mates: [] };
    const posing = this.parts.ui.posing.get();
    if (posing) {
      const clip = posing.clip === undefined ? undefined : this.body?.clips[posing.clip];
      const rest = localOf3(entity.components);
      if (!clip || !world || !rest || posing.clip === undefined) return undefined;
      const name = entity.id === posing.entity ? null : entity.name;
      const parent = entity.parent === undefined ? undefined : this.world.get(entity.parent);
      const like = anglesNear(clip, posing.time, name ?? undefined);
      const first = poseBetween(rest, toLocal3(parent, world), like);
      const pose: PoseDrag = { name, character: posing.entity, clipName: posing.clip, clip, time: posing.time, like: first.degrees, first, change: {} };
      return {
        ...base,
        target: 'pose',
        component: 'AnimationPlayer',
        start: world,
        parent,
        end: world,
        value: [0, 0, 0],
        was: rest,
        wasValue: [0, 0, 0],
        pose,
      };
    }
    if (subject.kind === 'light' && visual.light) {
      const value = visual.light.direction;
      return {
        ...base,
        target: 'light',
        component: 'Light',
        start: visual.world,
        parent: undefined,
        end: visual.world,
        value,
        was: undefined,
        wasValue: value,
      };
    }
    if (subject.kind === 'eye' && visual.camera) {
      const value = visual.camera.offset;
      return {
        ...base,
        target: 'eye',
        component: 'Camera3D',
        start: visual.world,
        parent: undefined,
        end: visual.world,
        value,
        was: undefined,
        wasValue: value,
      };
    }
    const was = localOf3(entity.components);
    if (!world || !was) return undefined;
    const parent = entity.parent !== undefined ? this.world.get(entity.parent) : undefined;
    const mates = tool === 'move' ? this.matesOf(entity.id, scene) : [];
    return {
      ...base,
      target: 'transform',
      component: 'Transform3D',
      start: world,
      parent,
      end: world,
      value: world.position,
      was,
      wasValue: world.position,
      mates,
    };
  }

  /** What goes along when an entity is moved: the other selected things that are not below one of them. */
  private matesOf(entity: number, scene: SceneView): Drag3['mates'] {
    const { chosen } = this.parts.ui;
    if (chosen.length < 2) return [];
    return topOf(scene, chosen).flatMap((id) => {
      const start = this.world.get(id);
      const e = entityOf(scene, id);
      if (id === entity || !e?.components.Transform3D || !start) return [];
      return [{ entity: id, start, parent: e.parent === undefined ? undefined : this.world.get(e.parent) }];
    });
  }

  private moveDrag(drag: Drag3, px: [number, number], invertSnap: boolean): void {
    const snap = this.snapping(invertSnap);
    if (drag.target === 'transform' || drag.target === 'pose') drag.end = dragWorld(drag.ctx, drag.tool, drag.start, px, snap);
    else if (drag.target === 'eye') drag.value = add(drag.wasValue, dragMoveDelta(drag.ctx, px, snap));
    else drag.value = dragAim(drag.ctx, px);
    this.showPreview(drag);
  }

  /** Works out the change the drag amounts to and shows it: the picture and the helpers are made from a copy of the project that has it. */
  private showPreview(drag: Drag3): void {
    if (drag.pose && drag.was) {
      const p = drag.pose;
      p.change = changed(drag.tool, poseBetween(drag.was, toLocal3(drag.parent, drag.end), p.like));
      // The next move goes on from here, so that a limb which is turned round and round keeps counting.
      p.like = p.change.degrees ?? p.like;
      drag.patch = p.change as JsonObject;
      this.moved = withPose(p.clip, p.time, p.name ?? undefined, p.change);
      this.invalidate('project');
      return;
    }
    if (drag.target === 'transform') drag.patch = transformPatch3(drag.tool, drag.parent, drag.end) as unknown as JsonObject;
    else if (drag.target === 'eye') drag.patch = { offset: rounded(drag.value, 3) };
    else drag.patch = { direction: rounded(drag.value, 4) };
    const by = sub(drag.end.position, drag.start.position);
    drag.mates = drag.mates.map((m) => ({
      ...m,
      patch: transformPatch3('move', m.parent, { ...m.start, position: add(m.start.position, by) }) as unknown as JsonObject,
    }));
    const others = drag.mates.map((m) => ({ entity: m.entity, value: { ...m.patch } }));
    this.preview = { scene: drag.scene, entity: drag.entity, component: drag.component, value: { ...drag.patch }, others };
    this.invalidate('project');
  }

  /** The drag ends where it began, as far as the project's own digits go. */
  private unchanged(drag: Drag3): boolean {
    const patch = drag.patch;
    if (!patch) return true;
    if (drag.pose) {
      const { first, change } = drag.pose;
      const same = (a: Vec3 | undefined, b: Vec3, eps: number): boolean => a === undefined || a.every((n, i) => Math.abs(n - (b[i] as number)) < eps);
      return same(change.degrees, first.degrees, 0.05) && same(change.move, first.move, 5e-4) && same(change.scale, first.scale, 5e-3);
    }
    if (drag.target === 'transform') return drag.was !== undefined && sameTransform3(withPatch3(drag.was, patch as unknown as TransformPatch3), drag.was, true);
    const now = (drag.target === 'eye' ? patch.offset : patch.direction) as unknown as Vec3;
    const eps = drag.target === 'eye' ? 5.1e-4 : 5.1e-5;
    return now.every((v, i) => Math.abs(v - (drag.wasValue[i] as number)) < eps);
  }

  /** Sends the one command a drag amounts to, and takes the preview away when the project has the result. */
  private async commitDrag(drag: Drag3): Promise<void> {
    if (!drag.patch || (!drag.again && this.unchanged(drag))) {
      this.cancelGesture();
      return;
    }
    this.committing = true;
    try {
      const p = drag.pose;
      if (p) {
        const pose: JsonObject = p.name === null ? { self: p.change as JsonObject } : { bones: { [p.name]: p.change as JsonObject } };
        await this.parts.edits.does('animation3D.setPose', { scene: drag.scene, entity: p.character, name: p.clipName, time: p.time, ...pose });
      } else if (drag.mates.length > 0) {
        const all = [drag, ...drag.mates].map((m) => ({ entity: m.entity, value: m.patch as JsonObject }));
        await this.parts.edits.setTransforms(drag.scene, 'Transform3D', all);
      } else {
        await this.parts.edits.setComponent(drag.entity, drag.component, drag.patch);
      }
    } finally {
      this.committing = false;
      if (!this.disposed) {
        if (!this.nudging) {
          this.preview = undefined;
          this.moved = undefined;
        }
        this.invalidate('project');
      }
    }
  }

  // -- the keyboard ---------------------------------------------------------------------------------------

  private onKeyDown(e: KeyboardEvent): void {
    if (this.disposed) return;
    // What the arrow keys did so far is a change before anything else happens; another press of them goes on with it.
    if (isNudgeKey(e.key)) clearTimeout(this.nudgeTimer);
    else if (e.key !== 'Escape' && e.key !== 'Shift') this.commitNudge();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const { ui, edits } = this.parts;
    if (ui.posing.get() && this.onPoseKey(e)) return;
    const key = e.key;
    const axes = groundAxes(this.view);
    const moves: Record<string, Vec3> = {
      ArrowRight: axes.right,
      ArrowLeft: mul(axes.right, -1),
      ArrowUp: axes.away,
      ArrowDown: mul(axes.away, -1),
      PageUp: [0, 1, 0],
      PageDown: [0, -1, 0],
    };
    const move = moves[key];
    if (move) {
      e.preventDefault();
      const v = this.selectedVisual();
      if (v && this.nudge(v, move, e.shiftKey)) return;
      // Nothing to move: the arrows turn the view (up and down tilt it), the page keys bring it closer and further.
      if (key === 'ArrowLeft') this.setView(orbitBy(this.view, KEY_ORBIT / 0.008, 0));
      else if (key === 'ArrowRight') this.setView(orbitBy(this.view, -KEY_ORBIT / 0.008, 0));
      else if (key === 'ArrowUp') this.setView(orbitBy(this.view, 0, -KEY_ORBIT / 0.008));
      else if (key === 'ArrowDown') this.setView(orbitBy(this.view, 0, KEY_ORBIT / 0.008));
      else this.zoomStep(key === 'PageUp' ? 1 : -1);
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
        this.resetView();
        return;
      case 'Home':
        this.gameCamera();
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

  /** The keys that mean something else while a character is animated. Returns false for the others. */
  private onPoseKey(e: KeyboardEvent): boolean {
    const { ui, host } = this.parts;
    const posing = ui.posing.get();
    if (!posing) return false;
    const { right, up } = this.cam();
    const toEye = mul(this.cam().forward, -1);
    // Turned about the first one, moved along the second one.
    const ways: Record<string, readonly [Vec3, Vec3]> = {
      ArrowRight: [toEye, right],
      ArrowLeft: [mul(toEye, -1), mul(right, -1)],
      ArrowUp: [right, up],
      ArrowDown: [mul(right, -1), mul(up, -1)],
      PageUp: [[0, 1, 0], mul(toEye, -1)],
      PageDown: [[0, -1, 0], toEye],
    };
    const way = ways[e.key];
    if (way) {
      if (!this.nudgeBone(way, e.shiftKey)) return false;
      e.preventDefault();
      return true;
    }
    switch (e.key) {
      case ' ':
        e.preventDefault();
        if (!e.repeat) togglePlay({ host, ui });
        return true;
      case ',':
      case '.':
        goToKey({ host, ui }, e.key === '.' ? 1 : -1);
        return true;
      case 'Delete':
      case 'Backspace': {
        // A bone is not deleted by somebody who is looking at its keys.
        e.preventDefault();
        if (this.body && posing.clip !== undefined)
          void deleteKeys(this.parts, selectedBone(this.parts, { posing, body: this.body, clip: this.body.clips[posing.clip] }) ?? undefined);
        return true;
      }
      case 'Escape':
        if (this.gesture.kind !== 'none' || this.nudging) this.cancelGesture();
        else if (ui.entity !== posing.entity) ui.select(posing.entity);
        else ui.pose(undefined);
        return true;
      default:
        return false;
    }
  }

  /** Turns or moves the selected bone a little; a held key is one change, made when it is released. */
  private nudgeBone([axis, direction]: readonly [Vec3, Vec3], more: boolean): boolean {
    const v = this.selectedVisual();
    const tool = this.state.get().tool === 'move' ? 'move' : 'rotate';
    if (!v || !this.canPose(v)) return false;
    if (this.gesture.kind !== 'none') return true;
    const n = this.nudgeOf(v, tool, tool === 'move' ? 'slide' : 'swing');
    if (!n) return false;
    const size = more ? 1 : 0;
    if (tool === 'move') n.end = { ...n.end, position: add(n.end.position, mul(direction, BONE_NUDGE.move[size])) };
    else n.end = { ...n.end, rotation: qMul(qAxisAngle(axis, (BONE_NUDGE.turn[size] * Math.PI) / 180), n.end.rotation) };
    this.showPreview(n);
    return true;
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (e.key === ' ') this.spaceDown = false;
    if (isNudgeKey(e.key) && this.nudging) {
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

  /** What the arrow keys go on with: the change that they are making, the one that they made a moment ago, or a new one. */
  private nudgeOf(v: Visual3, tool: DragTool, handle: HandleId3): Drag3 | undefined {
    if (this.nudging) return this.nudging;
    const last = this.nudged;
    if (last?.entity === v.id && last.tool === tool && last.pose?.time === this.parts.ui.posing.get()?.time) {
      last.again = true;
      this.nudging = last;
    } else {
      const at = this.originOnScreen(this.cam(), v);
      this.nudging = this.beginDrag(v, tool, handle, [at.x, at.y]);
    }
    return this.nudging;
  }

  /**
   * Keys move the selected entity along a world axis: a quarter of a unit (one grid step with snapping on), ten times that with Shift; a held key is
   * one change, made when it is released. Returns false when there is nothing to move (so that the key turns the view instead).
   */
  private nudge(v: Visual3, direction: Vec3, big: boolean): boolean {
    if (this.gesture.kind !== 'none') return true;
    const n = this.nudgeOf(v, 'move', 'body');
    if (!n) return false;
    const delta = mul(direction, (this.state.get().snap ? this.gridStep() : NUDGE) * (big ? 10 : 1));
    if (n.target === 'transform') n.end = { ...n.end, position: add(n.end.position, delta) };
    else n.value = add(n.value, delta);
    this.showPreview(n);
    return true;
  }
}

/** What the pointer says while a bone is dragged. */
function poseText({ name, change }: PoseDrag): string {
  const values = (v: Vec3, unit: string): string => ['x', 'y', 'z'].map((a, i) => `${a} ${v[i]}${unit}`).join('   ');
  const what = change.degrees
    ? values([Math.round(change.degrees[0]), Math.round(change.degrees[1]), Math.round(change.degrees[2])], '°')
    : change.move
      ? values(rounded(change.move, 3), '')
      : change.scale
        ? values(rounded(change.scale, 2), '')
        : '';
  return `${name ?? 'whole body'}   ${what}`;
}
