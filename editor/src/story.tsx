/** The story editor's screens: the dialogues and characters beside the scene tree, and the open dialogue, as text, over the viewport. */
import { storyOf } from '@retro32/commands';
import { loops } from '@retro32/protocol/sound';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { soundOf } from './asset-model.ts';
import { Thumb } from './assets.tsx';
import type { Lines } from './code-editor.ts';
import { CodeSlot, KeyRow, keepFocus, type OpenText, ProblemList, useCodeView } from './code-view.tsx';
import { Prompt } from './dialogs.tsx';
import type { Edits } from './edit.ts';
import type { EditorHost } from './host.ts';
import { IconGlobe, IconHelp, IconMap, IconPen, IconPlay, IconPlus, IconTrash } from './icons.tsx';
import { type NoteBuffer, NoteList } from './places/story/notes.tsx';
import { assetsOf, nameList, sceneOf } from './project-view.ts';
import { AssetSelect } from './schema-form.tsx';
import type { StoryBuffer } from './story-buffer.ts';
import { type CharacterEntry, characterEntries, type DialogueEntry, dialogueEntries, passagesIn, speakerNear, wordsNow } from './story-model.ts';
import type { BufferState } from './text-buffer.ts';
import type { EditorUi } from './ui-state.ts';
import { useMedia, useSelected, useStore } from './use-store.ts';
import { DeclareButtons, VariableList } from './variables.tsx';

const pathOf = (s: BufferState): string | undefined => s.path;
const refusedOf = (s: BufferState): boolean => s.refused;
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

function noteOf(d: DialogueEntry): string {
  const where =
    d.players.length > 0 ? `shown by ${nameList(d.players.slice(0, 3))}` : d.before.length > 0 ? `follows ${nameList(d.before.slice(0, 3))}` : 'not shown yet';
  return `${count(d.lines, 'line')}, ${count(d.passages, 'passage')} · ${where}`;
}

type Asking = { title: string; label: string; initial: string; action: string; done(text: string): void };

/** The dialogues and the characters of the project. */
export function StoryList({ host, ui, buffer, notes, edits }: { host: EditorHost; ui: EditorUi; buffer: StoryBuffer; notes: NoteBuffer; edits: Edits }) {
  useStore(host.state);
  const open = useSelected(buffer.state, pathOf);
  // A text that is refused, or no longer is, changes what is a draft.
  useSelected(buffer.state, refusedOf);
  const { scene: sceneId } = useStore(ui.selection);
  const languages = useStore(ui.languages);
  const onMap = useStore(ui.map) && !languages;
  const noting = useStore(ui.noting);
  const shown = onMap || noting || languages ? undefined : open;
  const [asking, setAsking] = useState<Asking | undefined>(undefined);
  const dialogues = dialogueEntries(host.project);
  const characters = characterEntries(host.project);
  const drafts = new Set(buffer.drafts.dialogues);
  const scene = sceneOf(host.project, sceneId);
  const isShown = scene?.entities.some((e) => e.components.DialoguePlayer !== undefined) ?? true;
  const ask = (a: Asking) => (): void => setAsking(a);
  return (
    <div class="panel-body tree-panel story-list">
      <div class="toolbar">
        <button
          type="button"
          aria-pressed={onMap}
          title="Chapters, quests and endings, and what is missing"
          onClick={() => {
            ui.languages.set(false);
            ui.map.set(!onMap);
          }}
        >
          <IconMap /> Map
        </button>
        <button type="button" aria-pressed={languages} title="Translations, and recordings of what is said" onClick={() => ui.languages.set(!languages)}>
          <IconGlobe /> Languages
        </button>
        <button type="button" onClick={() => ui.asking.set('dialogue')}>
          <IconPlus /> New dialogue
        </button>
      </div>
      {dialogues.length === 0 ? (
        <p class="muted">
          Tell a story, or let people in your game talk. A dialogue is written like a play: a name, a colon, and what is said. Press New dialogue to see how.
        </p>
      ) : (
        <ul class="script-list" aria-label="Dialogues">
          {dialogues.map((d) => (
            <li key={d.id} class={d.id === shown ? 'selected' : ''}>
              <button type="button" class="script-open" aria-current={d.id === shown ? 'true' : undefined} onClick={() => void edits.openDialogue(d.id)}>
                <span class="name">{d.id}</span>
                {drafts.has(d.id) ? <span class="note warn">has a mistake: the game plays the text before it</span> : <span class="note">{noteOf(d)}</span>}
              </button>
              <button
                type="button"
                class="icon"
                aria-label={`Rename ${d.id}`}
                title="Rename"
                onClick={ask({
                  title: `Rename ${d.id}`,
                  label: 'Name',
                  initial: d.id,
                  action: 'Rename',
                  done: (name) => void edits.renameDialogue(d.id, name),
                })}
              >
                <IconPen />
              </button>
              <button type="button" class="icon" aria-label={`Delete ${d.id}`} title="Delete" onClick={() => void edits.deleteDialogue(d.id)}>
                <IconTrash />
              </button>
            </li>
          ))}
        </ul>
      )}
      {dialogues.length > 0 && !isShown && open === undefined ? (
        <section class="story-player" aria-label="Show dialogues in this scene">
          <p class="muted">Nothing in the scene {scene?.name} shows dialogues yet.</p>
          <ShowButtons edits={edits} dialogue={dialogues[0]?.id} />
        </section>
      ) : null}
      <h3 class="story-title">Characters</h3>
      {characters.length === 0 ? <p class="muted">Whoever says something becomes a character.</p> : null}
      <ul class="characters" aria-label="Characters">
        {characters.map((c) => (
          <Character key={c.id} character={c} host={host} edits={edits} />
        ))}
      </ul>
      <div class="toolbar">
        <button type="button" onClick={() => ui.asking.set('character')}>
          <IconPlus /> New character
        </button>
      </div>
      <NoteList host={host} ui={ui} edits={edits} buffer={notes} />
      <h3 class="story-title">Variables</h3>
      <VariableList project={host.project} edits={edits} />
      {asking ? (
        <Prompt
          {...asking}
          max={64}
          onCancel={() => setAsking(undefined)}
          onSubmit={(text) => {
            setAsking(undefined);
            asking.done(text);
          }}
        />
      ) : null}
    </div>
  );
}

