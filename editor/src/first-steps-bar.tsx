/** The bar over a project that was made from a game: a few small things to change first, each with a button that goes there. */
import { useState } from 'preact/hooks';
import type { FirstStep } from './examples.ts';
import type { Place } from './first-steps.ts';
import { IconClose } from './icons.tsx';

interface FirstStepsProps {
  steps: readonly FirstStep[];
  /** There is room for a word about what this is before a step is chosen. */
  wide: boolean;
  onGo(place: Place): void;
  onClose(): void;
}

export function FirstStepsBar({ steps, wide, onGo, onClose }: FirstStepsProps) {
  const [at, setAt] = useState<FirstStep | undefined>(undefined);
  return (
    <section class="first-steps" aria-label="First steps">
      <div class="first-row">
        <h2>Change first</h2>
        <ul>
          {steps.map((s) => (
            <li key={s.title}>
              <button
                type="button"
                aria-pressed={s === at}
                onClick={() => {
                  setAt(s);
                  onGo(s.go);
                }}
              >
                {s.title}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" class="icon" aria-label="Close the first steps" title="Close" onClick={onClose}>
          <IconClose />
        </button>
      </div>
      <p aria-live="polite">{at?.text ?? (wide ? 'This game is yours now. Press Play to try it, then change one thing and play it again.' : '')}</p>
    </section>
  );
}

const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));

/**
 * Brings a field of a panel into view and marks it for a moment. `focus` also gives it the keyboard. The panel may only be about to appear,
 * and the part of the inspector that has the field may be folded (`part` is its title), so this waits for a little while; the answer is
 * whether the field was there.
 */
export async function pointAt(id: string, focus: boolean, part?: string): Promise<boolean> {
  for (let tries = 0; tries < 90; tries++) {
    const input = document.getElementById(id);
    if (input) {
      const row = input.closest('.field-row, li') ?? input;
      const panel = input.closest('.panel-body');
      if (panel) panel.scrollTop += row.getBoundingClientRect().top - panel.getBoundingClientRect().top - (panel.clientHeight - row.clientHeight) / 2;
      if (focus) {
        input.focus({ preventScroll: true });
        if (input instanceof HTMLInputElement) input.select();
      }
      row.classList.remove('pointed');
      await frame();
      row.classList.add('pointed');
      return true;
    }
    const title = part === undefined ? null : document.getElementById(part);
    if (title?.getAttribute('aria-expanded') === 'false') title.click();
    await frame();
  }
  return false;
}
