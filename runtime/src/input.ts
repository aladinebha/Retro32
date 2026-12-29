/**
 * Maps keyboard, gamepad and touch state to the core's per-step input: a
 * button mask (bit i is the i-th button action in declaration order, the
 * same order the core uses) and two axes, `move` and `look`, quantised to
 * integers in [-127, 127] with +x right and +y up. Games that say so in
 * their settings, and games with dialogues, also get the pointer: the place
 * of the mouse or a finger in whole pixels of the picture (see `pointer.ts`).
 *
 * Keyboard bindings use `KeyboardEvent.code` (physical keys, so WASD works
 * on any layout). Gamepads use the W3C "standard" mapping and are polled
 * once per displayed frame. A button pressed and released between two steps
 * still reaches the next step: presses are latched until `sample()`.
 *
 * A game that is played with the mouse to look around says `mouse: true` for
 * `look` (see `mouse.ts`). A mouse has no end stop as a stick has: it says how
 * far to turn, not how fast. So in such a game `look` is how far to turn in
 * this step, as a part of `FULL_TURN` degrees, and a stick or a key that is
 * held all the way gives `STICK_TURN` of it.
 */
import type { AxisBinding, InputSettings, ProjectFile } from './project.ts';

/** What a game can be played with. The keyboard and the mouse are one. */
export const DEVICES = ['keyboard', 'gamepad', 'touch'] as const;
export type Device = (typeof DEVICES)[number];

export interface StepInput {
  buttons: number;
  move: [number, number];
  look: [number, number];
  /** A pixel of the picture (x, y), then 0 when no mouse or finger is there, 1 when one is and 2 while it is pressed. Left out, there is none. */
  pointer?: PointerSample;
  /** What the player used last, so that a game names the right button. Left out, it is the keyboard. */
  device?: Device;
}

export type PointerSample = [x: number, y: number, state: number];
export const POINTER = { gone: 0, there: 1, pressed: 2 } as const;
/** Presses and releases of the pointer that wait for a step; a burst that is longer loses its oldest ones. */
const MAX_POINTER_EDGES = 8;

export const AXIS_MAX = 127;
/** Radial dead zone applied to analogue sticks, as a fraction of full deflection. */
export const STICK_DEADZONE = 0.2;
/** Analogue buttons (triggers) count as held above this value. */
const BUTTON_THRESHOLD = 0.5;

/** Button indices of the standard gamepad mapping (https://w3c.github.io/gamepad/#remapping). */
export const GAMEPAD_BUTTONS: Readonly<Record<string, number>> = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  Select: 8,
  Start: 9,
  LS: 10,
  RS: 11,
  DPadUp: 12,
  DPadDown: 13,
  DPadLeft: 14,
  DPadRight: 15,
  Home: 16,
};
/** The buttons of a mouse, as `MouseEvent.button` counts them, and its wheel, which is pressed for a moment at each notch. */
export const MOUSE_BUTTONS: Readonly<Record<string, number>> = { Left: 0, Middle: 1, Right: 2, Back: 3, Forward: 4, WheelUp: 5, WheelDown: 6 };
/** In a game that looks around with the mouse: how far `look` turns in one step when it is 1, in degrees. */
export const FULL_TURN = 12;
/** How much of that a stick or a key gives that is held all the way: 180 degrees in a second. */
export const STICK_TURN = 0.25;
/** Degrees for each pixel that the mouse has moved, before the player makes it faster or slower. */
const MOUSE_DEGREES = 0.11;
/** Pixels that the mouse has to be moved before it counts as used by somebody who plays with something else: a table shakes. */
const SHAKEN = 60;
/** Turns that no step has had yet, at most: a flick of the hand is over a moment later, and does not go on for a second. */
const MOST_TURNS = 3;
/** Axis indices (x, y) of the standard mapping's sticks; their y axis points down. */
const STICKS: Readonly<Record<string, readonly [number, number]>> = { LeftStick: [0, 1], RightStick: [2, 3] };

/** `table[key]` for the table's own entries only, so names like "constructor" or "toString" find nothing. */
function lookup<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

