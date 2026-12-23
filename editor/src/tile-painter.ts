/**
 * Painting a tile map: what a press, a drag, a key amounts to. The tiles show in the picture while the pointer is down; when it is lifted, the stroke
 * becomes one command, so it is one undo step. It knows cells and pieces; where the pointer is, what is in view and how the project changes come from its
 * owner, the viewport.
 */
import { type CellEdit, cellKey, mapExtent } from '@retro32/commands';
import { frameBounds } from '@retro32/runtime';
import type { Pt } from './geometry2d.ts';
import type { PaintOverlay } from './overlay2d.ts';
import {
  type Cell,
  cellAt,
  cellsBox,
  cellsIn,
  changedEdits,
  type EditMap,
  ERASER,
  fillEdits,
  footprint,
  isEraser,
  type MapView,
  MOST_FILLED,
  oneTile,
  rectEdits,
  rectOf,
  type Stamp,
  stampFromMap,
  strokeTo,
  together,
} from './tile-model.ts';
import type { EditorUi } from './ui-state.ts';
import type { Rect } from './view2d.ts';

export interface PainterParts {
  ui: EditorUi;
  /** The map that is painted, as the project has it now. */
  map(): MapView | undefined;
  /** The part of the world in view. */
  inView(): Rect;
  /** Puts tiles into the picture; the project does not change. */
  show(entity: number, edits: readonly CellEdit[]): void;
  /** Changes the project, as one undo step. It is done, or refused, when the promise resolves. */
  commit(entity: number, edits: readonly CellEdit[]): Promise<unknown>;
  /** What the picture shows of the project is out of date. */
  stale(): void;
  /** What is drawn over the picture is out of date. */
  redraw(): void;
  /** Brings a part of the world into view. */
  reveal(box: Rect): void;
  /** Tells a person who does not see the picture. */
  say(text: string): void;
  /** Tells the person why nothing happened. */
  explain(text: string): void;
}

/** How a press differs from the tool that is chosen: the right mouse button and the back of a pen erase, a press with Alt picks. */
export interface PressKind {
  erase?: boolean;
  pick?: boolean;
}

type Does = PaintOverlay['does'];
type Stroke =
  | { kind: 'draw'; stamp: Stamp; first: Cell; last: Cell; edits: EditMap }
  | { kind: 'fill'; edits: EditMap }
  | { kind: 'band'; does: Does; stamp: Stamp; from: Cell; to: Cell; edits: EditMap; tooLarge: boolean; keys: boolean };

const ARROWS: Readonly<Record<string, Cell>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** How far an arrow key goes with Shift held. */
const LEAP = 8;
const same = (a: Cell, b: Cell): boolean => a[0] === b[0] && a[1] === b[1];

export class TilePainter {
  private readonly parts: PainterParts;
  private stroke: Stroke | undefined;
  /** What the picture shows and the project does not have, by cell. */
  private readonly shown: EditMap = new Map();
  /** Strokes that are on their way into the project. */
  private sent: { entity: number; edits: EditMap }[] = [];
  /** The cell the mouse or the keys are on, and which of the two it is. */
  private at: Cell | undefined;
  private keys = false;

  constructor(parts: PainterParts) {
    this.parts = parts;
  }

  /** A stroke, or a rectangle that was begun with the keys, is going on. */
  get busy(): boolean {
    return this.stroke !== undefined;
  }

  // -- the pointer -------------------------------------------------------------------------------------

  press(p: Pt, how: PressKind = {}): void {
    const map = this.parts.map();
    if (!map) return;
    this.keys = false;
    this.begin(map, cellAt(map, p), how);
  }

  drag(p: Pt): void {
    const map = this.parts.map();
    if (map && this.stroke) this.extend(map, cellAt(map, p));
  }

  /** The pointer moves over the map without a button; undefined when it leaves. */
  hover(p: Pt | undefined): void {
    const map = this.parts.map();
    const at = p && map ? cellAt(map, p) : undefined;
    // The mouse that lies still does not take the place of the keys.
    if (at === undefined && this.keys) return;
    if (at && this.at && same(at, this.at) && !this.keys) return;
    if (at === undefined && this.at === undefined) return;
    this.at = at;
    this.keys = false;
    this.parts.redraw();
  }

  /** The pointer was lifted: the stroke goes to the project, or a piece was taken from the map. */
  release(): void {
    const s = this.stroke;
    const map = this.parts.map();
    this.stroke = undefined;
    if (!s || !map) return;
    if (s.kind === 'band' && s.does === 'pick') {
      this.take(map, s);
      return;
    }
    if (s.kind === 'band' && s.tooLarge) this.parts.explain(`One rectangle fills at most ${MOST_FILLED.toLocaleString('en')} cells.`);
    const changed = changedEdits(this.reader(map), s.edits);
    if (changed.length > 0) {
      const one = { entity: map.id, edits: s.edits };
      this.sent.push(one);
      void this.parts.commit(map.id, changed).finally(() => {
        this.sent = this.sent.filter((x) => x !== one);
        this.parts.stale();
      });
    }
    this.sync(map);
    this.parts.redraw();
  }

