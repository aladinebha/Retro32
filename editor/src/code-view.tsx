/** What the screens of an open text share, a script or a dialogue: the code editor, which loads when it is first needed, the list of problems, and the keys a phone lacks. */
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CodeOptions, CodeView } from './code-editor.ts';
import { IconRedo, IconUndo } from './icons.tsx';
import { type Problem, scriptName } from './script-model.ts';
import type { BufferState, TextBuffer } from './text-buffer.ts';
import { messageOf } from './toasts.ts';
import { useStore } from './use-store.ts';

export interface OpenText {
  state: BufferState;
  slot: RefObject<HTMLDivElement | null>;
  view: RefObject<CodeView | undefined>;
  ready: boolean;
  failed: string | undefined;
}

/**
 * Shows the text of a buffer in the code editor, and what is wrong with it. `options` are read when the editor is made. `shown` says whether its place
 * is on the screen: a text that is not seen cannot take the cursor.
 */
export function useCodeView(buffer: TextBuffer, shown: boolean, options: Omit<CodeOptions, 'text' | 'onChange'>): OpenText {
  const s = useStore(buffer.state);
  const slot = useRef<HTMLDivElement>(null);
  const view = useRef<CodeView | undefined>(undefined);
  /** The place in the text that somebody asked for last and was taken to: coming back later leaves the cursor where it is. */
  const went = useRef<unknown>(undefined);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | undefined>(undefined);

  // CodeMirror is a part of the page that loads when it is first needed.
  useEffect(() => {
    let dead = false;
    import('./code-editor.ts').then(
      (m) => {
        const el = slot.current;
        if (dead || !el) return;
        view.current = m.createCodeView(el, { ...options, text: buffer.state.get().text, onChange: (text) => buffer.type(text) });
        setReady(true);
      },
      (e) => {
        if (!dead) setFailed(messageOf(e));
      },
    );
    return () => {
      dead = true;
      view.current?.destroy();
      view.current = undefined;
    };
  }, [buffer]);

  // The editor shows the buffer's text when the buffer says it was replaced (a text was opened, an undo changed it).
  useEffect(() => {
    if (ready) view.current?.setText(buffer.state.get().text);
  }, [ready, buffer, s.epoch]);
  // The problems fit the text they were found in; while the person has typed on since, the editor keeps the ones it has (it moves them along).
  useEffect(() => {
    if (!ready) return;
    const cur = buffer.state.get();
    const v = view.current;
    if (v && cur.checked !== undefined && v.text() === cur.checked) v.setProblems(cur.problems.filter((p) => p.file === undefined));
  }, [ready, buffer, s.epoch, s.problems, s.checked]);
  useEffect(() => {
    if (ready && shown && s.at && s.at !== went.current) {
      went.current = s.at;
      view.current?.reveal(s.at.line, s.at.column);
    }
  }, [ready, shown, s.epoch, s.at]);
  return { state: s, slot, view, ready, failed };
}

export function CodeSlot({ text }: { text: OpenText }) {
  return (
    <div class="code-slot" ref={text.slot}>
      {text.ready || text.failed ? null : <p class="muted center">Loading the code editor…</p>}
      {text.failed ? <p class="muted center">The code editor could not be loaded: {text.failed}</p> : null}
    </div>
  );
}

/** What was found in the text; a press goes there, or to the other text that it is in. `children` stand under the list. */
export function ProblemList({ text, onOther, children }: { text: OpenText; onOther?(p: Problem & { file: string }): void; children?: ComponentChildren }) {
  const { problems, checked, text: shown } = text.state;
  if (problems.length === 0) return null;
  const place = (p: Problem): string => {
    const at = p.column > 1 || p.code !== '' ? `${p.line}:${p.column}` : `Line ${p.line}`;
    return p.file === undefined ? at : `${scriptName(p.file)} ${at}`;
  };
  const go = (p: Problem): void => (p.file === undefined ? text.view.current?.reveal(p.line, p.column) : onOther?.({ ...p, file: p.file }));
  return (
    <section class={`problems${checked === shown ? '' : ' stale'}`} aria-label="Problems">
      <ul>
        {problems.map((p, i) => (
          <li key={`${p.file ?? ''}:${p.line}:${p.column}:${p.code}:${i}`} class={p.severity === 'warning' ? 'hint' : undefined}>
            {p.line > 0 ? (
              <button type="button" onClick={() => go(p)}>
                <span class="where">{place(p)}</span>
                <span class="what">{p.message}</span>
                <span class="code-id">{p.code}</span>
              </button>
            ) : (
              <p>
                <span class="what">{p.message}</span>
                <span class="code-id">{p.code}</span>
              </p>
            )}
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}

/** A tap on a key must not take the focus from the text, or the keyboard goes away. */
export const keepFocus = (e: MouseEvent): void => e.preventDefault();

/** The keys that a phone's keyboard makes hard to reach, with undo and redo of the typing in front. */
export function KeyRow({ text, children }: { text: OpenText; children: ComponentChildren }) {
  return (
    <div class="keys">
      <button type="button" aria-label="Undo typing" title="Undo typing" onMouseDown={keepFocus} onClick={() => text.view.current?.undo()}>
        <IconUndo />
      </button>
      <button type="button" aria-label="Redo typing" title="Redo typing" onMouseDown={keepFocus} onClick={() => text.view.current?.redo()}>
        <IconRedo />
      </button>
      {children}
    </div>
  );
}
