/**
 * Maps keyboard, gamepad and touch state to the core's per-step input: a
 * button mask (bit i is the i-th button action in declaration order, the
 * same order the core uses) and two axes, `move` and `look`, quantised to
 * integers in [-127, 127] with +x right and +y up.
 *
 * Keyboard bindings use `KeyboardEvent.code` (physical keys, so WASD works
 * on any layout). Gamepads use the W3C "standard" mapping and are polled
 * once per displayed frame. A button pressed and released between two steps
 * still reaches the next step: presses are latched until `sample()`.
 */
import type { AxisBinding, InputSettings } from './project.ts';

export interface StepInput {
  buttons: number;
  move: [number, number];
  look: [number, number];
}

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

const isAxisAction = (name: string) => name === 'move' || name === 'look';

export interface ButtonBinding {
  name: string;
  bit: number;
  keys: ReadonlySet<string>;
  pads: readonly number[];
}

export interface AxisBindings {
  left: ReadonlySet<string>;
  right: ReadonlySet<string>;
  up: ReadonlySet<string>;
  down: ReadonlySet<string>;
  sticks: readonly (readonly [number, number])[];
  dpad: boolean;
}

export interface Bindings {
  buttons: readonly ButtonBinding[];
  move: AxisBindings;
  look: AxisBindings;
  /** Bindings that were ignored, with the reason. */
  warnings: readonly string[];
}

/** Names of the button actions in bit order (the core's `button_bit`). */
export function buttonActions(input?: InputSettings): string[] {
  return Object.keys(input?.actions ?? DEFAULT_ACTIONS).filter((n) => !isAxisAction(n));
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
  const sticks: (readonly [number, number])[] = [];
  let dpad = false;
  for (const g of def?.gamepad ?? []) {
    const stick = lookup(STICKS, g);
    if (stick) sticks.push(stick);
    else if (g === 'DPad') dpad = true;
    else warnings.push(`${name}: gamepad "${g}" is not LeftStick, RightStick or DPad and was ignored`);
  }
  return { left: new Set(dirs.left), right: new Set(dirs.right), up: new Set(dirs.up), down: new Set(dirs.down), sticks, dpad };
}

export function resolveBindings(input?: InputSettings): Bindings {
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
    buttons.push({ name, bit: buttons.length, keys: new Set(def.keys ?? []), pads });
  }
  if (buttons.length > 32) throw new Error(`${buttons.length} button actions; at most 32 fit the step input`);
  return { buttons, move: resolveAxis('move', actions['move'], warnings), look: resolveAxis('look', actions['look'], warnings), warnings };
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
}

function browserGamepads(): readonly (GamepadLike | null)[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  return navigator.getGamepads();
}

const anyHeld = (set: ReadonlySet<string>, held: ReadonlySet<string>) => {
  for (const k of set) if (held.has(k)) return true;
  return false;
};

export class InputMapper {
  readonly bindings: Bindings;
  /** Called once per press (key down, gamepad button edge, touch) with the action name. */
  onPress: ((action: string) => void) | undefined;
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
  private gamepads: () => readonly (GamepadLike | null)[];

  constructor(input?: InputSettings, options: InputMapperOptions = {}) {
    this.bindings = resolveBindings(input);
    this.gamepads = options.gamepads ?? browserGamepads;
    for (const b of this.bindings.buttons) for (const k of b.keys) this.keyBits.set(k, (this.keyBits.get(k) ?? 0) | (1 << b.bit));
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
  }

  /** Releases everything, e.g. when the page loses focus (key-up events never arrive then). */
  releaseAll(): void {
    this.held.clear();
    this.latched = 0;
    this.touchButtons = 0;
    this.touchMove = [0, 0];
  }

  setTouchButton(bit: number, down: boolean): void {
    const mask = 1 << bit;
    if (down && !(this.touchButtons & mask)) {
      this.latched |= mask;
      this.notify(mask);
    }
    this.touchButtons = down ? this.touchButtons | mask : this.touchButtons & ~mask;
  }

  /** Virtual stick for `move`, each component in [-1, 1], +y up. */
  setTouchMove(x: number, y: number): void {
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
  }

  /** The input for one fixed step. Clears latched presses. */
  sample(): StepInput {
    let held = this.padButtons | this.touchButtons;
    for (const k of this.held) held |= this.keyBits.get(k) ?? 0;
    const buttons = (held | this.latched) >>> 0;
    this.latched = 0;
    return { buttons, move: this.axis(this.bindings.move, this.padMove, this.touchMove), look: this.axis(this.bindings.look, this.padLook, [0, 0]) };
  }

  private axis(a: AxisBindings, pad: [number, number], touch: [number, number]): [number, number] {
    const h = this.held;
    let x = (anyHeld(a.right, h) ? 1 : 0) - (anyHeld(a.left, h) ? 1 : 0) + pad[0] + touch[0];
    let y = (anyHeld(a.up, h) ? 1 : 0) - (anyHeld(a.down, h) ? 1 : 0) + pad[1] + touch[1];
    if (a.dpad) {
      x += this.padDpad[0];
      y += this.padDpad[1];
    }
    return [quantize(x), quantize(y)];
  }

  private notify(bits: number): void {
    if (!bits || !this.onPress) return;
    for (const b of this.bindings.buttons) if (bits & (1 << b.bit)) this.onPress(b.name);
  }
}

/** Human-readable summary of the keyboard bindings, e.g. "move: ←/A →/D ↑/W ↓/S | jump: Space/Z". */
export function describeKeys(b: Bindings): string {
  const arrows: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
  const key = (code: string) => lookup(arrows, code) ?? code.replace(/^Key/, '').replace(/^Digit/, '');
  const parts: string[] = [];
  const dirs = [b.move.left, b.move.right, b.move.up, b.move.down].filter((s) => s.size > 0).map((s) => [...s].map(key).join('/'));
  if (dirs.length > 0) parts.push(`move: ${dirs.join(' ')}`);
  for (const btn of b.buttons) if (btn.keys.size > 0) parts.push(`${btn.name}: ${[...btn.keys].map(key).join('/')}`);
  return parts.join(' | ');
}
