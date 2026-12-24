/**
 * What the person paints a tile map with: the strip of painting tools over the scene, and under it the layers of the level and the tiles of the sheet.
 * It loads when somebody first paints. The painting itself is in `tile-painter.ts`.
 */
import type { CellRect } from '@retro32/commands';
import type { ImageData8 } from '@retro32/renderer/resources';
import { frameBounds, frameCount, frameRect, type Sheet } from '@retro32/runtime';
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { surfaceOf } from './asset-preview.ts';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconBrush, IconCut, IconEraser, IconFill, IconHand, IconLayers, IconPick, IconRectangle } from './icons.tsx';
import { imageOfSource } from './pictures.ts';
import { type AssetView, assetsOf, entityOf, sceneOf } from './project-view.ts';
import {
  type Cell,
  ERASER,
  isEraser,
  type LayerPlace,
  mapEntities,
  type Painting,
  type PaintTool,
  paletteOf,
  placeInPalette,
  type Stamp,
  solidity,
  solidSteps,
  stampFromPalette,
  tilesOf,
} from './tile-model.ts';
import { INK, sheer } from './ui/ink.ts';
import { useDismiss } from './ui/menu.tsx';
import type { EditorUi } from './ui-state.ts';
import { useStore } from './use-store.ts';

const TOOLS: { id: PaintTool; label: string; key: string; hint: string; Icon: () => JSX.Element }[] = [
  { id: 'brush', label: 'Brush', key: 'B', hint: 'Paints where you press and drag', Icon: IconBrush },
  { id: 'rect', label: 'Rectangle', key: 'R', hint: 'Fills the rectangle that you drag', Icon: IconRectangle },
  { id: 'fill', label: 'Fill', key: 'G', hint: 'Fills everything that is connected and alike', Icon: IconFill },
  { id: 'erase', label: 'Eraser', key: 'E', hint: 'Takes tiles away (so does the right mouse button)', Icon: IconEraser },
  { id: 'pick', label: 'Pick', key: 'I', hint: 'Takes a tile from the level, or a piece that you drag over', Icon: IconPick },
  { id: 'hand', label: 'Hand', key: 'H', hint: 'Moves the view (so do two fingers)', Icon: IconHand },
];

export function PaintTools(p: { ui: EditorUi; painting: Painting; refocus(): void; children: ComponentChildren }) {
  const { ui, painting } = p;
  return (
    <div class="vp-bar" role="toolbar" aria-label="Painting tools">
      {TOOLS.map(({ id, label, key, hint, Icon }) => (
        <button
          key={id}
          type="button"
          class="icon"
          aria-pressed={painting.tool === id}
          aria-label={label}
          aria-keyshortcuts={key}
          title={`${label} (${key}): ${hint}`}
          onClick={(e) => {
            ui.setPaint({ tool: id });
            if (e.detail > 0) p.refocus();
          }}
        >
          <Icon />
        </button>
      ))}
      <span class="grow" />
      {p.children}
      <button type="button" class="primary vp-done" onClick={() => ui.paint(undefined)}>
        Done
      </button>
    </div>
  );
}

const NEW_LAYERS: { where: LayerPlace; label: string; blurb: string }[] = [
  { where: 'over', label: 'New layer on top', blurb: 'Over this one and still behind the characters: flowers, cracks, signs.' },
  { where: 'behind', label: 'New layer behind', blurb: 'What shows where this one is empty: walls, hills.' },
  { where: 'front', label: 'New layer in front', blurb: 'Covers the characters: tall grass, pillars.' },
];

interface PanelProps {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  painting: Painting;
  refocus(): void;
}

