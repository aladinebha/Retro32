/** The notes of a project (ADR 0048): the list beside the dialogues, and the open one as plain text. */
import { fileKind, textOf } from '@retro32/commands';
import { useState } from 'preact/hooks';
import { Prompt } from '../../dialogs.tsx';
import type { Edits } from '../../edit.ts';
import type { EditorHost } from '../../host.ts';
import { IconPen, IconPlus, IconTrash } from '../../icons.tsx';
import { type Sent, TextBuffer } from '../../text-buffer.ts';
import type { EditorUi } from '../../ui-state.ts';
import { useSelected, useStore } from '../../use-store.ts';

const fileOf = (name: string): string => `plan/${name}.md`;

export const notesIn = (host: Pick<EditorHost, 'files'>): string[] =>
  [...host.files.keys()].flatMap((path) => (fileKind(path) === 'note' ? [path.slice('plan/'.length, -'.md'.length)] : [])).sort();

/** The note that is open: what is typed goes into the project a moment later, like every text. */
export class NoteBuffer extends TextBuffer {
  protected stored(name: string): string | undefined {
    return textOf(this.host.files, fileOf(name));
  }
  protected async send(name: string, text: string): Promise<Sent> {
    await this.host.call('note.write', { name, text });
    return { problems: [] };
  }
  protected async look(): Promise<readonly []> {
    return [];
  }
}

export function NoteList({ host, ui, edits, buffer }: { host: EditorHost; ui: EditorUi; edits: Edits; buffer: NoteBuffer }) {
  useSelected(host.state, (s) => s.revision);
  const open = useSelected(buffer.state, (s) => s.path);
  const [languages, onMap, noting] = [useStore(ui.languages), useStore(ui.map), useStore(ui.noting)];
  const [renaming, setRenaming] = useState<string | undefined>(undefined);
  const names = notesIn(host);
  return (
    <>
      <h3 class="story-title">Notes</h3>
      <p class="muted">For yourself: the world, ideas, what is still open. They stay in the project and never go into the game.</p>
      <ul class="script-list" aria-label="Notes">
        {names.map((name) => {
          const here = name === open && noting && !onMap && !languages;
          return (
            <li key={name} class={here ? 'selected' : ''}>
              <button type="button" class="script-open" aria-current={here ? 'true' : undefined} onClick={() => void edits.openNote(name)}>
                <span class="name">{name}</span>
              </button>
              <button type="button" class="icon" aria-label={`Rename the note ${name}`} title="Rename" onClick={() => setRenaming(name)}>
                <IconPen />
              </button>
              <button type="button" class="icon" aria-label={`Delete the note ${name}`} title="Delete" onClick={() => void edits.deleteNote(name)}>
                <IconTrash />
              </button>
            </li>
          );
        })}
      </ul>
      <div class="toolbar">
        <button type="button" onClick={() => ui.asking.set('note')}>
          <IconPlus /> New note
        </button>
      </div>
      {renaming === undefined ? null : (
        <Prompt
          title={`Rename ${renaming}`}
          label="Name"
          initial={renaming}
          action="Rename"
          max={64}
          onCancel={() => setRenaming(undefined)}
          onSubmit={(name) => {
            setRenaming(undefined);
            void edits.renameNote(renaming, name);
          }}
        />
      )}
    </>
  );
}

export function NoteScreen({ buffer, hidden }: { buffer: NoteBuffer; hidden: boolean }) {
  const s = useStore(buffer.state);
  const said = s.error ? `Not saved: ${s.error}` : s.dirty || s.saving ? 'Saving…' : 'Kept in the project';
  return (
    <section class="code note" aria-label="Note" hidden={hidden}>
      <header class="code-head">
        <h2 class="code-name">{s.path}</h2>
        <output class={`code-status ${s.error ? 'error' : 'ok'}`}>{said}</output>
      </header>
      <textarea
        aria-label={`Text of the note ${s.path}`}
        // Another text from outside (another note, an undo) is another box.
        key={s.epoch}
        defaultValue={s.text}
        maxLength={200_000}
        placeholder="What is this place, who lives there, and what do they want?"
        onInput={(e) => buffer.type(e.currentTarget.value)}
      />
    </section>
  );
}
