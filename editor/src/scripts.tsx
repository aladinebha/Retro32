/** The script editor's screens: the list of scripts that sits beside the scene tree, and the code view that covers the viewport while a script is open. */
import scriptApi from 'virtual:script-api';
import { useState } from 'preact/hooks';
import { CodeSlot, KeyRow, keepFocus, ProblemList, useCodeView } from './code-view.tsx';
import { Prompt } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconBack, IconPlus, IconTrash } from './icons.tsx';
import type { ScriptBuffer } from './script-buffer.ts';
import { type ScriptEntry, scriptEntries } from './script-model.ts';
import type { BufferState } from './text-buffer.ts';
import { useMedia, useSelected, useStore } from './use-store.ts';
import { DeclareButtons } from './variables.tsx';

const pathOf = (s: BufferState): string | undefined => s.path;

function noteOf(s: ScriptEntry): string {
  const size = `${s.lines} line${s.lines === 1 ? '' : 's'}`;
  if (s.asset === undefined) return `${size} · not an asset yet`;
  if (s.users.length === 0) return `${size} · not used yet`;
  return `${size} · used by ${s.users.length > 2 ? `${s.users.slice(0, 2).join(', ')} and ${s.users.length - 2} more` : s.users.join(', ')}`;
}

/** The scripts of the project: open one, make one, delete one. */
export function ScriptList({ host, buffer, edits }: { host: EditorHost; buffer: ScriptBuffer; edits: Edits }) {
  useStore(host.state);
  const open = useSelected(buffer.state, pathOf);
  const entries = scriptEntries(host.project, host.files);
  const [naming, setNaming] = useState(false);
  return (
    <div class="panel-body tree-panel">
      <div class="toolbar">
        <button type="button" class="primary" onClick={() => setNaming(true)}>
          <IconPlus /> New script
        </button>
      </div>
      {entries.length === 0 ? (
        <p class="muted">
          This project has no scripts yet. Press New script, then give an entity a Script component to run it. Scripts make the game do things: move, collect,
          win.
        </p>
      ) : (
        <ul class="script-list" aria-label="Scripts">
          {entries.map((s) => (
            <li key={s.path} class={s.path === open ? 'selected' : ''}>
              <button type="button" class="script-open" aria-current={s.path === open ? 'true' : undefined} onClick={() => void edits.openScript(s.path)}>
                <span class="name">{s.name}</span>
                <span class="note">{noteOf(s)}</span>
              </button>
              {s.asset === undefined ? (
                <button type="button" aria-label={`Make ${s.name} an asset, so that entities can run it`} onClick={() => void edits.addScriptAsset(s.path)}>
                  Make asset
                </button>
              ) : null}
              <button type="button" class="icon" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => void edits.deleteScript(s.path)}>
                <IconTrash />
              </button>
            </li>
          ))}
        </ul>
      )}
      {naming ? (
        <Prompt
          title="New script"
          label="Name"
          initial="Player"
          action="Create"
          onCancel={() => setNaming(false)}
          onSubmit={(name) => {
            setNaming(false);
            void edits.newScript(name);
          }}
        />
      ) : null}
    </div>
  );
}

function statusOf(s: BufferState): { text: string; tone: 'ok' | 'busy' | 'warn' | 'error' } {
  if (s.error) return { text: `Not saved: ${s.error}`, tone: 'error' };
  if (s.dirty || s.saving) return { text: 'Saving…', tone: 'busy' };
  if (s.checking) return { text: 'Checking…', tone: 'busy' };
  if (s.checkError) return { text: `Not checked: ${s.checkError}`, tone: 'warn' };
  if (s.problems.length > 0) return { text: `${s.problems.length} problem${s.problems.length === 1 ? '' : 's'}`, tone: 'error' };
  return { text: 'No problems', tone: 'ok' };
}

/** The keys a phone's keyboard makes hard to reach: each puts its text at the cursor (a pair puts the cursor between). */
const KEYS: readonly { label: string; text: string; back?: number; name: string }[] = [
  { label: 'Tab', text: '  ', name: 'Indent' },
  { label: '()', text: '()', back: 1, name: 'Parentheses' },
  { label: '{}', text: '{}', back: 1, name: 'Curly braces' },
  { label: '[]', text: '[]', back: 1, name: 'Square brackets' },
  { label: '"', text: '""', back: 1, name: 'Quotes' },
  { label: ';', text: ';', name: 'Semicolon' },
  { label: '.', text: '.', name: 'Dot' },
  { label: '=', text: ' = ', name: 'Equals' },
  { label: '=>', text: ' => ', name: 'Arrow' },
];

/** The open script, over the viewport: its text, what the compiler found in it, and (on a phone) the keys the keyboard lacks. */
export function CodeScreen({ host, buffer, edits }: { host: EditorHost; buffer: ScriptBuffer; edits: Edits }) {
  useStore(host.state);
  const wide = useMedia('(min-width: 900px)');
  const text = useCodeView(buffer, { label: 'Script code', describedBy: 'code-help', apiText: scriptApi });
  const { state: s } = text;
  const status = statusOf(s);
  return (
    <section class="code" aria-label="Script">
      <header class="code-head">
        <button type="button" class="icon" aria-label="Close the script" title="Close the script" onClick={() => void edits.closeScript()}>
          <IconBack />
        </button>
        <h2 class="code-name" title={s.path}>
          {s.path}
        </h2>
        <output class={`code-status ${status.tone}`}>{status.text}</output>
      </header>
      <p class="sr-only" id="code-help">
        Tab indents. To leave the text with the keyboard, press Escape and then Tab.
      </p>
      <CodeSlot text={text} />
      <ProblemList text={text}>
        <DeclareButtons problems={text.state.problems} edits={edits} />
      </ProblemList>
      {wide ? null : (
        <KeyRow text={text}>
          {KEYS.map((k) => (
            <button key={k.label} type="button" aria-label={k.name} onMouseDown={keepFocus} onClick={() => text.view.current?.insert(k.text, k.back)}>
              {k.label}
            </button>
          ))}
        </KeyRow>
      )}
    </section>
  );
}