export function TilePanel({ host, ui, edits, painting, refocus }: PanelProps) {
  useStore(host.state);
  const project = host.project;
  const scene = sceneOf(project, ui.scene);
  const entity = entityOf(scene, painting.entity);
  const map = entity?.components.Tilemap2D as { atlas?: string; solid?: boolean; visible?: boolean } | undefined;
  const sheets = assetsOf(project, 'atlas');
  const sheet = sheets.find((s) => s.id === map?.atlas);
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), box);
  const all = useMemo(() => (sheet ? paletteHeight(sheet) : 0), [sheet]);
  if (!entity || !map || !sheet) return null;
  const image = imageOfSource(sheet.source, host.files);
  const tiles = tilesOf(painting.stamp);
  const solid = solidity(sheet, tiles);
  const choose = (stamp: Stamp): void => ui.setPaint({ stamp, tool: painting.tool === 'erase' || painting.tool === 'pick' ? ui.drawingTool : painting.tool });
  const change = (value: { solid?: boolean; visible?: boolean }): void => {
    setMenu(false);
    void edits.setComponent(entity.id, 'Tilemap2D', value);
  };
  return (
    <section class="tiles" aria-label="Tiles" style={{ '--all': `${all}px` }}>
      <div class="tiles-head">
        <label class="sr-only" for="tiles-layer">
          Layer
        </label>
        <select id="tiles-layer" title="The tile map that you paint" value={String(entity.id)} onChange={(e) => ui.select(Number(e.currentTarget.value))}>
          {mapEntities(scene).map((m) => (
            <option key={m.id} value={String(m.id)}>
              {m.name}
            </option>
          ))}
        </select>
        <div class="vp-view" ref={box}>
          <button type="button" class="icon" aria-label="Layers" title="Layers" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <IconLayers />
          </button>
          {menu ? (
            <ul class="menu vp-menu tiles-menu" aria-label="Layers">
              {NEW_LAYERS.map(({ where, label, blurb }) => (
                <li key={where}>
                  <button
                    type="button"
                    class="choice"
                    onClick={() => {
                      setMenu(false);
                      void edits.newLayer(entity.id, where);
                    }}
                  >
                    <strong>{label}</strong>
                    <span class="muted">{blurb}</span>
                  </button>
                </li>
              ))}
              <li>
                <button type="button" class="choice" aria-pressed={map.solid !== false} onClick={() => change({ solid: map.solid === false })}>
                  Solid tiles stop characters
                </button>
              </li>
              <li>
                <button type="button" class="choice" aria-pressed={map.visible !== false} onClick={() => change({ visible: map.visible === false })}>
                  Show this layer
                </button>
              </li>
            </ul>
          ) : null}
        </div>
        <label class="sr-only" for="tiles-sheet">
          Sheet
        </label>
        <select
          id="tiles-sheet"
          title="The sheet that the tiles come from"
          value={sheet.id}
          onChange={async (e) => {
            const select = e.currentTarget;
            // A map with tiles that the other sheet does not have keeps its own; the message says so.
            if (!(await edits.setComponent(entity.id, 'Tilemap2D', { atlas: select.value }))) select.value = sheet.id;
          }}
        >
          {sheets.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id}
            </option>
          ))}
        </select>
        <button type="button" class="icon" aria-label="Edit the sheet" title="Cut the sheet into tiles" onClick={() => ui.openSheet(sheet.id)}>
          <IconCut />
        </button>
      </div>
      <Palette key={sheet.id} sheet={sheet} image={image} stamp={painting.stamp} onChoose={choose} onEnter={refocus} />
      <div class="tiles-foot">
        <button type="button" aria-pressed={isEraser(painting.stamp)} title="Paints with nothing: tiles are taken away" onClick={() => choose(ERASER)}>
          Empty
        </button>
        <button
          type="button"
          aria-pressed={solid === 'all' ? true : solid === 'some' ? 'mixed' : false}
          disabled={tiles.length === 0}
          title="Characters cannot go through these tiles"
          onClick={() => void edits.sheetSteps(solidSteps(sheet.id, sheet, tiles, solid !== 'all'))}
        >
          Solid
        </button>
        <span class="muted tiles-what">{describe(painting.stamp, map.solid !== false)}</span>
        <CellUnderPointer ui={ui} />
      </div>
    </section>
  );
}

/** Which cell of the map the pointer is on: what scripts call it, too. */
function CellUnderPointer({ ui }: { ui: EditorUi }) {
  return <span class="muted tiles-cell">{useStore(ui.cell)}</span>;
}

function describe(s: Stamp, blocks: boolean): string {
  const what = isEraser(s) ? 'Takes tiles away.' : s.tiles.length === 1 ? `Tile ${s.tiles[0]}.` : `${s.columns} × ${s.rows} tiles.`;
  return blocks ? what : `${what} This layer stops nobody.`;
}

// -- the tiles -----------------------------------------------------------------------------------------------

/** How large a tile is shown, about, and the gap between two (CSS pixels). */
const SHOWN = 40;
const GAP = 2;
/** How long a finger has to rest before a drag takes several tiles instead of scrolling. */
const HOLD_MS = 320;

/** The size of a place in the palette, and how much a pixel of the sheet is enlarged. */
function scaleOf(sheet: Sheet, ratio: number): { scale: number; w: number; h: number } {
  let [w, h] = [1, 1];
  for (let i = 0; i < Math.min(frameCount(sheet), 256); i++) {
    const [, , fw, fh] = frameRect(sheet, i);
    w = Math.max(w, fw);
    h = Math.max(h, fh);
  }
  // A whole number of device pixels for a pixel of the picture keeps it even; a large tile is made smaller.
  const wish = (SHOWN * ratio) / Math.max(w, h);
  const scale = (wish >= 1 ? Math.round(wish) : wish) / ratio;
  return { scale, w: w * scale, h: h * scale };
}