/** Actions used when a project has no `settings.input` section; mirrors the core's defaults. */
export const DEFAULT_ACTIONS: Readonly<Record<string, AxisBinding>> = {
  move: {
    axis: { left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'], up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'] },
    gamepad: ['LeftStick', 'DPad'],
  },
  look: { axis: { left: ['KeyJ'], right: ['KeyL'], up: ['KeyI'], down: ['KeyK'] }, gamepad: ['RightStick'] },
  jump: { keys: ['Space', 'KeyZ'], gamepad: ['A'] },
  attack: { keys: ['KeyX'], gamepad: ['X'] },
  interact: { keys: ['KeyE'], gamepad: ['Y'] },
  confirm: { keys: ['Enter'], gamepad: ['Start'] },
  cancel: { keys: ['Backspace'], gamepad: ['B'] },
  pause: { keys: ['KeyP', 'Escape'], gamepad: ['Select'] },
};

/** The names that a browser gives to the keys. "Arrows" or "w" is none, and a game that asks for it never hears of it. */
const KEY_CODE =
  /^(Key[A-Z]|Digit\d|Arrow(Left|Right|Up|Down)|F\d{1,2}|Numpad\w+|(Shift|Control|Alt|Meta)(Left|Right)|Space|Enter|Escape|Tab|Backspace|Delete|Insert|Home|End|Page(Up|Down)|CapsLock|NumLock|ScrollLock|PrintScreen|Pause|ContextMenu|Minus|Equal|Bracket(Left|Right)|Semicolon|Quote|Backquote|Backslash|Comma|Period|Slash|Intl\w+|Lang\d|Convert|NonConvert|KanaMode)$/;

const isAxisAction = (name: string) => name === 'move' || name === 'look';

export interface ButtonBinding {
  name: string;
  bit: number;
  keys: ReadonlySet<string>;
  pads: readonly number[];
  /** A press of the pointer anywhere on the picture is this button too. */
  pointer: boolean;
  /** Buttons of a mouse that the game has taken (see `MOUSE_BUTTONS`). */
  mouse: readonly number[];
}

export interface AxisBindings {
  left: ReadonlySet<string>;
  right: ReadonlySet<string>;
  up: ReadonlySet<string>;
  down: ReadonlySet<string>;
  sticks: readonly (readonly [number, number])[];
  dpad: boolean;
  /** `look` only: the mouse turns the view, and a finger that is drawn over the free half of the picture. */
  mouse: boolean;
}

export interface Bindings {
  buttons: readonly ButtonBinding[];
  move: AxisBindings;
  look: AxisBindings;
  pointer: PointerUse;
  /** Whether the game takes the mouse for itself while it is played: to look around, or for its buttons. */
  mouse: boolean;
  /** Bindings that were ignored, with the reason. */
  warnings: readonly string[];
}

/** Names of the button actions in bit order (the core's `button_bit`). */
export function buttonActions(input?: InputSettings): string[] {
  return Object.keys(input?.actions ?? DEFAULT_ACTIONS).filter((n) => !isAxisAction(n));
}

/**
 * What the mouse and fingers on the picture do. `game`: the game is played with them, so a phone shows no stick and buttons.
 * `dialogue`: only its dialogues are tapped, and the rest is played as any other game. False: nothing.
 */
export type PointerUse = false | 'game' | 'dialogue';

/** Whether a game is played with the mouse or a finger on its picture: it reads the pointer, or an action is bound to it. */
export function usesPointer(input?: InputSettings): boolean {
  return input?.pointer === true || Object.entries(input?.actions ?? {}).some(([name, a]) => !isAxisAction(name) && a.pointer === true);
}

/** What a project does with the mouse and fingers. */
export function pointerUse(project: Pick<ProjectFile, 'scenes' | 'prefabs'> & { settings?: { input?: InputSettings } }): PointerUse {
  if (usesPointer(project.settings?.input)) return 'game';
  const owners = [...(project.scenes ?? []).flatMap((s) => s.entities ?? []), ...(project.prefabs ?? [])];
  return owners.some((o) => o.components?.DialoguePlayer !== undefined) && 'dialogue';
}

function unknownKeys(name: string, keys: readonly string[], warnings: string[]): void {
  for (const key of keys)
    if (!KEY_CODE.test(key)) warnings.push(`${name}: "${key}" is not the name of a key, so it does nothing (names are like KeyW, ArrowUp, Space)`);
}

