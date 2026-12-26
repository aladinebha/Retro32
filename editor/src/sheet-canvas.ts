/**
 * The picture of a sprite sheet on a canvas, with its frames, and what the person does to it with a mouse, a finger or a pen: pick frames, put the
 * pivot down, drag a box. The canvas covers the visible area only; the view (what is shown, how large) is the one of the scene viewport. It decides
 * nothing: every finished gesture is a call to its owner.
 */
import type { ImageData8 } from '@retro32/renderer/resources';
import { type DefaultPivot, frameBounds, frameCount, framePivot, frameRect, type Rect4, type Sheet } from '@retro32/runtime';
import { surfaceOf } from './asset-preview.ts';
import { frameAt, rectBetween } from './sheet-model.ts';
import { Store } from './store.ts';
import { canvasFont, INK, LETTERS, sheer } from './ui/ink.ts';
import { clampZoom, fitCrisp, panBy, pinch, type Size, stepZoom, toScreen, toWorld, type View, zoomAt } from './view2d.ts';

export type SheetTool = 'pick' | 'pivot' | 'solid' | 'cut' | 'hand';

export interface SheetScene {
  image: ImageData8 | undefined;
  sheet: Sheet;
  fallback: DefaultPivot;
  selected: ReadonlySet<number>;
  tool: SheetTool;
  /** The frames a cut that is being typed would make. */
  proposal?: readonly Rect4[] | undefined;
}

export interface SheetGestures {
  /** A tap on a frame (undefined: beside them); `add` with Shift, Ctrl or Cmd held. */
  onPick(frame: number | undefined, add: boolean): void;
  /** The pivot was put down, in pixels of the frame. */
  onPivot(frame: number, at: [number, number]): void;
  /** A box was dragged inside a frame, in pixels of the frame. */
  onSolid(frame: number, box: Rect4): void;
  /** A box was dragged on the picture. */
  onCut(box: Rect4): void;
}

/** How far a press may wander and still be a tap, in CSS pixels. */
/** The height of the zoom buttons over the picture, with their distance from the edge. */
const ZOOM_BAR = 52;
const TAP = 5;
const LINE = sheer(INK.ice, 0.9);
const PICKED = INK.look;
const PIVOT = INK.broken;
const SOLID = INK.good;
const PROPOSED = INK.text;

type Drag =
  | { kind: 'press'; at: [number, number]; add: boolean; moved: boolean; view: View }
  | { kind: 'pan'; at: [number, number]; view: View }
  | { kind: 'pivot'; frame: number; at: [number, number] }
  | { kind: 'box'; frame: number | undefined; from: [number, number]; box: Rect4 | undefined }
  | { kind: 'pinch'; view: View; a: [number, number]; b: [number, number] };

export class SheetCanvas {
  readonly zoom = new Store<number>(1);
  private readonly canvas: HTMLCanvasElement;
  private readonly gestures: SheetGestures;
  private readonly observer: ResizeObserver;
  private readonly abort = new AbortController();
  private readonly touches = new Map<number, [number, number]>();
  private scene: SheetScene | undefined;
  private size: Size = { width: 0, height: 0 };
  private view: View | undefined;
  private fitted = true;
  private drag: Drag | undefined;
  private space = false;
  private drawing = 0;