const pixelRatio = (): number => Math.min(3, Math.max(1, window.devicePixelRatio || 1));

/** How high all the tiles of a sheet are together, with the lines around them (CSS pixels). */
const paletteHeight = (sheet: Sheet): number => paletteOf(sheet).rows * (scaleOf(sheet, pixelRatio()).h + GAP) + GAP + 2;

function Palette(p: { sheet: AssetView; image: ImageData8 | undefined; stamp: Stamp; onChoose(s: Stamp): void; onEnter(): void }) {
  const { sheet, image, stamp } = p;
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useMemo(() => paletteOf(sheet), [sheet]);
  const ratio = pixelRatio();
  const size = useMemo(() => scaleOf(sheet, ratio), [sheet, ratio]);
  const place = placeInPalette(layout, stamp);
  const drag = useRef<{ from: Cell; to: Cell } | undefined>(undefined);
  const [dragged, setDragged] = useState<CellRect | undefined>(undefined);
  const [w, h] = [size.w + GAP, size.h + GAP];

  const draw = (): void => {
    const c = canvas.current;
    const s = scroller.current;
    const ctx = c?.getContext('2d');
    if (!c || !s || !ctx) return;
    const [cw, ch] = [s.clientWidth, s.clientHeight];
    c.width = Math.max(1, Math.round(cw * ratio));
    c.height = Math.max(1, Math.round(ch * ratio));
    c.style.width = `${cw}px`;
    c.style.height = `${ch}px`;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.translate(-s.scrollLeft, -s.scrollTop);
    ctx.imageSmoothingEnabled = false;
    const picture = image && surfaceOf(image);
    const last = Math.min(layout.rows, Math.ceil((s.scrollTop + ch) / h));
    for (let r = Math.max(0, Math.floor(s.scrollTop / h)); r < last; r++) {
      for (let col = 0; col < layout.columns; col++) {
        const i = r * layout.columns + col;
        if (i >= layout.count) break;
        const [x, y] = [GAP + col * w, GAP + r * h];
        const [fx, fy, fw, fh] = frameRect(sheet, i);
        ctx.fillStyle = INK.field;
        ctx.fillRect(x, y, size.w, size.h);
        if (picture) ctx.drawImage(picture, fx, fy, fw, fh, x, y, fw * size.scale, fh * size.scale);
        const b = frameBounds(sheet, i);
        if (b) {
          // Solid tiles have a corner in the colour of collision shapes.
          ctx.fillStyle = INK.good;
          ctx.beginPath();
          ctx.moveTo(x + size.w, y + size.h - 9);
          ctx.lineTo(x + size.w, y + size.h);
          ctx.lineTo(x + size.w - 9, y + size.h);
          ctx.fill();
        }
      }
    }
    const shown = dragged ?? place;
    if (shown) {
      const box = [GAP + shown[0] * w - 1, GAP + shown[1] * h - 1, shown[2] * w - GAP + 2, shown[3] * h - GAP + 2] as const;
      ctx.lineWidth = 5;
      ctx.strokeStyle = sheer(INK.stage, 0.85);
      ctx.strokeRect(...box);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = INK.look;
      ctx.strokeRect(...box);
    }
    c.dataset.drawn = picture ? 'yes' : 'no';
  };
  const redraw = useRef(draw);
  redraw.current = draw;
  useEffect(() => draw());
  useEffect(() => {
    if (!scroller.current) return;
    const o = new ResizeObserver(() => redraw.current());
    o.observe(scroller.current);
    return () => o.disconnect();
  }, []);

  // A piece that was taken from the level, or chosen with the keys, comes into view.
  const at = place?.join();
  useEffect(() => {
    const s = scroller.current;
    if (!s || !place) return;
    const into = (from: number, length: number, now: number, room: number): number =>
      from < now ? from : from + length > now + room ? from + Math.min(length, room) - room : now;
    s.scrollLeft = into(place[0] * w, w + GAP, s.scrollLeft, s.clientWidth);
    s.scrollTop = into(place[1] * h, h + GAP, s.scrollTop, s.clientHeight);
  }, [at]);

  const choose = (from: Cell, to: Cell): void => p.onChoose(stampFromPalette(layout, from, to));
  usePaletteDrag(scroller, (x, y) => [Math.floor((x - GAP / 2) / w), Math.floor((y - GAP / 2) / h)], {
    show: (from, to) => {
      drag.current = { from, to };
      const s = stampFromPalette(layout, from, to);
      const first = placeInPalette(layout, s);
      setDragged(first);
    },
    done: (from, to) => {
      drag.current = undefined;
      setDragged(undefined);
      // Beside the tiles there is nothing to take.
      if (from[0] < layout.columns && from[1] < layout.rows && from[1] * layout.columns + from[0] < layout.count) choose(from, to);
    },
    stop: () => {
      drag.current = undefined;
      setDragged(undefined);
    },
  });

  // With the keys: the arrows go from tile to tile, with Shift they take several.
  const corner = useRef<{ from: Cell; to: Cell } | undefined>(undefined);
  const onKey = (e: KeyboardEvent): void => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'Enter') {
      e.preventDefault();
      p.onEnter();
      return;
    }
    if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    const known = corner.current;
    const now: Cell = place ? [place[0], place[1]] : [0, 0];
    const cur = known && place && stampFromPalette(layout, known.from, known.to).tiles.join() === stamp.tiles.join() ? known : { from: now, to: now };
    const to: Cell = [
      Math.max(0, Math.min(layout.columns - 1, cur.to[0] + (step[0] ?? 0))),
      Math.max(0, Math.min(layout.rows - 1, cur.to[1] + (step[1] ?? 0))),
    ];
    if (to[1] * layout.columns + to[0] >= layout.count) return;
    corner.current = e.shiftKey ? { from: cur.from, to } : { from: to, to };
    choose(corner.current.from, corner.current.to);
  };
  const width = layout.columns * w + GAP;
  const height = layout.rows * h + GAP;
  const chosen = isEraser(stamp)
    ? 'nothing chosen'
    : stamp.tiles.length === 1
      ? `tile ${stamp.tiles[0]} chosen`
      : `${stamp.columns} by ${stamp.rows} tiles chosen`;
  const label = `${layout.count} tiles, ${chosen}. Arrow keys choose, with Shift several; Enter goes to the scene.`;
  return (
    <div class="tiles-frame" title="Press a tile to paint with it, or drag over several (with a finger: hold, then drag)">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a drawing surface that handles its own keys is what role="application" is for */}
      <div class="tiles-scroll" ref={scroller} tabIndex={0} role="application" aria-label={label} onScroll={() => draw()} onKeyDown={onKey}>
        <div class="tiles-room" style={{ width: `${width}px`, height: `${height}px` }}>
          <canvas ref={canvas} class="tiles-canvas" data-cell={`${w},${h}`} />
        </div>
      </div>
      {image ? null : <p class="muted sheet-none">This picture cannot be shown.</p>}
    </div>
  );
}