function resolveAxis(name: string, def: AxisBinding | undefined, warnings: string[]): AxisBindings {
  const dirs = { left: [] as string[], right: [] as string[], up: [] as string[], down: [] as string[] };
  if (def?.keys && def.keys.length > 0) {
    if (def.keys.length === 4) {
      const [l, r, u, d] = def.keys as [string, string, string, string];
      dirs.left.push(l);
      dirs.right.push(r);
      dirs.up.push(u);
      dirs.down.push(d);
    } else {
      warnings.push(`${name}: "keys" needs exactly four entries (left, right, up, down) and was ignored; use "axis" for per-direction keys`);
    }
  }
  for (const k of ['left', 'right', 'up', 'down'] as const) dirs[k].push(...(def?.axis?.[k] ?? []));
  unknownKeys(name, Object.values(dirs).flat(), warnings);
  const sticks: (readonly [number, number])[] = [];
  let dpad = false;
  for (const g of def?.gamepad ?? []) {
    const stick = lookup(STICKS, g);
    if (stick) sticks.push(stick);
    else if (g === 'DPad') dpad = true;
    else warnings.push(`${name}: gamepad "${g}" is not LeftStick, RightStick or DPad and was ignored`);
  }
  const mouse = name === 'look' && def?.mouse === true;
  return { left: new Set(dirs.left), right: new Set(dirs.right), up: new Set(dirs.up), down: new Set(dirs.down), sticks, dpad, mouse };
}

export function resolveBindings(input?: InputSettings, pointer: PointerUse = usesPointer(input) && 'game'): Bindings {
  const actions = input?.actions ?? DEFAULT_ACTIONS;
  const warnings: string[] = [];
  const buttons: ButtonBinding[] = [];
  for (const name of buttonActions(input)) {
    const def = actions[name] ?? {};
    const pads: number[] = [];
    for (const g of def.gamepad ?? []) {
      const index = lookup(GAMEPAD_BUTTONS, g);
      if (index === undefined) warnings.push(`${name}: gamepad "${g}" is not a standard gamepad button and was ignored`);
      else pads.push(index);
    }
    const mouse: number[] = [];
    for (const m of Array.isArray(def.mouse) ? def.mouse : []) {
      const index = lookup(MOUSE_BUTTONS, m);
      if (index === undefined) warnings.push(`${name}: "${m}" is not a button of a mouse (${Object.keys(MOUSE_BUTTONS).join(', ')}) and was ignored`);
      else mouse.push(index);
    }
    unknownKeys(name, def.keys ?? [], warnings);
    buttons.push({ name, bit: buttons.length, keys: new Set(def.keys ?? []), pads, pointer: def.pointer === true, mouse });
  }
  if (buttons.length > 32) throw new Error(`${buttons.length} button actions; at most 32 fit the step input`);
  const [move, look] = [resolveAxis('move', actions['move'], warnings), resolveAxis('look', actions['look'], warnings)];
  return { buttons, move, look, pointer, mouse: look.mouse || buttons.some((b) => b.mouse.length > 0), warnings };
}

/** Clamps to [-1, 1] and scales to the core's integer axis range. */
export function quantize(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round(Math.max(-1, Math.min(1, v)) * AXIS_MAX);
}

/** Radial dead zone: inside `dz` reads as zero, the rest is rescaled so full deflection stays 1. */
export function applyDeadzone(x: number, y: number, dz = STICK_DEADZONE): [number, number] {
  const m = Math.hypot(x, y);
  if (!(m > dz)) return [0, 0];
  const scale = Math.min(1, (m - dz) / (1 - dz)) / m;
  return [x * scale, y * scale];
}

/** The subset of the Gamepad API the mapper reads, so tests can supply fakes. */
export interface GamepadLike {
  connected: boolean;
  mapping: string;
  buttons: readonly { pressed: boolean; value: number }[];
  axes: readonly number[];
}

export interface InputMapperOptions {
  /** Defaults to `navigator.getGamepads()` when available. */
  gamepads?: () => readonly (GamepadLike | null)[];
  /** What the mouse and fingers do (see `pointerUse`). Default: what the settings say. */
  pointer?: PointerUse;
}

