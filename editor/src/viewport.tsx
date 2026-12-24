/**
 * The 2D viewport as the person sees it: a strip of tools and the picture. The behaviour is in `viewport-controller.ts`,
 * which carries the renderer and the core, so it is loaded when a scene is first shown and not with the first screen.
 */
import type { ComponentChildren, JSX, TargetedMouseEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import type { Tool } from './geometry2d.ts';
import type { EditorHost } from './host.ts';
import { IconDown, IconGrid, IconHand, IconMagnet, IconMove, IconRotate, IconScale, IconTiles } from './icons.tsx';
import { Store } from './store.ts';
import type * as TilePanels from './tile-panel.tsx';
import { messageOf, toast } from './toasts.ts';
import type { EditorUi, Selection } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';
import { percent } from './view2d.ts';
import type { ViewportController } from './viewport-controller.ts';
import { VIEWPORT_START, type ViewportState } from './viewport-state.ts';

const IDLE = new Store<ViewportState>(VIEWPORT_START);

const TOOLS: { id: Tool; label: string; key: string; Icon: () => JSX.Element }[] = [
  { id: 'move', label: 'Move', key: 'V', Icon: IconMove },
  { id: 'rotate', label: 'Rotate', key: 'R', Icon: IconRotate },
  { id: 'scale', label: 'Scale', key: 'S', Icon: IconScale },
  { id: 'pan', label: 'Hand', key: 'H', Icon: IconHand },
];

export interface ViewportProps {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  /** What goes at the start of the strip of tools (a hybrid project's switch between its 2D and 3D views). */
  lead?: ComponentChildren;
}

export function Viewport({ host, ui, edits, lead }: ViewportProps) {
  const area = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [controller, setController] = useState<ViewportController | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const state = useStore(controller?.state ?? IDLE);
  const hybrid = host.project.kind === 'hybrid';

  useEffect(() => {
    const a = area.current;
    const p = picture.current;
    const o = overlay.current;
    if (!a || !p || !o) return;
    let live = true;
    let made: ViewportController | undefined;
    import('./viewport-controller.ts')
      .then(({ ViewportController: Controller }) =>
        Controller.start({ host, ui, edits, area: a, picture: p, overlay: o, wasmUrl: new URL('retro32_ffi.wasm', document.baseURI).href }),
      )
      .then((c) => {
        if (live) {
          made = c;
          setController(c);
        } else {
          c.dispose();
        }
      })
      .catch((e: unknown) => {
        if (live) setFailure(`The scene view could not start: ${messageOf(e)}`);
      });
    return () => {
      live = false;
      made?.dispose();
      setController(undefined);
    };
  }, [host, ui, edits]);

  const painting = useStore(ui.painting);
  const panels = useTilePanels(painting !== undefined, ui);
  const paints = painting !== undefined && panels !== undefined;
  const refocus = (): void => area.current?.focus({ preventScroll: true });
  const idle = useSelected(ui.selection, isNothing);
  const zoom = <ViewMenu controller={controller} state={state} refocus={refocus} />;
  const note = failure ?? state.note ?? (state.crowded ? 'More tiles are in view than one picture can hold. Zoom in to see all of them.' : undefined);
  return (
    <div class={`vp${paints ? ' painting' : ''}`}>
      {paints ? (
        <panels.PaintTools ui={ui} painting={painting} refocus={refocus}>
          {zoom}
        </panels.PaintTools>
      ) : (
        <Tools controller={controller} state={state} lead={lead} refocus={refocus} onTiles={() => void edits.startPainting()}>
          {zoom}
        </Tools>
      )}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a drawing surface that handles its own keys is what role="application" is for; every action also has a button or a field */}
      <div class="vp-area" ref={area} tabIndex={0} role="application" aria-label="Scene view" aria-describedby="vp-help">
        <canvas ref={picture} class="vp-picture" />
        <canvas ref={overlay} class="vp-overlay" />
        {!state.ready && !failure ? <p class="vp-loading muted">Loading the scene view…</p> : null}
        {note ? (
          <output class="vp-note warn">{note}</output>
        ) : hybrid && idle ? (
          <output class="vp-note muted">This is the 2D part of the scene: its sprites. Switch to 3D to see and change the rest.</output>
        ) : null}
        <output class="sr-only">{painting ? state.said : ''}</output>
      </div>
      {paints ? <panels.TilePanel host={host} ui={ui} edits={edits} painting={painting} refocus={refocus} /> : null}
      <p id="vp-help" class="sr-only">
        {painting
          ? `Painting tiles. Arrow keys go from cell to cell, Enter paints, Delete takes a tile away. B, R, G, E, I and H choose the brush, the rectangle, the
             bucket, the eraser, the picker and the hand. Plus and minus zoom. Escape ends the painting.`
          : `Scene view. Arrow keys move the selected entity, or the view when nothing is selected. Plus and minus zoom, zero shows the real size, Home shows the
             game view, F frames the selection. V, R, S and H choose the move, rotate, scale and hand tools, T paints tiles. Escape cancels a drag, then clears
             the selection.`}
      </p>
    </div>
  );
}

