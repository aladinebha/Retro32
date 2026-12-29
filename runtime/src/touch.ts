/**
 * On-screen touch controls: a virtual stick for `move` on the left half of
 * the container and round buttons for the first button actions on the
 * right. In a game that looks around with the mouse, a finger that is drawn
 * over the right half turns the view, and there is room for more buttons.
 * Uses pointer events, so it also works with a mouse for testing.
 */
import type { InputMapper } from './input.ts';

export interface TouchControlsOptions {
  /** Button actions to show, in bit order (default: the first three, or eight in a game with a view to turn, skipping "pause"). */
  actions?: readonly string[];
  /** What stands on the button of an action. Default: its name. */
  label?: (action: string) => string;
  /** Stick travel radius in CSS pixels. */
  radius?: number;
  /** A finger touched the half with the stick and was gone again at once, without moving: that was a tap on what is under it. */
  onTap?: (at: { clientX: number; clientY: number }) => void;
}

/** A tap is shorter than this (in ms) and moves less than this (in CSS pixels). */
const TAP = { time: 350, way: 10 };
/** Degrees for each CSS pixel that a finger is drawn: half of a phone is a bit less than half a turn. */
const TURN_DEGREES = 0.34;

/** Where a button lies: CSS pixels from the right and from the bottom, and its size. */
type Spot = readonly [right: number, bottom: number, size: number];
const spotOf = (i: number): Spot => [16 + (i % 2) * 72, 16 + i * 44, 64];
/** The first ones lie around the thumb, the first of all right under it. */
const FAN: readonly Spot[] = [
  [20, 20, 82],
  [16, 114, 62],
  [114, 18, 62],
  [100, 98, 62],
  [186, 44, 54],
  [20, 188, 52],
  [176, 112, 52],
  [92, 174, 52],
];

function style(el: HTMLElement, css: Partial<CSSStyleDeclaration>): HTMLElement {
  Object.assign(el.style, css);
  return el;
}

/** The half of the picture over which a finger is drawn to turn the view. */
function viewZone(input: InputMapper, opts: TouchControlsOptions): HTMLElement {
  const zone = style(document.createElement('div'), {
    position: 'absolute',
    right: '0',
    top: '0',
    bottom: '0',
    width: '50%',
    pointerEvents: 'auto',
    touchAction: 'none',
  });
  let finger = -1;
  let last = [0, 0];
  let since = 0;
  let way = 0;
  zone.addEventListener('pointerdown', (e) => {
    if (finger !== -1) return;
    finger = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    last = [e.clientX, e.clientY];
    since = e.timeStamp;
    way = 0;
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== finger) return;
    const [dx, dy] = [e.clientX - last[0]!, e.clientY - last[1]!];
    last = [e.clientX, e.clientY];
    way += Math.hypot(dx, dy);
    input.turn(dx, dy, TURN_DEGREES, 'touch');
  });
  const end = (e: PointerEvent) => {
    if (e.pointerId !== finger) return;
    finger = -1;
    if (way < TAP.way && e.type === 'pointerup' && e.timeStamp - since < TAP.time) opts.onTap?.(e);
  };
  zone.addEventListener('pointerup', end);
  zone.addEventListener('pointercancel', end);
  return zone;
}

/** Adds the controls to `container` (which should be positioned). Returns a function that removes them. */
export function attachTouchControls(container: HTMLElement, input: InputMapper, opts: TouchControlsOptions = {}): () => void {
  const radius = opts.radius ?? 56;
  const names = opts.actions ?? input.bindings.buttons.filter((b) => b.name !== 'pause').map((b) => b.name);
  const turns = input.bindings.look.mouse;
  const shown = input.bindings.buttons.filter((b) => names.includes(b.name)).slice(0, turns ? FAN.length : 3);
  const root = style(document.createElement('div'), { position: 'absolute', inset: '0', pointerEvents: 'none', userSelect: 'none', touchAction: 'none' });
  root.className = 'r32-touch';

  const zone = style(document.createElement('div'), {
    position: 'absolute',
    left: '0',
    top: '0',
    bottom: '0',
    width: '50%',
    pointerEvents: 'auto',
    touchAction: 'none',
  });
  const knob = style(document.createElement('div'), {
    position: 'absolute',
    width: '48px',
    height: '48px',
    margin: '-24px 0 0 -24px',
    borderRadius: '50%',
    background: 'rgba(255,255,255,0.35)',
    border: '2px solid rgba(255,255,255,0.7)',
    display: 'none',
  });
  zone.appendChild(knob);
  let stickPointer = -1;
  let origin = [0, 0];
  let since = 0;
  let isTap = false;
  const moveKnob = (x: number, y: number) => {
    knob.style.left = `${x}px`;
    knob.style.top = `${y}px`;
  };
  zone.addEventListener('pointerdown', (e) => {
    if (stickPointer !== -1) return;
    stickPointer = e.pointerId;
    zone.setPointerCapture(e.pointerId);
    const r = zone.getBoundingClientRect();
    origin = [e.clientX - r.left, e.clientY - r.top];
    since = e.timeStamp;
    isTap = true;
    knob.style.display = 'block';
    moveKnob(origin[0]!, origin[1]!);
    e.preventDefault();
  });
  zone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickPointer) return;
    const r = zone.getBoundingClientRect();
    let dx = (e.clientX - r.left - origin[0]!) / radius;
    let dy = (e.clientY - r.top - origin[1]!) / radius;
    const m = Math.hypot(dx, dy);
    if (m * radius > TAP.way) isTap = false;
    if (m > 1) {
      dx /= m;
      dy /= m;
    }
    moveKnob(origin[0]! + dx * radius, origin[1]! + dy * radius);
    input.setTouchMove(dx, -dy);
  });
  const endStick = (e: PointerEvent) => {
    if (e.pointerId !== stickPointer) return;
    stickPointer = -1;
    knob.style.display = 'none';
    input.setTouchMove(0, 0);
    if (isTap && e.type === 'pointerup' && e.timeStamp - since < TAP.time) opts.onTap?.(e);
  };
  zone.addEventListener('pointerup', endStick);
  zone.addEventListener('pointercancel', endStick);
  root.appendChild(zone);
  if (turns) root.appendChild(viewZone(input, opts));

  shown.forEach((b, i) => {
    const [right, bottom, size] = turns ? (FAN[i] as Spot) : spotOf(i);
    const btn = style(document.createElement('div'), {
      position: 'absolute',
      right: `calc(${right}px + env(safe-area-inset-right, 0px))`,
      bottom: `${bottom}px`,
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: '50%',
      background: 'rgba(255,255,255,0.3)',
      border: '2px solid rgba(255,255,255,0.7)',
      color: '#fff',
      font: '12px system-ui, sans-serif',
      textAlign: 'center',
      lineHeight: '1.15',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      pointerEvents: 'auto',
      touchAction: 'none',
    });
    btn.textContent = opts.label?.(b.name) ?? b.name;
    const release = () => input.setTouchButton(b.bit, false);
    btn.addEventListener('pointerdown', (e) => {
      btn.setPointerCapture(e.pointerId);
      input.setTouchButton(b.bit, true);
      e.preventDefault();
    });
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    root.appendChild(btn);
  });

  container.appendChild(root);
  return () => {
    input.setTouchMove(0, 0);
    for (const b of shown) input.setTouchButton(b.bit, false);
    root.remove();
  };
}
