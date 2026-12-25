/** A button that opens a short list of things to do. Arrow keys go through it, Escape and a press elsewhere close it, and the focus goes back to the button. */
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { keysText } from '../actions.ts';
import type { MenuItem } from './menu-items.ts';

export { itemsOf, type MenuItem } from './menu-items.ts';

/** The least room between a list and the edge of the page (px). */
const EDGE = 8;

/** Moves an open list so that all of it is on the page: sideways, or above its button when there is more room; what is still too long scrolls. */
function intoView(pop: HTMLElement, button: HTMLElement): void {
  const r = pop.getBoundingClientRect();
  // Not `innerWidth`: on a phone that grows with what sticks out.
  const width = document.documentElement.clientWidth;
  if (r.right > width - EDGE) pop.style.marginLeft = `${width - EDGE - r.right}px`;
  else if (r.left < EDGE) pop.style.marginRight = `${r.left - EDGE}px`;
  const at = button.getBoundingClientRect();
  const [above, below] = [at.top - 2 * EDGE, innerHeight - at.bottom - 2 * EDGE];
  if (r.height <= below) return;
  if (above > below) {
    pop.style.top = 'auto';
    pop.style.bottom = `calc(100% + ${EDGE / 2}px)`;
  }
  pop.style.maxHeight = `${Math.max(above, below)}px`;
}

/** Closes something when anything else is pressed, or Escape is. */
export function useDismiss(open: boolean, close: () => void, within: { current: HTMLElement | null }): void {
  const now = useRef(close);
  now.current = close;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (!within.current?.contains(e.target as Node)) now.current();
    };
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') now.current();
    };
    // A press in the frame of the game is not heard here, but the page loses the keyboard to it.
    const gone = (): void => now.current();
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc);
    addEventListener('blur', gone);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', esc);
      removeEventListener('blur', gone);
    };
  }, [open, within]);
}

interface MenuButtonProps {
  /** What the button and its list are called, for whoever cannot see the icon. */
  label: string;
  class?: string;
  /** What the button shows. */
  children: ComponentChildren;
  /** Asked for when the list opens, so that it says what can be done now. */
  items(): readonly MenuItem[];
  /** The list hangs from the right edge of the button and not from the left. */
  right?: boolean;
}

export function MenuButton({ label, class: cls, children, items, right }: MenuButtonProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = (back: boolean): void => {
    setOpen(false);
    if (back) button.current?.focus();
  };
  useDismiss(open, () => close(box.current?.contains(document.activeElement) ?? false), box);
  useLayoutEffect(() => {
    const pop = box.current?.querySelector<HTMLElement>('.menu');
    if (!open || !pop) return;
    if (button.current) intoView(pop, button.current);
    pop.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  }, [open]);
  const onKeys = (e: KeyboardEvent): void => {
    if (!open) return;
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('.menu button:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
    if (e.key === 'Tab') setOpen(false);
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    all.at(to % all.length)?.focus();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys of the buttons inside it come up to here
    <div class="menu-box" ref={box} onKeyDown={onKeys}>
      <button type="button" class={cls} ref={button} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        {children}
      </button>
      {open ? (
        <ul class={`menu pop${right ? ' right' : ''}`} aria-label={label}>
          {items().map((x) => (
            <li key={x.title} class={x.apart ? 'apart' : undefined}>
              <button
                type="button"
                aria-pressed={x.pressed}
                disabled={x.disabled}
                onClick={() => {
                  close(true);
                  x.run();
                }}
              >
                {x.icon ? <x.icon /> : <span class="no-icon" />}
                <span class="name">{x.title}</span>
                {x.keys ? <kbd>{keysText(x.keys)}</kbd> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