/** The tools and the tiles for painting: a part of the page that loads when it is first needed. */
function useTilePanels(wanted: boolean, ui: EditorUi): typeof TilePanels | undefined {
  const [panels, setPanels] = useState<typeof TilePanels | undefined>(undefined);
  useEffect(() => {
    if (!wanted || panels) return;
    let live = true;
    import('./tile-panel.tsx').then(
      (m) => live && setPanels(m),
      (e) => {
        toast('error', `Could not load the tile tools: ${messageOf(e)}`);
        ui.paint(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [wanted, panels, ui]);
  return panels;
}

/** Closes a menu when something else is pressed or Escape is. */
export function useDismiss(open: boolean, close: () => void, within: { current: HTMLElement | null }): void {
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (!within.current?.contains(e.target as Node)) close();
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', esc);
    };
  }, [open, close, within]);
}

const isNothing = (s: Selection): boolean => s.entity === undefined;

function Tools({
  controller,
  state,
  lead,
  refocus,
  onTiles,
  children,
}: {
  controller: ViewportController | undefined;
  state: ViewportState;
  lead: ComponentChildren;
  refocus(): void;
  onTiles(): void;
  children: ComponentChildren;
}) {
  const off = controller === undefined;
  /** What a button does; after a press with a pointer the keys go to the viewport (a press with the keyboard leaves the focus where the person put it). */
  const act = (action: (c: ViewportController) => void) => (e: TargetedMouseEvent<HTMLButtonElement>) => {
    if (controller) action(controller);
    if (e.detail > 0) refocus();
  };
  return (
    <div class="vp-bar" role="toolbar" aria-label="Scene tools">
      {lead}
      {TOOLS.map(({ id, label, key, Icon }) => (
        <button
          key={id}
          type="button"
          class="icon"
          aria-pressed={state.tool === id}
          aria-label={label}
          aria-keyshortcuts={key}
          title={`${label} (${key})`}
          disabled={off}
          onClick={act((c) => c.setTool(id))}
        >
          <Icon />
        </button>
      ))}
      <button type="button" class="icon" aria-label="Paint tiles" aria-keyshortcuts="T" title="Paint tiles (T)" disabled={off} onClick={act(onTiles)}>
        <IconTiles />
      </button>
      <span class="vp-sep roomy" aria-hidden="true" />
      <button
        type="button"
        class="icon roomy"
        aria-pressed={state.grid}
        aria-label="Grid"
        title="Show the grid"
        disabled={off}
        onClick={act((c) => c.toggleGrid())}
      >
        <IconGrid />
      </button>
      <button
        type="button"
        class="icon roomy"
        aria-pressed={state.snap}
        aria-label="Snap to the grid"
        title={`Snap to the grid: steps of ${state.step}, turns of 15°, scales of 0.25`}
        disabled={off}
        onClick={act((c) => c.toggleSnap())}
      >
        <IconMagnet />
      </button>
      <span class="grow" />
      {children}
    </div>
  );
}

/** The zoom, and what the view can show. */
function ViewMenu({ controller, state, refocus }: { controller: ViewportController | undefined; state: ViewportState; refocus(): void }) {
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), box);
  const entries: { label: string; run(c: ViewportController): void; pressed?: boolean; narrow?: boolean }[] = [
    { label: 'Zoom in', run: (c) => c.zoomStep(1) },
    { label: 'Zoom out', run: (c) => c.zoomStep(-1) },
    { label: 'Real size (100%)', run: (c) => c.zoomTo(1) },
    { label: 'Game view', run: (c) => c.gameView() },
    { label: 'Fit everything', run: (c) => c.fitAll() },
    { label: 'Frame the selection', run: (c) => c.frameSelection() },
    { label: 'Show collision shapes', run: (c) => c.toggleColliders(), pressed: state.colliders },
    // On a narrow screen these two are here and not in the strip.
    { label: 'Show the grid', run: (c) => c.toggleGrid(), pressed: state.grid, narrow: true },
    { label: 'Snap to the grid', run: (c) => c.toggleSnap(), pressed: state.snap, narrow: true },
  ];
  return (
    <div class="vp-view" ref={box}>
      <button
        type="button"
        class="vp-zoom"
        aria-expanded={menu}
        aria-label={`View, zoom ${percent(state.zoom)}`}
        disabled={controller === undefined}
        onClick={() => setMenu(!menu)}
      >
        <span aria-hidden="true">{percent(state.zoom)}</span>
        <IconDown />
      </button>
      {menu ? (
        <ul class="menu vp-menu" aria-label="View">
          {entries.map(({ label, run, pressed, narrow }) => (
            <li key={label} class={narrow ? 'narrow-only' : undefined}>
              <button
                type="button"
                class="choice"
                aria-pressed={pressed}
                onClick={(e) => {
                  setMenu(false);
                  if (controller) run(controller);
                  if (e.detail > 0) refocus();
                }}
              >
                {label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