function ShowButtons({ edits, dialogue }: { edits: Edits; dialogue: string | undefined }) {
  return (
    <div class="row">
      <button type="button" title="Places, people, words and choices fill the screen" onClick={() => void edits.showDialogue('stage', dialogue)}>
        On the whole screen
      </button>
      <button type="button" title="Words and choices in a box over the running game" onClick={() => void edits.showDialogue('box', dialogue)}>
        In a box over the game
      </button>
    </div>
  );
}

function Character({ character: c, host, edits }: { character: CharacterEntry; host: EditorHost; edits: Edits }) {
  const sheets = assetsOf(host.project, 'atlas').filter((a) => a.font === undefined);
  const sheet = sheets.find((a) => a.id === c.atlas);
  // Only what is over at once can be a voice.
  const sounds = assetsOf(host.project, 'sound').filter((a) => a.id === c.voice || !loops(soundOf(a)));
  return (
    <li>
      {sheet ? <Thumb asset={sheet} side={40} host={host} /> : <span class="thumb-box" aria-hidden="true" />}
      <input
        type="text"
        class="character-name"
        id={`name-of-${c.id}`}
        aria-label={`Name of ${c.id}`}
        // Another name (an undo, a change by an agent) is another box.
        key={c.name}
        defaultValue={c.name}
        maxLength={64}
        autoComplete="off"
        onChange={(e) => {
          const name = e.currentTarget.value.trim();
          if (name === '' || name === c.name) e.currentTarget.value = c.name;
          else void edits.setCharacter(c.id, { name });
        }}
      />
      <input
        type="color"
        aria-label={`Colour of ${c.name}`}
        title="The colour of the name"
        value={(c.color ?? '#ffffff').slice(0, 7)}
        onChange={(e) => void edits.setCharacter(c.id, { color: e.currentTarget.value })}
      />
      <button type="button" class="icon" aria-label={`Delete ${c.name}`} title="Delete" onClick={() => void edits.deleteCharacter(c.id)}>
        <IconTrash />
      </button>
      <label class="sr-only" for={`sheet-of-${c.id}`}>
        Pictures of {c.name}, who has {count(c.lines, 'line')}
      </label>
      <AssetSelect
        id={`sheet-of-${c.id}`}
        value={c.atlas}
        assets={sheets}
        none="(no pictures)"
        optional
        onCommit={(next) => void edits.setCharacter(c.id, { atlas: typeof next === 'string' ? next : null })}
      />
      {sounds.length > 0 ? (
        <>
          <label class="sr-only" for={`voice-of-${c.id}`}>
            Voice of {c.name}: a short sound that is heard while the words are written
          </label>
          <AssetSelect
            id={`voice-of-${c.id}`}
            value={c.voice}
            assets={sounds}
            none="(no voice)"
            optional
            onCommit={(next) => void edits.setCharacter(c.id, { voice: typeof next === 'string' ? next : null })}
          />
        </>
      ) : null}
    </li>
  );
}

