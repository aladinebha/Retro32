/**
 * The 3D viewport as the person sees it: a strip of tools and the picture. The behaviour is in `viewport3d-controller.ts`, which
 * carries the renderer and the core, so it is loaded when a 3D scene is first shown and not with the first screen.
 */
import type { ComponentChildren, JSX, TargetedMouseEvent } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import type { Tool3 } from './gizmo3d.ts';
import type { EditorHost } from './host.ts';
import { IconDown, IconGrid, IconHand, IconMagnet, IconMove, IconRotate, IconScale } from './icons.tsx';
import { Store } from './store.ts';
import type { Timeline } from './timeline.tsx';
import { messageOf, toast } from './toasts.ts';
import { useDismiss } from './ui/menu.tsx';
import type { EditorUi, Posing, Selection } from './ui-state.ts';
import { useSelected, useStore } from './use-store.ts';
import type { Viewport3Controller, Viewport3State } from './viewport3d-controller.ts';

const IDLE = new Store<Viewport3State>({ tool: 'move', grid: true, snap: false, colliders: false, look: true, step: 1, note: undefined, ready: false });

const TOOLS: { id: Tool3; label: string; key: string; Icon: () => JSX.Element }[] = [
  { id: 'move', label: 'Move', key: 'V', Icon: IconMove },
  { id: 'rotate', label: 'Rotate', key: 'R', Icon: IconRotate },
  { id: 'scale', label: 'Scale', key: 'S', Icon: IconScale },
  { id: 'pan', label: 'Hand', key: 'H', Icon: IconHand },
];

const isPosing = (p: Posing | undefined): boolean => p !== undefined;
const isNothing = (s: Selection): boolean => s.entity === undefined;

export interface Viewport3Props {
  host: EditorHost;
  ui: EditorUi;
  edits: Edits;
  /** What goes at the start of the strip of tools (a hybrid project's switch between its 2D and 3D views). */
  lead?: ComponentChildren;
}

