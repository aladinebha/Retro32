/** The window that begins a project: games to start from, each with a picture of it, and empty projects. */
import { useRef, useState } from 'preact/hooks';
import { useEscape, useModal } from '../dialogs.tsx';
import { EXAMPLE_INFO, type Kind, TEMPLATES } from '../examples.ts';

interface NewProjectProps {
  onClose(): void;
  onCreate(name: string, kind: Kind): void;
  /** `name` is empty when the copy keeps the name of the game. */
  onCopy(exampleId: string, name: string): void;
}

export function NewProject({ onClose, onCreate, onCopy }: NewProjectProps) {
  const [name, setName] = useState('');
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // With a finger, a field that has the focus would open the keyboard over the games.
  useModal(dialog, matchMedia('(pointer: coarse)').matches ? dialog : input);
  useEscape(onClose);
  return (
    <div class="scrim">
      <div class="dialog gallery" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="new-title">
        <h2 id="new-title">New project</h2>
        <label class="field">
          <span>Name</span>
          <input ref={input} type="text" value={name} placeholder="My game" maxLength={128} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <h3>Start from a game</h3>
        <ul class="choices games">
          {EXAMPLE_INFO.map((e) => (
            <li key={e.id}>
              <button type="button" class="choice game" onClick={() => onCopy(e.id, name)}>
                <img src={`./gallery/${e.id}.png`} alt="" loading="lazy" width="512" height="384" />
                <strong>{e.title}</strong>
                <span class="badge">{e.genre}</span>
                <span class="muted">{e.blurb}</span>
                <span class="muted change">To change first: {e.steps.map((s) => s.title.charAt(0).toLowerCase() + s.title.slice(1)).join(', ')}.</span>
              </button>
            </li>
          ))}
        </ul>
        <h3>Or start empty</h3>
        <ul class="choices">
          {TEMPLATES.map((t) => (
            <li key={t.kind}>
              <button type="button" class="choice" onClick={() => onCreate(name, t.kind)}>
                <strong>{t.title}</strong>
                <span class="muted">{t.blurb}</span>
              </button>
            </li>
          ))}
        </ul>
        <div class="row end">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