// -- the open dialogue ---------------------------------------------------------------------------------

function statusOf(s: BufferState): { text: string; tone: 'ok' | 'busy' | 'warn' | 'error' } {
  if (s.error) return { text: `Not saved: ${s.error}`, tone: 'error' };
  if (s.refused) return { text: `${count(s.problems.length, 'mistake')}, kept as a draft`, tone: 'error' };
  if (s.dirty || s.saving) return { text: 'Saving…', tone: 'busy' };
  if (s.checking) return { text: 'Checking…', tone: 'busy' };
  if (s.problems.length > 0) return { text: count(s.problems.length, 'hint'), tone: 'warn' };
  return { text: 'No mistakes', tone: 'ok' };
}

type Who = { id: string; label: string };
/** What can be put into the text with a press, for whoever does not know the words yet. */
const SNIPPETS: readonly { label: string; title: string; lines(who: Who): Lines }[] = [
  { label: 'Line', title: 'Somebody says something', lines: (w) => ({ before: `${w.label}: `, selected: 'Hello!', after: '' }) },
  {
    label: 'Choice',
    title: 'The player picks an answer',
    lines: (w) => ({ before: '- ', selected: 'Yes', after: `\n  ${w.label}: Good.\n- No\n  ${w.label}: Too bad.` }),
  },
  { label: 'Passage', title: 'A new part of the story, which choices and arrows can go to', lines: () => ({ before: '\n== ', selected: 'next', after: '\n' }) },
  { label: 'Go to', title: 'Goes to a passage', lines: () => ({ before: '-> ', selected: '', after: '', suggest: true }) },
  { label: 'Background', title: 'The place behind everything', lines: () => ({ before: '[background ', selected: '', after: ']', suggest: true }) },
  { label: 'Show', title: 'Somebody comes: who, with which face, and where', lines: () => ({ before: '[show ', selected: '', after: ']', suggest: true }) },
  { label: 'Hide', title: 'Somebody goes', lines: () => ({ before: '[hide ', selected: '', after: ']', suggest: true }) },
  { label: 'Sound', title: 'Something is heard', lines: () => ({ before: '[sound ', selected: '', after: ']', suggest: true }) },
  { label: 'Music', title: 'Other music from here on', lines: () => ({ before: '[music ', selected: '', after: ']', suggest: true }) },
  { label: 'Remember', title: 'Remembers something, to ask for it later', lines: () => ({ before: '[set ', selected: 'has_key', after: ']' }) },
  {
    label: 'If',
    title: 'Only when something is so',
    lines: (w) => ({ before: '[if ', selected: 'has_key', after: `]\n  ${w.label}: You have the key!\n[else]\n  ${w.label}: The door is locked.` }),
  },
  { label: 'Pause', title: 'Waits for a moment', lines: () => ({ before: '[wait ', selected: '1', after: ']' }) },
  { label: 'Save', title: 'Keeps the game: whoever comes back goes on here', lines: () => ({ before: '[save]', selected: '', after: '' }) },
];

const HOW: readonly (readonly [string, string])[] = [
  ['Mia: Hello!', 'Mia says it'],
  ['Mia (happy): Hello!', 'with a happy face'],
  ['The sun goes down.', 'told by nobody'],
  ['- Yes, please! -> tea', 'an answer to pick; it goes to the passage tea'],
  ['== tea', 'a passage begins here'],
  ['-> tea', 'goes to the passage; to another dialogue with -> chapter-2/start'],
  ['[background garden rain]', 'the place behind everything'],
  ['[show mia happy left]', 'Mia comes; [hide mia] and [hide all]'],
  ['[sound bell]', 'something is heard; [music calm] and [music none] change the music'],
  ['[set has_key]', 'remembers something; [add coins 1] counts'],
  ['[if has_key] -> gate', 'only when it is so; or with indented lines below, and [else]'],
  ['[if the-gate is done]', 'only when the chapter, quest or ending on the map is done'],
  ['You have {coins} coins.', 'shows what was counted'],
  ['[event open-door]', 'tells the scripts of the game'],
  ['[wait 1]  [scene cave]  [end]', 'a pause, another scene, the end'],
  ['[scene cave at Door]', 'the player comes in at the thing called Door'],
  ['[save]', 'keeps the game: whoever comes back goes on here'],
  ['# an idea', 'a note that nobody sees'],
];

