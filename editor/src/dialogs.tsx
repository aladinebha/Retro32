/** Small dialogs: ask yes or no, ask for a short text. The safe answer has the focus, Escape cancels, Tab stays inside, the page behind cannot be reached. */
import type { RefObject } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';

export function useEscape(close: () => void): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', on);
    return () => document.removeEventListener('keydown', on);
  }, [close]);
}

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]';

/** What Tab can reach inside `root` now: shown, not disabled, not taken out of the tab order. */
function tabbable(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (e) => !(e as HTMLButtonElement).disabled && e.tabIndex >= 0 && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden',
  );
}

/**
 * Takes the page behind a dialog out of reach: no focus, no clicks, no screen reader cursor. The dialog's ancestors stay, and so do the messages
 * (`.toasts`), which can have something to say while a dialog is open. Returns what puts it all back.
 */
function hideBehind(dialog: HTMLElement): () => void {
  const hidden: HTMLElement[] = [];
  for (let node: HTMLElement | null = dialog; node?.parentElement && node !== document.body; node = node.parentElement) {
    for (const sibling of [...node.parentElement.children]) {
      if (sibling === node || !(sibling instanceof HTMLElement) || sibling.inert || sibling.matches('.toasts, script, style, link')) continue;
      sibling.inert = true;
      hidden.push(sibling);
    }
  }
  return () => {
    for (const h of hidden) h.inert = false;
  };
}

/** The dialogs that are open, the last on top: only the top one answers Tab. */
const openDialogs: HTMLElement[] = [];

/**
 * Makes a dialog hold the keyboard while it is open. The page behind it is inert, Tab and Shift+Tab go around inside it (also when the focus
 * was lost to the page by a click on the backdrop), `first` has the focus before the browser paints (so that a key pressed the moment it shows
 * goes to the dialog and not to the page behind it), and when it closes the focus goes back to where it was.
 */
export function useModal(dialog: RefObject<HTMLElement | null>, first: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const box = dialog.current;
    if (!box) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    const release = hideBehind(box);
    openDialogs.push(box);
    const target = first.current ?? tabbable(box)[0] ?? box;
    target.focus();
    if (target instanceof HTMLInputElement) target.select();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab' || openDialogs[openDialogs.length - 1] !== box) return;
      const list = tabbable(box);
      const start = list[0];
      const end = list[list.length - 1];
      const at = document.activeElement;
      if (!start || !end) {
        e.preventDefault();
        box.focus();
      } else if (!box.contains(at)) {
        e.preventDefault();
        (e.shiftKey ? end : start).focus();
      } else if (e.shiftKey && at === start) {
        e.preventDefault();
        end.focus();
      } else if (!e.shiftKey && at === end) {
        e.preventDefault();
        start.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      openDialogs.splice(openDialogs.indexOf(box), 1);
      release();
      if (before?.isConnected) before.focus();
    };
  }, []);
}

export function Confirm(props: { title: string; text: string; action: string; danger?: boolean; onCancel(): void; onConfirm(): void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useModal(dialog, cancel);
  useEscape(props.onCancel);
  return (
    <div class="scrim">
      <div class="dialog" ref={dialog} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text">
        <h2 id="confirm-title">{props.title}</h2>
        <p id="confirm-text">{props.text}</p>
        <div class="row end">
          <button type="button" ref={cancel} onClick={props.onCancel}>
            Cancel
          </button>
          <button type="button" class={props.danger === false ? 'primary' : 'danger'} onClick={props.onConfirm}>
            {props.action}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Prompt(props: { title: string; label: string; initial: string; action: string; max?: number; onCancel(): void; onSubmit(text: string): void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useModal(dialog, input);
  useEscape(props.onCancel);
  const submit = (): void => {
    const text = input.current?.value.trim() ?? '';
    if (text !== '') props.onSubmit(text);
  };
  return (
    <div class="scrim">
      <div class="dialog" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="prompt-title">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <h2 id="prompt-title">{props.title}</h2>
          <label class="field">
            <span>{props.label}</span>
            <input ref={input} type="text" defaultValue={props.initial} maxLength={props.max ?? 128} autoComplete="off" />
          </label>
          <div class="row end">
            <button type="button" onClick={props.onCancel}>
              Cancel
            </button>
            <button type="submit" class="primary">
              {props.action}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