  /** Drops the stroke that is going on; false when there is none. */
  cancel(): boolean {
    if (!this.stroke) return false;
    this.stroke = undefined;
    const map = this.parts.map();
    if (map) this.sync(map);
    this.parts.redraw();
    return true;
  }

  /** Another map is painted, or none. */
  changed(): void {
    this.stroke = undefined;
    this.at = undefined;
    this.keys = false;
    // The picture of the map that was painted goes back to what the project has.
    if (this.shown.size > 0) this.parts.stale();
  }

  /** The picture was made from the project again: what is not in the project yet has to be put into it once more. */
  reloaded(): void {
    this.shown.clear();
    const map = this.parts.map();
    if (map) this.sync(map);
    else this.stroke = undefined;
  }

  // -- the keyboard -------------------------------------------------------------------------------------

  /** Takes a key when it means something for painting. The arrow keys move over the cells, Enter does what a press does, Delete takes a tile away. */
  key(key: string, shift: boolean): boolean {
    const map = this.parts.map();
    const paint = this.parts.ui.painting.get();
    const arrow = ARROWS[key];
    if (!map || !paint || (!arrow && key !== 'Enter' && key !== 'Delete' && key !== 'Backspace')) return false;
    const s = this.stroke;
    // A stroke with the pointer goes on without the keys.
    if (s && !(s.kind === 'band' && s.keys)) return true;
    const at = this.at;
    if (!at || !this.keys) {
      // The first key shows where the keys are: where the mouse was, or in the middle.
      const view = this.parts.inView();
      this.at = at ?? cellAt(map, { x: (view.minX + view.maxX) / 2, y: (view.minY + view.maxY) / 2 });
      this.keys = true;
      this.parts.redraw();
      this.parts.say(this.describe(map, this.at));
      return true;
    }
    if (arrow) {
      const step = shift ? LEAP : 1;
      const to: Cell = [at[0] + arrow[0] * step, at[1] + arrow[1] * step];
      this.at = to;
      if (s) this.extend(map, to);
      this.parts.reveal(cellsBox(map, [to[0], to[1], 1, 1]));
      this.parts.redraw();
      this.parts.say(s?.kind === 'band' ? this.bandText(s) : this.describe(map, to));
      return true;
    }
    if (s) {
      this.release();
    } else if (key === 'Enter') {
      this.begin(map, at, {}, true);
      // A rectangle needs its other corner, a second press of Enter.
      if (this.stroke?.kind === 'band') {
        this.parts.say('First corner. Go to the other one and press Enter, or Escape to leave it.');
        return true;
      }
      this.release();
    } else {
      this.stroke = { kind: 'draw', stamp: ERASER, first: at, last: at, edits: new Map() };
      this.extend(map, at, true);
      this.release();
    }
    this.parts.say(this.describe(map, at));
    return true;
  }

  // -- what is drawn over the picture ---------------------------------------------------------------------

  overlay(picture: CanvasImageSource | undefined): PaintOverlay | undefined {
    const map = this.parts.map();
    const paint = this.parts.ui.painting.get();
    if (!map || !paint) return undefined;
    const s = this.stroke;
    if (s?.kind === 'band') return { map, cells: rectOf(s.from, s.to), does: s.does, ghost: undefined };
    const { at } = this;
    if (!at || paint.tool === 'hand') return { map, cells: undefined, does: 'paint', ghost: undefined };
    const erases = paint.tool === 'erase' || isEraser(paint.stamp) || (s?.kind === 'draw' && isEraser(s.stamp));
    const does: Does = paint.tool === 'pick' ? 'pick' : erases ? 'erase' : 'paint';
    const wide = paint.tool === 'brush' && !(s?.kind === 'draw' && isEraser(s.stamp));
    const cells = wide ? footprint(paint.stamp, at) : ([at[0], at[1], 1, 1] as const);
    // What a press would put there, before there is a press.
    const piece = wide ? paint.stamp : oneTile(paint.stamp.tiles[0] ?? -1);
    const ghost = picture && !s && does === 'paint' ? { stamp: piece, at: [cells[0], cells[1]] as const, picture } : undefined;
    return { map, cells, does, ghost };
  }

