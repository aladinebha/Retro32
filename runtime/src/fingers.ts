/** What a player touches: the picture itself, or the stick and the buttons that lie over it, whichever the game knows. */
import type { InputMapper } from './input.ts';
import { attachMouse } from './mouse.ts';
import { attachPointer, pictureSize, tapPicture } from './pointer.ts';
import type { ProjectFile } from './project.ts';
import type { GameScreen } from './screen.ts';
import { attachTouchControls } from './touch.ts';

export interface FingersOptions {
  /** Shows the stick and the buttons also where there is no touch screen. */
  always?: boolean;
  /** The actions that get a button. Default: every one but "pause". */
  actions?: readonly string[] | undefined;
  /** What stands on the button of an action. Default: its name. */
  label?: ((action: string) => string) | undefined;
  /** A game that takes the mouse for itself has it now, or has lost it because somebody pressed Escape. */
  onMouse?: ((taken: boolean) => void) | undefined;
}

/** Whether the first thing that this device points with is a finger. */
export const isTouch = (): boolean => matchMedia('(pointer: coarse)').matches;

/**
 * Gives the mouse and the fingers on the canvas of `screen` to a game, in the ways that it knows. The stick and the buttons lie in `stage`. Returns
 * a function that takes them away again: call it before the next game, and when the screen has a new canvas.
 */
export function attachFingers(stage: HTMLElement, screen: GameScreen, mapper: InputMapper, project: ProjectFile, opts: FingersOptions = {}): () => void {
  const { canvas } = screen;
  const { pointer } = mapper.bindings;
  const picture = { size: pictureSize(project), picture: () => screen.picture };
  const detach: (() => void)[] = [];
  // Where nobody has keys, the first hint of a game should not name one.
  if (isTouch() && mapper.device === 'keyboard') mapper.device = 'touch';
  if (pointer) detach.push(attachPointer(canvas, mapper, picture));
  if (mapper.bindings.mouse) detach.push(attachMouse(canvas, mapper, opts.onMouse));
  // The stick lies over half of the picture, and a dialogue is tapped there too.
  if (pointer !== 'game' && (opts.always || isTouch()))
    detach.push(
      attachTouchControls(stage, mapper, {
        ...(opts.actions && { actions: opts.actions.filter((a) => a !== 'pause') }),
        ...(opts.label && { label: opts.label }),
        ...(pointer && { onTap: (at) => tapPicture(canvas, mapper, picture, at) }),
      }),
    );
  return () => {
    for (const off of detach.splice(0)) off();
  };
}
