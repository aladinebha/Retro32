/**
 * The mouse and fingers of a player, for games that are clicked or tapped, all of them or their dialogues (see `pointerUse`). The place is a whole pixel of the game's picture,
 * wherever that picture is on the canvas and however large it is shown, so a step's input means the same on every screen and in a replay.
 *
 * There is one pointer: the mouse, or the finger that was put down last. A press beside the picture (on the bars around it) counts at the nearest
 * pixel, so that "tap anywhere" is true on a phone; a mouse that only passes there is not on the picture.
 */
import { type InputMapper, POINTER } from './input.ts';
import type { ProjectFile } from './project.ts';

export interface PointerOptions {
  /** The size of the picture in its own pixels (see `pictureSize`). */
  size: readonly [number, number];
  /** Where the picture is on the canvas, in canvas pixels (a renderer's `picture`), or undefined while nothing has been drawn. */
  picture: () => { x: number; y: number; width: number; height: number } | undefined;
}

/** How many pixels a game's picture has: what `space: "screen"` and the pointer count in. */
export function pictureSize(project: ProjectFile): [number, number] {
  const r = project.settings.render2d;
  return [r?.virtualWidth ?? 320, r?.virtualHeight ?? 240];
}

/** The pixel of the picture under a point of the page, or the nearest one, and whether the point is on the picture. */
function pixelAt(canvas: HTMLCanvasElement, o: PointerOptions, at: { clientX: number; clientY: number }): { x: number; y: number; inside: boolean } {
  const box = canvas.getBoundingClientRect();
  const r = o.picture() ?? { x: 0, y: 0, width: canvas.width, height: canvas.height };
  const across = (((at.clientX - box.left) / (box.width || 1)) * canvas.width - r.x) / (r.width || 1);
  const down = (((at.clientY - box.top) / (box.height || 1)) * canvas.height - r.y) / (r.height || 1);
  const pixel = (part: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor(part * count)));
  return { x: pixel(across, o.size[0]), y: pixel(down, o.size[1]), inside: across >= 0 && across < 1 && down >= 0 && down < 1 };
}

/** A tap that is over, on something that lies over the picture (such as the on-screen stick): the game gets it at the place where it was. */
export function tapPicture(canvas: HTMLCanvasElement, input: InputMapper, o: PointerOptions, at: { clientX: number; clientY: number }): void {
  const { x, y } = pixelAt(canvas, o, at);
  input.setPointer(x, y, POINTER.pressed, 'touch');
  input.setPointer(x, y, POINTER.gone);
}

/** Gives the mouse and fingers on `canvas` to the mapper. Returns a function that stops it. */
export function attachPointer(canvas: HTMLCanvasElement, input: InputMapper, o: PointerOptions): () => void {
  /** The mouse or finger that is pressed. */
  let held: number | undefined;
  let last: [number, number] = [0, 0];

  const placeOf = (e: PointerEvent): { x: number; y: number; inside: boolean } => {
    const place = pixelAt(canvas, o, e);
    last = [place.x, place.y];
    return place;
  };
  const press = (e: PointerEvent): void => {
    // A second finger takes over: the first one is let go, so the game sees two presses.
    if (held !== undefined) input.setPointer(last[0], last[1], POINTER.gone);
    const { x, y } = placeOf(e);
    held = e.pointerId;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone again; its release has been or will be reported.
    }
    input.setPointer(x, y, POINTER.pressed, e.pointerType === 'mouse' ? 'keyboard' : 'touch');
  };
  const release = (e: PointerEvent): void => {
    const { x, y, inside } = placeOf(e);
    held = undefined;
    // A mouse stays where it is; a finger leaves the picture.
    input.setPointer(x, y, e.pointerType === 'mouse' && inside && e.type !== 'pointercancel' ? POINTER.there : POINTER.gone);
  };

  const onDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    canvas.focus({ preventScroll: true });
    press(e);
  };
  const onMove = (e: PointerEvent): void => {
    // When another button of the mouse is held too, the main one changes in a move event.
    if (e.pointerType === 'mouse' && e.button === 0) {
      if (e.buttons & 1) press(e);
      else if (e.pointerId === held) release(e);
      return;
    }
    if (held !== undefined && e.pointerId !== held) return;
    if (held === undefined && e.pointerType !== 'mouse') return;
    const { x, y, inside } = placeOf(e);
    if (held !== undefined) input.setPointer(x, y, POINTER.pressed);
    else input.setPointer(x, y, inside ? POINTER.there : POINTER.gone);
  };
  const onUp = (e: PointerEvent): void => {
    if (e.pointerId === held) release(e);
  };
  const onLeave = (e: PointerEvent): void => {
    if (held === undefined && e.pointerType === 'mouse') input.setPointer(last[0], last[1], POINTER.gone);
  };
  /** The page lost the focus: the mapper forgets the press (`releaseAll`), and so must this. */
  const onBlur = (): void => {
    held = undefined;
  };
  // A finger that rests on the picture must not open the menu of the browser.
  const onMenu = (e: Event): void => {
    if ((e as PointerEvent).pointerType !== 'mouse') e.preventDefault();
  };

  const touchAction = canvas.style.touchAction;
  // Without this the browser would scroll or zoom the page and take the finger away.
  canvas.style.touchAction = 'none';
  const listeners: [string, (e: never) => void][] = [
    ['pointerdown', onDown],
    ['pointermove', onMove],
    ['pointerup', onUp],
    ['pointercancel', onUp],
    ['pointerleave', onLeave],
    ['contextmenu', onMenu],
  ];
  for (const [type, f] of listeners) canvas.addEventListener(type, f as (e: Event) => void);
  window.addEventListener('blur', onBlur);
  return () => {
    for (const [type, f] of listeners) canvas.removeEventListener(type, f as (e: Event) => void);
    window.removeEventListener('blur', onBlur);
    canvas.style.touchAction = touchAction;
    input.setPointer(last[0], last[1], POINTER.gone);
  };
}