  /** Which cell the pointer is on and what is there, or how large the rectangle is. */
  label(): string {
    const map = this.parts.map();
    const s = this.stroke;
    if (s?.kind === 'band') return this.bandText(s);
    return map && this.at ? `${this.at[0]}, ${this.at[1]}: ${this.tileText(map, this.at)}` : '';
  }

  private bandText(s: Stroke & { kind: 'band' }): string {
    const [, , columns, rows] = rectOf(s.from, s.to);
    return `${columns} × ${rows} cells${s.tooLarge ? ': too many for one go' : ''}`;
  }

  private tileText(map: MapView, [column, row]: Cell): string {
    const tile = this.reader(map)(column, row);
    if (tile < 0) return 'empty';
    return `tile ${tile}${map.sheet && frameBounds(map.sheet, tile) ? ', solid' : ''}`;
  }

  private describe(map: MapView, at: Cell): string {
    return `Column ${at[0]}, row ${at[1]}: ${this.tileText(map, at)}.`;
  }

  // -- strokes ----------------------------------------------------------------------------------------------

  private begin(map: MapView, cell: Cell, how: PressKind, keys = false): void {
    const paint = this.parts.ui.painting.get();
    if (!paint || paint.tool === 'hand') return;
    const tool = how.pick ? 'pick' : paint.tool;
    const stamp = how.erase || tool === 'erase' ? ERASER : paint.stamp;
    if (tool === 'rect' || tool === 'pick') {
      const does: Does = tool === 'pick' ? 'pick' : isEraser(stamp) ? 'erase' : 'paint';
      this.stroke = { kind: 'band', does, stamp, from: cell, to: cell, edits: new Map(), tooLarge: false, keys };
    } else if (tool === 'fill') {
      const bounds = together(cellsIn(map, this.parts.inView()), mapExtent(map.chunks));
      const edits = fillEdits(stamp, this.reader(map), cell, bounds);
      if (!edits)
        this.parts.explain(`That is more than ${MOST_FILLED.toLocaleString('en')} cells, which is too much for one go. Zoom in, or close the area first.`);
      this.stroke = { kind: 'fill', edits: edits ?? new Map() };
    } else {
      this.stroke = { kind: 'draw', stamp, first: cell, last: cell, edits: new Map() };
    }
    this.extend(map, cell, true);
  }

  private extend(map: MapView, cell: Cell, first = false): void {
    const s = this.stroke;
    if (!s) return;
    this.at = cell;
    if (s.kind === 'draw') {
      if (!first && same(cell, s.last)) return;
      strokeTo(s.edits, s.stamp, s.first, s.last, cell);
      s.last = cell;
    } else if (s.kind === 'band') {
      if (!first && same(cell, s.to)) return;
      s.to = cell;
      if (s.does !== 'pick') {
        const rect = rectOf(s.from, s.to);
        s.tooLarge = rect[2] * rect[3] > MOST_FILLED;
        s.edits = s.tooLarge ? new Map() : rectEdits(s.stamp, rect);
      }
    }
    this.sync(map);
    this.parts.redraw();
  }

  /** Paints on with what the map has: one tile, or a rectangle of them. */
  private take(map: MapView, s: Stroke & { kind: 'band' }): void {
    const { ui } = this.parts;
    const stamp = stampFromMap(this.reader(map), rectOf(s.from, s.to));
    ui.setPaint({ stamp, tool: ui.drawingTool });
    this.parts.redraw();
  }

  /** The map with the strokes that are on their way. */
  private reader(map: MapView): MapView['get'] {
    const sent = this.sent.filter((x) => x.entity === map.id);
    if (sent.length === 0) return map.get;
    return (column, row) => {
      const key = cellKey(column, row);
      for (let i = sent.length - 1; i >= 0; i--) {
        const edit = sent[i]?.edits.get(key);
        if (edit) return edit[2];
      }
      return map.get(column, row);
    };
  }

  /** Makes the picture show the project with the strokes that are not in it yet. */
  private sync(map: MapView): void {
    const layers = [...this.sent.filter((x) => x.entity === map.id).map((x) => x.edits), ...(this.stroke ? [this.stroke] : []).map((s) => s.edits)];
    const wanted: ReadonlyMap<number, CellEdit> = layers.length === 1 ? (layers[0] as EditMap) : new Map(layers.flatMap((l) => [...l]));
    const out: CellEdit[] = [];
    for (const [key, [column, row]] of this.shown) {
      if (wanted.has(key)) continue;
      out.push([column, row, map.get(column, row)]);
      this.shown.delete(key);
    }
    for (const [key, edit] of wanted) {
      if (this.shown.get(key)?.[2] === edit[2]) continue;
      out.push(edit);
      this.shown.set(key, edit);
    }
    if (out.length > 0) this.parts.show(map.id, out);
  }
}
