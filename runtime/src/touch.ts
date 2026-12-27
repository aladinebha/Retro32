/**
 * On-screen touch controls: a virtual stick for `move` on the left half of
 * the container and round buttons for the first button actions on the
 * right. Uses pointer events, so it also works with a mouse for testing.
 */
import type { InputMapper } from './input.ts';

export interface TouchControlsOptions {
  /** Button actions to show, in bit order (default: the first three, skipping "pause"). */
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

function style(el: HTMLElement, css: Partial<CSSStyleDeclaration>): HTMLElement {
  Object.assign(el.style, css);
  return el;
}

/** Adds the controls to `container` (which should be positioned). Returns a function that removes them. */
export function attachTouchControls(container: HTMLElement, input: InputMapper, opts: TouchControlsOptions = {}): () => void {
  const radius = opts.radius ?? 56;
  const names = opts.actions ?? input.bindings.buttons.filter((b) => b.name !== 'pause').map((b) => b.name);
  const shown = input.bindings.buttons.filter((b) => names.includes(b.name)).slice(0, 3);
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

  shown.forEach((b, i) => {
    const btn = style(document.createElement('div'), {
      position: 'absolute',
      right: `${16 + (i % 2) * 72}px`,
      bottom: `${16 + i * 44}px`,
      width: '64px',
      height: '64px',
      borderRadius: '50%',
      background: 'rgba(255,255,255,0.3)',
      border: '2px solid rgba(255,255,255,0.7)',
      color: '#fff',
      font: '12px system-ui, sans-serif',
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
