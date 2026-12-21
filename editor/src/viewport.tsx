/**
 * The 2D viewport as the person sees it: a strip of tools and the picture. The behaviour is in `viewport-controller.ts`,
 * which carries the renderer and the core, so it is loaded when a scene is first shown and not with the first screen.
 */
import type { ComponentChildren, JSX, TargetedMouseEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import type { Tool } from './geometry2d.ts';
import type { EditorHost } from './host.ts';
import { IconDown, IconGrid, IconHand, IconMagnet, IconMove, IconRotate, IconScale } from './icons.tsx';
import { Store } from './store.ts';
import { messageOf } from './toasts.ts';
import type { EditorUi } from './ui-state.ts';
import { useStore } from './use-store.ts';
import { percent } from './view2d.ts';
import type { ViewportController, ViewportState } from './viewport-controller.ts';

const IDLE = new Store<ViewportState>({ tool: 'move', grid: true, snap: false, colliders: false, zoom: 1, step: 16, note: undefined, ready: false });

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

  const note = failure ?? state.note;
  return (
    <div class="vp">
      <Tools controller={controller} state={state} lead={lead} refocus={() => area.current?.focus({ preventScroll: true })} />
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a drawing surface that handles its own keys is what role="application" is for; every action also has a button or a field */}
      <div class="vp-area" ref={area} tabIndex={0} role="application" aria-label="Scene view" aria-describedby="vp-help">
        <canvas ref={picture} class="vp-picture" />
        <canvas ref={overlay} class="vp-overlay" />
        {!state.ready && !failure ? <p class="vp-loading muted">Loading the scene view…</p> : null}
        {note ? (
          <output class="vp-note warn">{note}</output>
        ) : hybrid ? (
          <output class="vp-note muted">This is the 2D part of the scene: its sprites. Switch to 3D to see and change the rest.</output>
        ) : null}
      </div>
      <p id="vp-help" class="sr-only">
        Scene view. Arrow keys move the selected entity, or the view when nothing is selected. Plus and minus zoom, zero shows the real size, Home shows the
        game view, F frames the selection. V, R, S and H choose the move, rotate, scale and hand tools. Escape cancels a drag, then clears the selection.
      </p>
    </div>
  );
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

function Tools({
  controller,
  state,
  lead,
  refocus,
}: {
  controller: ViewportController | undefined;
  state: ViewportState;
  lead: ComponentChildren;
  refocus(): void;
}) {
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), box);
  const off = controller === undefined;
  /** What a button does; after a press with a pointer the keys go to the viewport (a press with the keyboard leaves the focus where the person put it). */
  const act =
    (action: (c: ViewportController) => void, keepMenu = false) =>
    (e: TargetedMouseEvent<HTMLButtonElement>) => {
      if (!keepMenu) setMenu(false);
      if (controller) action(controller);
      if (e.detail > 0) refocus();
    };
  const run = act;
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
      <span class="vp-sep" aria-hidden="true" />
      <button type="button" class="icon" aria-pressed={state.grid} aria-label="Grid" title="Show the grid" disabled={off} onClick={act((c) => c.toggleGrid())}>
        <IconGrid />
      </button>
      <button
        type="button"
        class="icon"
        aria-pressed={state.snap}
        aria-label="Snap to the grid"
        title={`Snap to the grid: steps of ${state.step}, turns of 15°, scales of 0.25`}
        disabled={off}
        onClick={act((c) => c.toggleSnap())}
      >
        <IconMagnet />
      </button>
      <span class="grow" />
      <div class="vp-view" ref={box}>
        <button
          type="button"
          class="vp-zoom"
          aria-expanded={menu}
          aria-label={`View, zoom ${percent(state.zoom)}`}
          disabled={off}
          onClick={() => setMenu(!menu)}
        >
          <span aria-hidden="true">{percent(state.zoom)}</span>
          <IconDown />
        </button>
        {menu ? (
          <ul class="menu vp-menu" aria-label="View">
            <li>
              <button type="button" class="choice" onClick={run((c) => c.zoomStep(1))}>
                Zoom in
              </button>
            </li>
            <li>
              <button type="button" class="choice" onClick={run((c) => c.zoomStep(-1))}>
                Zoom out
              </button>
            </li>
            <li>
              <button type="button" class="choice" onClick={run((c) => c.zoomTo(1))}>
                Real size (100%)
              </button>
            </li>
            <li>
              <button type="button" class="choice" onClick={run((c) => c.gameView())}>
                Game view
              </button>
            </li>
            <li>
              <button type="button" class="choice" onClick={run((c) => c.fitAll())}>
                Fit everything
              </button>
            </li>
            <li>
              <button type="button" class="choice" onClick={run((c) => c.frameSelection())}>
                Frame the selection
              </button>
            </li>
            <li>
              <button type="button" class="choice" aria-pressed={state.colliders} onClick={run((c) => c.toggleColliders())}>
                Show collision shapes
              </button>
            </li>
          </ul>
        ) : null}
      </div>
    </div>
  );
}