/** Choosing tiles with a mouse, a pen or a finger. A finger scrolls; when it rests first, it takes tiles like a mouse does. */
function usePaletteDrag(
  scroller: { current: HTMLDivElement | null },
  cellOf: (x: number, y: number) => Cell,
  on: { show(from: Cell, to: Cell): void; done(from: Cell, to: Cell): void; stop(): void },
): void {
  const now = useRef({ cellOf, on });
  now.current = { cellOf, on };
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const abort = new AbortController();
    const o = { signal: abort.signal };
    let going: { id: number; from: Cell; to: Cell; takes: boolean } | undefined;
    let timer = 0;
    const cell = (e: PointerEvent): Cell => {
      const r = el.getBoundingClientRect();
      return now.current.cellOf(e.clientX - r.left + el.scrollLeft, e.clientY - r.top + el.scrollTop);
    };
    const stop = (): void => {
      clearTimeout(timer);
      if (going) now.current.on.stop();
      going = undefined;
    };
    el.addEventListener(
      'pointerdown',
      (e) => {
        if (going) {
          stop();
          return;
        }
        // A press on the scroll bar is not a press on a tile.
        const r = el.getBoundingClientRect();
        if (e.button !== 0 || e.clientX - r.left >= el.clientWidth || e.clientY - r.top >= el.clientHeight) return;
        const from = cell(e);
        going = { id: e.pointerId, from, to: from, takes: e.pointerType !== 'touch' };
        if (going.takes) {
          el.setPointerCapture(e.pointerId);
          now.current.on.show(from, from);
          return;
        }
        timer = window.setTimeout(() => {
          if (!going) return;
          going.takes = true;
          now.current.on.show(going.from, going.to);
        }, HOLD_MS);
      },
      o,
    );
    el.addEventListener(
      'pointermove',
      (e) => {
        if (!going?.takes || e.pointerId !== going.id) return;
        going.to = cell(e);
        now.current.on.show(going.from, going.to);
      },
      o,
    );
    el.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId !== going?.id) return;
        clearTimeout(timer);
        const { from, to } = going;
        going = undefined;
        now.current.on.done(from, to);
      },
      o,
    );
    // The browser takes the finger over when it begins to scroll.
    el.addEventListener('pointercancel', stop, o);
    el.addEventListener('touchmove', (e) => going?.takes && e.cancelable && e.preventDefault(), { ...o, passive: false });
    el.addEventListener('contextmenu', (e) => e.preventDefault(), o);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, []);
}
