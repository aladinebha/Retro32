/** Small dialogs: ask yes or no, ask for a short text. The safe answer has the focus, Escape cancels. */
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

export function Confirm(props: { title: string; text: string; action: string; danger?: boolean; onCancel(): void; onConfirm(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  // Focus before the browser paints, so that a key pressed the moment the dialog shows goes to the dialog and not to the page behind it.
  useLayoutEffect(() => cancel.current?.focus(), []);
  useEscape(props.onCancel);
  return (
    <div class="scrim">
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text">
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
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  useEscape(props.onCancel);
  const submit = (): void => {
    const text = input.current?.value.trim() ?? '';
    if (text !== '') props.onSubmit(text);
  };
  return (
    <div class="scrim">
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="prompt-title">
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