/** The open dialogue: its text, what is wrong with it, and what helps to write it. `onPlay` plays from the line with the cursor. */
export function StoryScreen(p: { host: EditorHost; buffer: StoryBuffer; edits: Edits; hidden: boolean; onPlay(line: number): void }) {
  const { host, buffer, edits } = p;
  useStore(host.state);
  const wide = useMedia('(min-width: 900px)');
  const words = useMemo(() => wordsNow(() => ({ project: host.project, dialogue: buffer.path })), [host, buffer]);
  const text = useCodeView(buffer, !p.hidden, { label: 'Dialogue', describedBy: 'story-help', story: words });
  // Whoever opens a dialogue wants to write; on a phone the keyboard would cover half of the text, so there it waits for a tap.
  useEffect(() => {
    if (wide && text.ready && !p.hidden) text.view.current?.focus();
  }, [text.ready, text.state.path, p.hidden]);
  const { state: s } = text;
  const [help, setHelp] = useState(false);
  const status = statusOf(s);
  const { characters } = storyOf(host.project);
  // The names are drawn in the colours of the characters.
  useEffect(() => text.view.current?.repaint(), [characters, text.ready]);
  const entry = dialogueEntries(host.project).find((d) => d.id === s.path);
  const put = (make: (who: Who) => Lines): void => {
    const v = text.view.current;
    v?.insertLines(make(speakerNear(v.text(), v.line(), words())));
  };
  const bar = (
    <KeyRow text={text}>
      {SNIPPETS.map((x) => (
        <button key={x.label} type="button" class="word" title={x.title} onMouseDown={keepFocus} onClick={() => put(x.lines)}>
          {x.label}
        </button>
      ))}
      <PassageSelect text={text} />
      <button
        type="button"
        class="icon"
        aria-label="How to write a dialogue"
        title="How to write a dialogue"
        aria-pressed={help}
        onMouseDown={keepFocus}
        onClick={() => setHelp(!help)}
      >
        <IconHelp />
      </button>
    </KeyRow>
  );
  return (
    <section class="code story" aria-label="Dialogue" hidden={p.hidden}>
      <header class="code-head">
        <h2 class="code-name" title={s.path}>
          {s.path}
        </h2>
        <output class={`code-status ${status.tone}`}>{status.text}</output>
        <button
          type="button"
          class="story-play"
          title="Plays the game from the passage with the cursor"
          onClick={() => p.onPlay(text.view.current?.line() ?? 1)}
        >
          <IconPlay />
          <span>Play from here</span>
        </button>
      </header>
      <p class="sr-only" id="story-help">
        Every line is one step of the story. Tab indents. To leave the text with the keyboard, press Escape and then Tab.
      </p>
      {wide ? bar : null}
      {help ? (
        <section class="story-how" aria-label="How to write a dialogue">
          <dl>
            {HOW.map(([write, does]) => (
              <div key={write}>
                <dt>
                  <code>{write}</code>
                </dt>
                <dd>{does}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      <CodeSlot text={text} />
      <ProblemList text={text}>
        <DeclareButtons problems={s.problems} edits={edits} />
        {s.problems.some((x) => x.about === 'picture') ? (
          <div class="row">
            <button type="button" onClick={() => void edits.drawPictures().then(() => wide && text.view.current?.focus())}>
              Draw plain pictures
            </button>
            <span class="muted">for the people and places that have none, until you have your own.</span>
          </div>
        ) : null}
        {s.problems.some((x) => x.about === 'sound') ? (
          <div class="row">
            <button type="button" onClick={() => void edits.bringSounds().then(() => wide && text.view.current?.focus())}>
              Add the missing sounds
            </button>
            <span class="muted">from those that come with the engine.</span>
          </div>
        ) : null}
      </ProblemList>
      {entry && entry.players.length === 0 && entry.before.length === 0 ? (
        <section class="story-hint" aria-label="Show this dialogue">
          <p>Nothing shows this dialogue yet. A script can play it, another dialogue can go there, or it is shown in this scene:</p>
          <ShowButtons edits={edits} dialogue={entry.id} />
        </section>
      ) : null}
      {wide ? null : bar}
    </section>
  );
}

/** Goes to a passage of the text. */
function PassageSelect({ text }: { text: OpenText }) {
  const passages = passagesIn(text.state.text);
  if (passages.length < 2) return null;
  return (
    <select
      aria-label="Go to a passage of the text"
      value=""
      onChange={(e) => {
        const line = Number(e.currentTarget.value);
        e.currentTarget.value = '';
        if (line > 0) text.view.current?.reveal(line, 1);
      }}
    >
      <option value="">Passages…</option>
      {passages.map((x) => (
        <option key={x.line} value={String(x.line)}>
          {x.id}
        </option>
      ))}
    </select>
  );
}
