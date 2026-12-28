/**
 * The mouse of a game that takes it for itself: to look around, and for its buttons (`mouse` in the actions of `settings.input`).
 *
 * The browser gives a page the mouse only when somebody has just clicked or pressed a key, and Escape always takes it back. While the game has it
 * there is no arrow on the screen, and the mouse says how far it was moved and not where it is. The click that gives the mouse to the game is not a
 * press in the game. Where a browser does not give it away at all, the mouse turns the view for as long as it is over the picture.
 */
import { type InputMapper, MOUSE_BUTTONS } from './input.ts';

/** Some browsers send a jump of a whole screen now and then, for a hand that hardly moved. No event of a hand is this long (in pixels). */
const JUMP = 400;
/** A notch of the wheel, as most browsers count it. A finger on a touchpad sends many small parts of one. */
const NOTCH = 100;
/** When a player has just pressed Escape, a browser gives the mouse away again only a moment later (ms). */
const ASK_AGAIN = [500, 900];

/** Whether the mouse belongs to the game on this canvas. */
export const hasMouse = (canvas: HTMLCanvasElement): boolean => canvas.ownerDocument.pointerLockElement === canvas;

/** Gives the mouse back to the page. */
export function leaveMouse(canvas: HTMLCanvasElement): void {
  if (hasMouse(canvas)) canvas.ownerDocument.exitPointerLock();
}

/**
 * Asks the browser for the mouse; call it in a click or a press of a key. Says whether it was given. A browser that wants a moment after Escape is
 * asked again, unless `wanted` says that the game has stopped meanwhile.
 */
export async function takeMouse(canvas: HTMLCanvasElement, wanted: () => boolean = () => true): Promise<boolean> {
  const ask = async (): Promise<boolean> => {
    if (typeof canvas.requestPointerLock !== 'function') return false;
    try {
      // As the hand moves, without the speed that the system adds. Not every browser can.
      await canvas.requestPointerLock({ unadjustedMovement: true });
    } catch (e) {
      if ((e as Error | undefined)?.name !== 'NotSupportedError') return false;
      try {
        await canvas.requestPointerLock();
      } catch {
        return false;
      }
    }
    return true;
  };
  if (hasMouse(canvas) || (await ask())) return true;
  for (const wait of ASK_AGAIN) {
    await new Promise((done) => setTimeout(done, wait));
    if (!wanted()) return false;
    if (hasMouse(canvas) || (await ask())) return true;
  }
  return false;
}

/**
 * Gives the mouse on `canvas` to the mapper: a click takes it. `onChange` hears when the game has it and when it is gone again, for example to stop the
 * game when the player presses Escape. Returns a function that stops it and gives the mouse back.
 */
export function attachMouse(canvas: HTMLCanvasElement, input: InputMapper, onChange?: (taken: boolean) => void): () => void {
  const page = canvas.ownerDocument;
  let taken = hasMouse(canvas);
  /** The browser does not give it away: the game takes what comes by over the picture. */
  let refused = false;
  let asking = false;
  let turned = 0;
  let detached = false;

  const down = (e: MouseEvent): void => {
    if (taken || (refused && e.target === canvas)) {
      if (e.button > 2) e.preventDefault();
      input.setMouseButton(e.button, true);
      return;
    }
    if (e.target !== canvas || asking) return;
    asking = true;
    void takeMouse(canvas, () => !detached).then((given) => {
      asking = false;
      refused = !given;
    });
  };
  const up = (e: MouseEvent): void => {
    // The buttons at the side would leave the page.
    if (taken && e.button > 2) e.preventDefault();
    input.setMouseButton(e.button, false);
  };
  const move = (e: MouseEvent): void => {
    // The browser says a moment later that the game has the mouse, and the hand moves already.
    if (!hasMouse(canvas) && !(refused && e.target === canvas)) return;
    if (Math.abs(e.movementX) > JUMP || Math.abs(e.movementY) > JUMP) return;
    input.turn(e.movementX, e.movementY);
  };
  const wheel = (e: WheelEvent): void => {
    if (!taken) return;
    e.preventDefault();
    // Lines and pages of a wheel are notches too.
    turned = Math.sign(turned) === -Math.sign(e.deltaY) ? 0 : turned;
    turned += e.deltaMode === 0 ? e.deltaY : Math.sign(e.deltaY) * NOTCH;
    if (Math.abs(turned) < NOTCH) return;
    const button = MOUSE_BUTTONS[turned < 0 ? 'WheelUp' : 'WheelDown'] as number;
    turned = 0;
    input.setMouseButton(button, true);
    input.setMouseButton(button, false);
  };
  const noMenu = (e: Event): void => e.preventDefault();
  const changed = (): void => {
    const now = hasMouse(canvas);
    if (now === taken) return;
    taken = now;
    if (now) refused = false;
    else input.releaseMouse();
    onChange?.(now);
  };

  page.addEventListener('mousedown', down);
  page.addEventListener('mouseup', up);
  page.addEventListener('mousemove', move);
  page.addEventListener('pointerlockchange', changed);
  canvas.addEventListener('wheel', wheel, { passive: false });
  canvas.addEventListener('contextmenu', noMenu);
  return () => {
    detached = true;
    page.removeEventListener('mousedown', down);
    page.removeEventListener('mouseup', up);
    page.removeEventListener('mousemove', move);
    page.removeEventListener('pointerlockchange', changed);
    canvas.removeEventListener('wheel', wheel);
    canvas.removeEventListener('contextmenu', noMenu);
    input.releaseMouse();
    leaveMouse(canvas);
  };
}