  constructor(canvas: HTMLCanvasElement, area: HTMLElement, gestures: SheetGestures) {
    this.canvas = canvas;
    this.gestures = gestures;
    this.observer = new ResizeObserver(() => {
      this.size = { width: area.clientWidth, height: area.clientHeight };
      if (this.fitted) this.fit();
      else this.redraw();
    });
    this.observer.observe(area);
    const o = { signal: this.abort.signal };
    canvas.addEventListener('pointerdown', (e) => this.down(e), o);
    canvas.addEventListener('pointermove', (e) => this.move(e), o);
    canvas.addEventListener('pointerup', (e) => this.up(e), o);
    canvas.addEventListener('pointercancel', (e) => this.cancel(e), o);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (!this.view) return;
        const [x, y] = this.point(e);
        this.setView(zoomAt(this.view, this.size, x, y, Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.005)));
      },
      { ...o, passive: false },
    );
    area.addEventListener('keydown', (e) => this.key(e), o);
    const release = (): void => {
      this.space = false;
    };
    area.addEventListener('keyup', (e) => (e.key === ' ' ? release() : undefined), o);
    area.addEventListener('blur', release, o);
  }

  dispose(): void {
    this.abort.abort();
    this.observer.disconnect();
    cancelAnimationFrame(this.drawing);
  }

  set(scene: SheetScene): void {
    // The same picture in other colours stays where it is.
    const had = this.scene?.image;
    const first = had?.width !== scene.image?.width || had?.height !== scene.image?.height;
    this.scene = scene;
    this.canvas.style.cursor = scene.tool === 'hand' ? 'grab' : scene.tool === 'pick' ? 'default' : 'crosshair';
    if (first) this.fit();
    else this.redraw();
  }

  /** Shows the whole picture. */
  fit(): void {
    const image = this.scene?.image;
    if (!image || this.size.width < 1 || this.size.height < 1) return;
    // In a narrow area the zoom buttons would lie over the picture: it is fitted above them.
    const taken = this.size.width < 600 && this.size.height > 2 * ZOOM_BAR ? ZOOM_BAR : 0;
    const view = fitCrisp({ minX: 0, minY: 0, maxX: image.width, maxY: image.height }, { ...this.size, height: this.size.height - taken }, 16);
    this.setView({ ...view, cy: view.cy + taken / 2 / view.zoom }, true);
  }

  zoomStep(dir: 1 | -1): void {
    if (this.view) this.setView({ ...this.view, zoom: stepZoom(this.view.zoom, dir) });
  }

  /** Where a point of the picture is on the page (the checks aim with it). */
  pagePoint(px: number, py: number): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const [x, y] = this.view ? toScreen(this.view, this.size, px, py) : [0, 0];
    return [r.left + x, r.top + y];
  }

  private setView(view: View, fitted = false): void {
    const image = this.scene?.image;
    // The middle of the view stays over the picture, so it cannot be lost.
    const within = (v: number, max: number): number => Math.min(Math.max(v, 0), max);
    this.view = { zoom: clampZoom(view.zoom), cx: within(view.cx, image?.width ?? 0), cy: within(view.cy, image?.height ?? 0) };
    this.fitted = fitted;
    this.zoom.set(this.view.zoom);
    this.redraw();
  }

  private point(e: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private pixel(at: readonly [number, number]): [number, number] {
    return this.view ? toWorld(this.view, this.size, at[0], at[1]) : [0, 0];
  }

  private down(e: PointerEvent): void {
    const { scene, view } = this;
    if (!scene?.image || !view) return;
    this.canvas.setPointerCapture?.(e.pointerId);
    const at = this.point(e);
    this.touches.set(e.pointerId, at);
    const [a, b] = [...this.touches.values()];
    if (a && b) {
      // A second finger: whatever the first one had begun is not meant.
      this.drag = { kind: 'pinch', view, a, b };
      this.redraw();
      return;
    }
    if (e.button !== 0 || this.space || scene.tool === 'hand') {
      this.drag = { kind: 'pan', at, view };
      return;
    }
    const [px, py] = this.pixel(at);
    const frame = frameAt(scene.sheet, px, py);
    if (scene.tool === 'pivot' && frame !== undefined) this.drag = { kind: 'pivot', frame, at: this.inFrame(frame, px, py) };
    else if (scene.tool === 'cut' || (scene.tool === 'solid' && frame !== undefined)) this.drag = { kind: 'box', frame, from: [px, py], box: undefined };
    else this.drag = { kind: 'press', at, add: e.shiftKey || e.ctrlKey || e.metaKey, moved: false, view };
    this.redraw();
  }

  private move(e: PointerEvent): void {
    if (!this.touches.has(e.pointerId)) return;
    const at = this.point(e);
    this.touches.set(e.pointerId, at);
    const d = this.drag;
    if (!d || !this.scene?.image) return;
    if (d.kind === 'pinch') {
      const [a, b] = [...this.touches.values()];
      if (a && b) this.setView(pinch(d, { a, b }, this.size));
    } else if (d.kind === 'pan') this.setView(panBy(d.view, at[0] - d.at[0], at[1] - d.at[1]));
    else if (d.kind === 'press') {
      d.moved ||= Math.hypot(at[0] - d.at[0], at[1] - d.at[1]) > TAP;
      if (d.moved) this.setView(panBy(d.view, at[0] - d.at[0], at[1] - d.at[1]));
    } else {
      const [px, py] = this.pixel(at);
      if (d.kind === 'pivot') d.at = this.inFrame(d.frame, px, py);
      else d.box = rectBetween(d.from, [px, py], this.limits(d.frame));
      this.redraw();
    }
  }

  private up(e: PointerEvent): void {
    if (!this.touches.delete(e.pointerId)) return;
    const d = this.drag;
    if (d?.kind === 'pinch') {
      // The finger that is left moves the picture on.
      const [rest] = [...this.touches.values()];
      this.drag = rest && this.view ? { kind: 'pan', at: rest, view: this.view } : undefined;
      return;
    }
    this.drag = undefined;
    if (d && this.scene) {
      if (d.kind === 'press' && !d.moved) {
        const [px, py] = this.pixel(d.at);
        this.gestures.onPick(frameAt(this.scene.sheet, px, py), d.add);
      } else if (d.kind === 'pivot') this.gestures.onPivot(d.frame, d.at);
      else if (d.kind === 'box' && d.box) {
        if (d.frame === undefined || this.scene.tool === 'cut') this.gestures.onCut(d.box);
        else {
          const [x, y] = frameRect(this.scene.sheet, d.frame);
          this.gestures.onSolid(d.frame, [d.box[0] - x, d.box[1] - y, d.box[2], d.box[3]]);
        }
      }
    }
    this.redraw();
  }

  private cancel(e: PointerEvent): void {
    this.touches.delete(e.pointerId);
    this.drag = undefined;
    this.redraw();
  }

  private key(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || !this.scene) return;
    const count = frameCount(this.scene.sheet);
    const last = [...this.scene.selected].at(-1);
    const across = this.scene.sheet.grid?.columns ?? 1;
    const to = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[e.key];
    if (to !== undefined && count > 0) this.gestures.onPick(last === undefined ? 0 : Math.max(0, Math.min(count - 1, last + to)), false);
    else if (e.key === '+' || e.key === '=') this.zoomStep(1);
    else if (e.key === '-') this.zoomStep(-1);
    else if (e.key === '0') this.fit();
    else if (e.key === ' ') this.space = true;
    else if (e.key === 'Escape' && this.drag) this.drag = undefined;
    else return;
    e.preventDefault();
    e.stopPropagation();
    this.redraw();
  }

  /** A point of the picture as a pivot: in the frame's own pixels, to half a pixel, not outside the frame. */
  private inFrame(frame: number, px: number, py: number): [number, number] {
    const [x, y, w, h] = frameRect((this.scene as SheetScene).sheet, frame);
    const half = (v: number, max: number): number => Math.min(Math.max(Math.round(v * 2) / 2, 0), max);
    return [half(px - x, w), half(py - y, h)];
  }

  private limits(frame: number | undefined): Rect4 {
    const { sheet, image, tool } = this.scene as SheetScene;
    return frame !== undefined && tool === 'solid' ? frameRect(sheet, frame) : [0, 0, image?.width ?? 1, image?.height ?? 1];
  }

  private redraw(): void {
    if (this.drawing !== 0) return;
    this.drawing = requestAnimationFrame(() => {
      this.drawing = 0;
      this.draw();
    });
  }

  private draw(): void {
    const { canvas, scene, view, size } = this;
    const image = scene?.image;
    const ctx = canvas.getContext('2d');
    if (!ctx || !scene || size.width < 1 || size.height < 1) return;
    const dpr = Math.max(1, Math.min(4, globalThis.devicePixelRatio || 1));
    const [w, h] = [Math.round(size.width * dpr), Math.round(size.height * dpr)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    canvas.dataset.drawn = image && view ? 'yes' : 'no';
    if (!image || !view) return;
    const s = view.zoom * dpr;
    const [ox, oy] = toScreen(view, size, 0, 0).map((v) => Math.round(v * dpr)) as [number, number];
    ctx.fillStyle = sheer(INK.text, 0.05);
    ctx.fillRect(ox, oy, image.width * s, image.height * s);
    ctx.imageSmoothingEnabled = s < 1;
    ctx.drawImage(surfaceOf(image), ox, oy, image.width * s, image.height * s);
    const box = ([x, y, bw, bh]: Rect4, grow = 0): [number, number, number, number] => [
      Math.round(ox + x * s) + 0.5 - grow,
      Math.round(oy + y * s) + 0.5 - grow,
      Math.max(1, Math.round(bw * s) - 1 + 2 * grow),
      Math.max(1, Math.round(bh * s) - 1 + 2 * grow),
    ];
    const shown = (r: Rect4): boolean => ox + (r[0] + r[2]) * s > 0 && oy + (r[1] + r[3]) * s > 0 && ox + r[0] * s < w && oy + r[1] * s < h;
    ctx.lineWidth = Math.max(1, Math.round(dpr));
    ctx.font = canvasFont(LETTERS.key * dpr);
    ctx.textBaseline = 'top';
    const count = frameCount(scene.sheet);
    for (let i = 0; i < count; i++) {
      const r = frameRect(scene.sheet, i);
      if (!shown(r)) continue;
      const picked = scene.selected.has(i);
      ctx.strokeStyle = picked ? PICKED : LINE;
      ctx.globalAlpha = scene.proposal ? 0.35 : 1;
      ctx.strokeRect(...box(r));
      if (picked) ctx.strokeRect(...box(r, 1));
      if (r[2] * s >= 26 * dpr && r[3] * s >= 24 * dpr) {
        const [bx, by] = box(r);
        ctx.fillStyle = picked ? PICKED : sheer(INK.stage, 0.78);
        ctx.fillRect(bx, by, ctx.measureText(String(i)).width + 6 * dpr, 14 * dpr);
        ctx.fillStyle = picked ? INK.onLight : INK.text;
        ctx.fillText(String(i), bx + 3 * dpr, by + 2 * dpr);
      }
      const d = this.drag;
      const bounds = d?.kind === 'box' && d.frame === i && scene.tool === 'solid' ? undefined : frameBounds(scene.sheet, i);
      if (bounds && (picked || scene.tool === 'solid')) {
        ctx.strokeStyle = SOLID;
        ctx.strokeRect(...box([r[0] + bounds[0], r[1] + bounds[1], bounds[2], bounds[3]]));
      }
      if (picked || scene.tool === 'pivot') {
        const p = d?.kind === 'pivot' && d.frame === i ? d.at : framePivot(scene.sheet, i, scene.fallback);
        this.cross(ctx, ox + (r[0] + p[0]) * s, oy + (r[1] + p[1]) * s, dpr);
      }
      ctx.globalAlpha = 1;
    }
    if (scene.proposal) {
      ctx.strokeStyle = PROPOSED;
      ctx.setLineDash([4 * dpr, 3 * dpr]);
      for (const r of scene.proposal) if (shown(r)) ctx.strokeRect(...box(r));
      ctx.setLineDash([]);
    }
    if (this.drag?.kind === 'box' && this.drag.box) {
      ctx.strokeStyle = scene.tool === 'solid' ? SOLID : PICKED;
      ctx.strokeRect(...box(this.drag.box));
      const text = `${this.drag.box[2]} × ${this.drag.box[3]}`;
      const [bx, by, , bh] = box(this.drag.box);
      ctx.fillStyle = sheer(INK.stage, 0.85);
      ctx.fillRect(bx, by + bh + 2 * dpr, ctx.measureText(text).width + 8 * dpr, 15 * dpr);
      ctx.fillStyle = INK.text;
      ctx.fillText(text, bx + 4 * dpr, by + bh + 4 * dpr);
    }
  }

  private cross(ctx: CanvasRenderingContext2D, x: number, y: number, dpr: number): void {
    const arm = 7 * dpr;
    for (const [colour, width] of [
      [sheer(INK.stage, 0.9), 4],
      [PIVOT, 2],
    ] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width * dpr;
      ctx.beginPath();
      ctx.moveTo(x - arm, y);
      ctx.lineTo(x + arm, y);
      ctx.moveTo(x, y - arm);
      ctx.lineTo(x, y + arm);
      ctx.stroke();
    }
    ctx.lineWidth = Math.max(1, Math.round(dpr));
  }
}