/** The gamepads that the browser knows. A page inside another one may not be allowed to ask, and then there are none. */
export function browserGamepads(): readonly (Gamepad | null)[] {
  try {
    return navigator.getGamepads?.() ?? [];
  } catch {
    return [];
  }
}

/**
 * Which way the held keys push: -1, 0 or 1. Of two opposite keys the one that was pressed last counts, so a player who changes direction turns at
 * once, also when the old key is let go a moment later. `held` is in the order of the presses.
 */
const pushed = (minus: ReadonlySet<string>, plus: ReadonlySet<string>, held: ReadonlySet<string>): number => {
  let way = 0;
  for (const k of held) {
    if (plus.has(k)) way = 1;
    else if (minus.has(k)) way = -1;
  }
  return way;
};

export class InputMapper {
  readonly bindings: Bindings;
  /** Called once per press (key down, gamepad button edge, touch) with the action name. */
  onPress: ((action: string) => void) | undefined;
  /** What the player used last (see `StepInput.device`). A page sets it when it knows that nobody has keys here (see `fingers.ts`). */
  device: Device = 'keyboard';
  /** How far the mouse was moved since something else was used. */
  private strayed = 0;
  private held = new Set<string>();
  private keyBits = new Map<string, number>();
  private axisKeys = new Set<string>();
  private latched = 0;
  private padButtons = 0;
  private padMove: [number, number] = [0, 0];
  private padLook: [number, number] = [0, 0];
  private padDpad: [number, number] = [0, 0];
  private touchButtons = 0;
  private touchMove: [number, number] = [0, 0];
  private mouseButtons = 0;
  /** How far to turn that no step has had yet, in parts of `FULL_TURN`, +y up. */
  private turned: [number, number] = [0, 0];
  /** What the player has set: how fast the mouse or a finger turns the view (1 is as it was made), and whether up is down. */
  turnSpeed = 1;
  upsideDown = false;
  private pointer: PointerSample = [0, 0, POINTER.gone];
  /** Presses and releases that no step has seen yet, in order. */
  private pointerEdges: PointerSample[] = [];
  private pointerBits = 0;
  private gamepads: () => readonly (GamepadLike | null)[];

  constructor(input?: InputSettings, options: InputMapperOptions = {}) {
    this.bindings = resolveBindings(input, options.pointer);
    this.gamepads = options.gamepads ?? browserGamepads;
    for (const b of this.bindings.buttons) {
      for (const k of b.keys) this.keyBits.set(k, (this.keyBits.get(k) ?? 0) | (1 << b.bit));
      if (b.pointer) this.pointerBits |= 1 << b.bit;
    }
    for (const a of [this.bindings.move, this.bindings.look]) for (const set of [a.left, a.right, a.up, a.down]) for (const k of set) this.axisKeys.add(k);
  }

  /** True when `code` is bound to any action (the page should then prevent the browser default). */
  isBound(code: string): boolean {
    return this.keyBits.has(code) || this.axisKeys.has(code);
  }

  /** Records a key press; returns whether the key is bound. Repeats of a held key are ignored. */
  keyDown(code: string): boolean {
    if (!this.held.has(code)) {
      this.held.add(code);
      if (this.isBound(code)) this.use('keyboard');
      const bits = this.keyBits.get(code) ?? 0;
      this.latched |= bits;
      this.notify(bits);
    }
    return this.isBound(code);
  }

  keyUp(code: string): boolean {
    this.held.delete(code);
    return this.isBound(code);
  }

  /** Drops presses not yet delivered to a step (held keys and buttons stay down), e.g. on pause and resume. */
  clearLatched(): void {
    this.latched = 0;
    this.pointerEdges = [];
  }

  /** Lets go of every key of the keyboard. Fingers, the mouse and gamepads stay as they are. */
  releaseKeys(): void {
    this.held.clear();
  }

  /** Releases everything, e.g. when the page loses focus (key-up events never arrive then). */
  releaseAll(): void {
    this.releaseKeys();
    this.latched = 0;
    this.touchButtons = 0;
    this.touchMove = [0, 0];
    this.releaseMouse();
    this.pointer = [this.pointer[0], this.pointer[1], POINTER.gone];
    this.pointerEdges = [];
  }