export function Viewport3D({ host, ui, edits, lead }: Viewport3Props) {
  const area = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const [controller, setController] = useState<Viewport3Controller | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const state = useStore(controller?.state ?? IDLE);
  const hybrid = host.project.kind === 'hybrid';

  useEffect(() => {
    const a = area.current;
    const p = picture.current;
    const o = overlay.current;
    if (!a || !p || !o) return;
    let live = true;
    let made: Viewport3Controller | undefined;
    import('./viewport3d-controller.ts')
      .then(({ Viewport3Controller: Controller }) =>
        Controller.start({ host, ui, edits, area: a, picture: p, overlay: o, wasmUrl: new URL('retro32_ffi.wasm', document.baseURI).href }),
      )
      .then((c) => {
        if (live) {
          made = c;
          setController(c);
          ui.tools.set(c);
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
      if (ui.tools.get() === made) ui.tools.set(undefined);
    };
  }, [host, ui, edits]);

  const posing = useSelected(ui.posing, isPosing);
  const Panel = useTimeline(posing, ui);
  const animates = posing && Panel !== undefined;
  const refocus = (): void => area.current?.focus({ preventScroll: true });
  const note = failure ?? state.note;
  const idle = useSelected(ui.selection, isNothing);
  return (
    <div class={`vp vp3${animates ? ' posing' : ''}`}>
      <Tools controller={controller} state={state} lead={posing ? undefined : lead} refocus={refocus} onDone={posing ? () => ui.go('scene') : undefined} />
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a drawing surface that handles its own keys is what role="application" is for; every action also has a button or a field */}
      <div class="vp-area" ref={area} tabIndex={0} role="application" aria-label="Scene view" aria-describedby="vp-help">
        <canvas ref={picture} class="vp-picture" />
        <canvas ref={overlay} class="vp-overlay" />
        {!state.ready && !failure ? <p class="vp-loading muted">Loading the scene view…</p> : null}
        {note ? (
          <output class="vp-note warn">{note}</output>
        ) : hybrid && idle && !posing ? (
          <output class="vp-note muted">This is the 3D part of the scene. Switch to 2D to see and change its sprites.</output>
        ) : null}
      </div>
      {animates ? <Panel.view host={host} ui={ui} edits={edits} refocus={refocus} /> : null}
      <p id="vp-help" class="sr-only">
        {posing
          ? `Animating a character. Press or drag one of its limbs to turn it; each change is a key at the moment that the timeline shows. With a bone selected the
             arrow keys, Page Up and Page Down turn it by five degrees, with Shift by fifteen, or move it with the move tool. Space plays the movement and stops
             it, comma and full stop go to the key before and after, Delete takes the key of the bone away. Escape selects the whole character, then ends the
             animating.`
          : `Scene view. Drag on an empty place, or use the arrow keys with nothing selected, to turn the view around what it looks at. The right button, or Shift
             with a drag, slides the view; the wheel, plus and minus move the camera in and out. With one entity selected the arrow keys move it along the floor,
             Page Up and Page Down move it up and down. Home shows the game camera, End fits everything, F frames the selection and zero resets the view. V, R, S
             and H choose the move, rotate, scale and hand tools. Escape cancels a drag, then clears the selection.`}
      </p>
    </div>
  );
}

/** The timeline: a part of the page that loads when something is first animated. */
function useTimeline(wanted: boolean, ui: EditorUi): { view: typeof Timeline } | undefined {
  const [panel, setPanel] = useState<{ view: typeof Timeline } | undefined>(undefined);
  useEffect(() => {
    if (!wanted || panel) return;
    let live = true;
    import('./timeline.tsx').then(
      (m) => live && setPanel({ view: m.Timeline }),
      (e) => {
        toast('error', `Could not load the timeline: ${messageOf(e)}`);
        ui.pose(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [wanted, panel, ui]);
  return panel;
}

function Tools({
  controller,
  state,
  lead,
  refocus,
  onDone,
}: {
  controller: Viewport3Controller | undefined;
  state: Viewport3State;
  lead: ComponentChildren;
  refocus(): void;
  /** Ends what the viewport is used for besides building the scene: animating a character. */
  onDone: (() => void) | undefined;
}) {
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), box);
  const off = controller === undefined;
  /** There is something else in the strip, so on a phone the grid and the snapping are in the menu. */
  const more = onDone !== undefined || (lead !== undefined && lead !== null);
  /** What a button does; after a press with a pointer the keys go to the viewport (a press with the keyboard leaves the focus where the person put it). */
  const act =
    (action: (c: Viewport3Controller) => void, keepMenu = false) =>
    (e: TargetedMouseEvent<HTMLButtonElement>) => {
      if (!keepMenu) setMenu(false);
      if (controller) action(controller);
      if (e.detail > 0) refocus();
    };
  return (
    <div class="vp-bar" role="toolbar" aria-label="Scene tools">
      <div class="vp-float tools">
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
      </div>
      <span class="grow" />
      <div class="vp-float">
        <button
          type="button"
          class={more ? 'icon roomy' : 'icon'}
          aria-pressed={state.grid}
          aria-label="Grid"
          title="Show the floor grid"
          disabled={off}
          onClick={act((c) => c.toggleGrid())}
        >
          <IconGrid />
        </button>
        <button
          type="button"
          class={more ? 'icon roomy' : 'icon'}
          aria-pressed={state.snap}
          aria-label="Snap to the grid"
          title={`Snap to the grid: steps of ${state.step}, turns of 15°, scales of 0.25`}
          disabled={off}
          onClick={act((c) => c.toggleSnap())}
        >
          <IconMagnet />
        </button>
        <span class={more ? 'vp-sep roomy' : 'vp-sep'} aria-hidden="true" />
        <div class="vp-view" ref={box}>
          <button type="button" class="vp-zoom" aria-expanded={menu} aria-label="View" disabled={off} onClick={() => setMenu(!menu)}>
            <span aria-hidden="true">View</span>
            <IconDown />
          </button>
          {menu ? (
            <ul class="menu vp-menu wide" aria-label="View">
              <MenuItem onClick={act((c) => c.gameCamera())}>Game camera</MenuItem>
              <MenuItem onClick={act((c) => c.resetView())}>Reset view</MenuItem>
              <MenuItem onClick={act((c) => c.preset('top'))}>Top view</MenuItem>
              <MenuItem onClick={act((c) => c.preset('front'))}>Front view</MenuItem>
              <MenuItem onClick={act((c) => c.preset('side'))}>Side view</MenuItem>
              <MenuItem onClick={act((c) => c.zoomStep(1), true)}>Zoom in</MenuItem>
              <MenuItem onClick={act((c) => c.zoomStep(-1), true)}>Zoom out</MenuItem>
              <MenuItem onClick={act((c) => c.frameSelection())}>Frame selection</MenuItem>
              <MenuItem onClick={act((c) => c.fitAll())}>Fit everything</MenuItem>
              <MenuItem pressed={state.colliders} onClick={act((c) => c.toggleColliders(), true)}>
                Collision shapes
              </MenuItem>
              <MenuItem pressed={state.look} onClick={act((c) => c.toggleLook(), true)}>
                Game look
              </MenuItem>
              {more ? (
                <>
                  <MenuItem pressed={state.grid} onClick={act((c) => c.toggleGrid(), true)}>
                    Floor grid
                  </MenuItem>
                  <MenuItem pressed={state.snap} onClick={act((c) => c.toggleSnap(), true)}>
                    {onDone ? 'Turns of 15°' : 'Snap to the grid'}
                  </MenuItem>
                </>
              ) : null}
            </ul>
          ) : null}
        </div>
      </div>
      {onDone ? (
        <button type="button" class="primary vp-done" onClick={onDone}>
          Done
        </button>
      ) : null}
    </div>
  );
}

function MenuItem({
  onClick,
  pressed,
  children,
}: {
  onClick: (e: TargetedMouseEvent<HTMLButtonElement>) => void;
  pressed?: boolean;
  children: ComponentChildren;
}) {
  return (
    <li>
      <button type="button" class="choice" aria-pressed={pressed} onClick={onClick}>
        {children}
      </button>
    </li>
  );
}