  /** The mouse was moved by so many pixels (+y down), or a finger was drawn that far. */
  turn(dx: number, dy: number, degrees = MOUSE_DEGREES, device: Device = 'keyboard'): void {
    if (!this.bindings.look.mouse || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.strayed += Math.hypot(dx, dy);
    if (device === 'touch' || this.strayed > SHAKEN) this.use(device);
    const much = (degrees * this.turnSpeed) / FULL_TURN;
    const held = (v: number): number => Math.max(-MOST_TURNS, Math.min(MOST_TURNS, v));
    this.turned = [held(this.turned[0] + dx * much), held(this.turned[1] + (this.upsideDown ? dy : -dy) * much)];
  }

  /** A button of the mouse, as `MOUSE_BUTTONS` counts them. A notch of the wheel is a press and its release. */
  setMouseButton(button: number, down: boolean): void {
    let bits = 0;
    for (const b of this.bindings.buttons) if (b.mouse.includes(button)) bits |= 1 << b.bit;
    if (down) {
      if (bits) this.use('keyboard');
      const pressed = bits & ~this.mouseButtons;
      this.latched |= pressed;
      this.notify(pressed);
    }
    this.mouseButtons = down ? this.mouseButtons | bits : this.mouseButtons & ~bits;
  }

  /** Lets go of the mouse, when the game has lost it. */
  releaseMouse(): void {
    this.mouseButtons = 0;
    this.turned = [0, 0];
  }

  setTouchButton(bit: number, down: boolean): void {
    const mask = 1 << bit;
    if (down) this.use('touch');
    if (down && !(this.touchButtons & mask)) {
      this.latched |= mask;
      this.notify(mask);
    }
    this.touchButtons = down ? this.touchButtons | mask : this.touchButtons & ~mask;
  }

  /**
   * Where the mouse or the finger is now, in pixels of the picture, and whether it is pressed. A press reaches the next step even when it is over by
   * then, at the place where it was, and a release never hides behind the press that follows it.
   */
  setPointer(x: number, y: number, state: number, device: Device = 'keyboard'): void {
    const changed = (this.pointer[2] === POINTER.pressed) !== (state === POINTER.pressed);
    this.pointer = [x, y, state];
    if (!changed || !this.bindings.pointer) return;
    if (state === POINTER.pressed) this.use(device);
    this.pointerEdges.push(this.pointer);
    // A press goes together with its release.
    if (this.pointerEdges.length > MAX_POINTER_EDGES) this.pointerEdges.splice(0, 2);
    if (state === POINTER.pressed) this.notify(this.pointerBits);
  }

  /** Virtual stick for `move`, each component in [-1, 1], +y up. */
  setTouchMove(x: number, y: number): void {
    if (x !== 0 || y !== 0) this.use('touch');
    this.touchMove = [x, y];
  }

  /** Reads the first connected gamepad; call once per displayed frame, before stepping. */
  poll(): void {
    const pad = this.gamepads().find((p): p is GamepadLike => p?.connected === true);
    if (!pad) {
      this.padButtons = 0;
      this.padMove = [0, 0];
      this.padLook = [0, 0];
      this.padDpad = [0, 0];
      return;
    }
    const down = (i: number) => {
      const b = pad.buttons[i];
      return b !== undefined && (b.pressed || b.value > BUTTON_THRESHOLD);
    };
    let bits = 0;
    for (const b of this.bindings.buttons) if (b.pads.some(down)) bits |= 1 << b.bit;
    const pressed = bits & ~this.padButtons;
    this.latched |= pressed;
    this.padButtons = bits;
    this.notify(pressed);
    const stick = (a: AxisBindings): [number, number] => {
      let x = 0;
      let y = 0;
      for (const [ix, iy] of a.sticks) {
        const [sx, sy] = applyDeadzone(pad.axes[ix] ?? 0, -(pad.axes[iy] ?? 0));
        x += sx;
        y += sy;
      }
      return [x, y];
    };
    this.padMove = stick(this.bindings.move);
    this.padLook = stick(this.bindings.look);
    this.padDpad = [
      (down(GAMEPAD_BUTTONS['DPadRight']!) ? 1 : 0) - (down(GAMEPAD_BUTTONS['DPadLeft']!) ? 1 : 0),
      (down(GAMEPAD_BUTTONS['DPadUp']!) ? 1 : 0) - (down(GAMEPAD_BUTTONS['DPadDown']!) ? 1 : 0),
    ];
    const pushes = [this.padMove, this.padLook, this.bindings.move.dpad || this.bindings.look.dpad ? this.padDpad : [0, 0]];
    if (pressed || pushes.some(([x, y]) => x !== 0 || y !== 0)) this.use('gamepad');
  }

  private use(device: Device): void {
    this.device = device;
    this.strayed = 0;
  }

  /** The input for one fixed step. Clears latched presses; presses and releases of the pointer go out one for each step. */
  sample(): StepInput {
    let held = this.padButtons | this.touchButtons | this.mouseButtons;
    // The core presses the buttons that are bound to the pointer.
    const pointer = this.pointerEdges.shift() ?? this.pointer;
    for (const k of this.held) held |= this.keyBits.get(k) ?? 0;
    const buttons = (held | this.latched) >>> 0;
    this.latched = 0;
    const move = this.axis(this.bindings.move, this.padMove, this.touchMove).map(quantize) as [number, number];
    const look = this.looked();
    return { buttons, move, look, ...(this.bindings.pointer && { pointer }), ...(this.device !== 'keyboard' && { device: this.device }) };
  }

  private axis(a: AxisBindings, pad: [number, number], touch: [number, number]): [number, number] {
    const h = this.held;
    let x = pushed(a.left, a.right, h) + pad[0] + touch[0];
    let y = pushed(a.down, a.up, h) + pad[1] + touch[1];
    if (a.dpad) {
      x += this.padDpad[0];
      y += this.padDpad[1];
    }
    return [x, y];
  }

  /** What is left over after the rounding goes to the next step, so slow hands turn the view as far as they should. */
  private looked(): [number, number] {
    const pushed = this.axis(this.bindings.look, this.padLook, [0, 0]);
    if (!this.bindings.look.mouse) return [quantize(pushed[0]), quantize(pushed[1])];
    const both = [0, 1].map((i) => {
      const wanted = Math.max(-1, Math.min(1, pushed[i] as number)) * STICK_TURN + (this.turned[i] as number);
      const given = quantize(wanted);
      this.turned[i] = wanted - given / AXIS_MAX;
      return given;
    });
    return both as [number, number];
  }

  private notify(bits: number): void {
    if (!bits || !this.onPress) return;
    for (const b of this.bindings.buttons) if (bits & (1 << b.bit)) this.onPress(b.name);
  }
}

/** The name of a button of the mouse in `MOUSE_BUTTONS`. */
export const mouseName = (button: number): string => Object.keys(MOUSE_BUTTONS).find((name) => MOUSE_BUTTONS[name] === button) ?? '';

const ARROWS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
/** A key as a person calls it: "KeyZ" is Z, "ArrowLeft" is an arrow. */
export const keyLabel = (code: string): string => lookup(ARROWS, code) ?? code.replace(/^Key/, '').replace(/^Digit/, '');

/** Human-readable summary of the keyboard bindings, e.g. "move: ←/A →/D ↑/W ↓/S | jump: Space/Z/tap". */
export function describeKeys(b: Bindings): string {
  const parts: string[] = [];
  const dirs = [b.move.left, b.move.right, b.move.up, b.move.down].filter((s) => s.size > 0).map((s) => [...s].map(keyLabel).join('/'));
  if (dirs.length > 0) parts.push(`move: ${dirs.join(' ')}`);
  for (const btn of b.buttons) {
    const ways = [...btn.keys].map(keyLabel);
    if (btn.pointer) ways.push('tap');
    ways.push(...btn.mouse.map((m) => `mouse ${mouseName(m).toLowerCase()}`));
    if (ways.length > 0) parts.push(`${btn.name}: ${ways.join('/')}`);
  }
  if (b.look.mouse) parts.push('look: mouse');
  if (b.pointer === 'dialogue') parts.push('tap: go on in a dialogue');
  else if (b.pointer && !b.buttons.some((btn) => btn.pointer)) parts.push('mouse or touch');
  return parts.join(' | ');
}
