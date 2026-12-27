/**
 * The languages of a game (ADR 0059): what there is to read in it, beside what each language has for it, and the recordings of what is said. Loaded when
 * somebody opens it. The words of the game's own language are changed where they stand: here it only has its recordings.
 */
import { gameTexts, languageName, lettersWithoutFont, saidLines, shownIn } from '@retro32/commands';
import { type TextState, type Translation, translationsOf } from '@retro32/protocol/texts';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { soundOf } from '../../asset-model.ts';
import { saveAs } from '../../download.ts';
import { type Icon, IconCheck, IconMore, IconPen, IconPlay, IconPlus, IconSound, IconWarn } from '../../icons.tsx';
import { assetsOf } from '../../project-view.ts';
import { commitKeys } from '../../schema-form.tsx';
import { slugFor } from '../../script-model.ts';
import { ListenButton } from '../../sound-listen.tsx';
import { MenuButton, type MenuItem } from '../../ui/menu.tsx';
import { useVirtual } from '../../ui/virtual.ts';
import { useSelected } from '../../use-store.ts';
import { bringRecordings, bringTable, dropRecording, type Tools, translate } from './language-edits.ts';
import { chosenKeys, countOf, nextKey, offered, type Show, shortName, type Text, textsFor } from './language-model.ts';
import { csvOf, separatorFor, tableOf } from './language-table.ts';

const SOUNDS = 'audio/*,.wav,.mp3,.ogg,.oga,.opus,.m4a,.flac';

const STATE: Readonly<Record<TextState, { icon: Icon; words: string }>> = {
  missing: { icon: IconPen, words: 'Not translated yet' },
  changed: { icon: IconWarn, words: 'The game has other words now' },
  long: { icon: IconWarn, words: 'Too long: the original is shown' },
  done: { icon: IconCheck, words: 'Translated' },
};

/** Lets the person choose files, without a field on the page. */
function chooseFiles(accept: string, many: boolean, then: (files: File[]) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.multiple = many;
  input.hidden = true;
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.remove();
    if (files.length > 0) then(files);
  });
  input.addEventListener('cancel', () => input.remove());
  // Safari opens nothing for a field that is not on the page.
  document.body.append(input);
  input.click();
}

export function LanguagesScreen(p: Tools & { hidden: boolean; onPlay(language: string): void }) {
  const { host, edits } = p;
  useSelected(host.state, (s) => s.revision);
  const { project } = host;
  const others = translationsOf(project);
  const original = typeof project.language === 'string' ? project.language : undefined;
  const [wanted, setOpen] = useState<string | undefined>(others[0]?.id);
  const open = others.find((t) => t.id === wanted);
  const own = original === undefined ? 'The game itself' : shortName(original);
  const progress = useMemo(() => new Map(others.map((t) => [t.id, countOf(textsFor(project, t), 'open')])), [project]);
  const total = gameTexts(project).length;
  const pick = offered(new Set([...others.map((t) => t.id), ...(original === undefined ? [] : [original])]));
  const add = async (id: string): Promise<void> => {
    if (await edits.does('language.add', { id })) setOpen(id);
  };
  return (
    <section class="languages" aria-label="Languages" hidden={p.hidden}>
      <header class="code-head">
        <h2>Languages</h2>
        <fieldset class="lang-tabs">
          <legend class="sr-only">Language</legend>
          <button type="button" aria-pressed={open === undefined} title="What the game is written in, and its recordings" onClick={() => setOpen(undefined)}>
            {own}
          </button>
          {others.map((t) => {
            const left = progress.get(t.id) ?? 0;
            return (
              <button key={t.id} type="button" aria-pressed={open === t} onClick={() => setOpen(t.id)}>
                {shortName(t.id)}
                <span class="note">{left === 0 ? 'done' : `${total - left} of ${total}`}</span>
              </button>
            );
          })}
        </fieldset>
        <select
          class="lang-add"
          aria-label="Add a language"
          value=""
          onChange={(e) => {
            const id = e.currentTarget.value;
            e.currentTarget.value = '';
            if (id !== '') void add(id);
          }}
        >
          <option value="">Add a language</option>
          {pick.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </header>
      {original === undefined || !open ? <Original {...p} own={original} asked={others.length > 0} taken={others} /> : null}
      <Texts key={open?.id ?? ''} {...p} language={open} name={open ? shortName(open.id) : own} />
    </section>
  );
}

/** In which language the project is written: a player sees its name beside the others. */
function Original({ edits, own, asked, taken }: Tools & { own: string | undefined; asked: boolean; taken: readonly Translation[] }) {
  const pick = offered(new Set(taken.map((t) => t.id)));
  return (
    <p class={`lang-own${own === undefined && asked ? ' look' : ''}`}>
      <label for="lang-own">The game is written in</label>
      <select id="lang-own" value={own ?? ''} onChange={(e) => void edits.does('language.original', { id: e.currentTarget.value })}>
        {own === undefined ? (
          <option value="" disabled>
            Not said yet
          </option>
        ) : pick.some((l) => l.id === own) ? null : (
          <option value={own}>{languageName(own)}</option>
        )}
        {pick.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <span class="muted">
        {own === undefined && asked ? 'Players see its name beside the other languages.' : 'Its words are changed in the dialogues and scenes.'}
      </span>
    </p>
  );
}

function Texts(p: Tools & { language: Translation | undefined; name: string; onPlay(language: string): void }) {
  const { host, edits, language, name } = p;
  const { project } = host;
  const texts = useMemo(() => textsFor(project, language), [project, language]);
  const byKey = useMemo(() => new Map(texts.map((t) => [t.key, t])), [texts]);
  const [show, setShow] = useState<Show>(() => (language && countOf(texts, 'open') > 0 ? 'open' : 'all'));
  const [find, setFind] = useState('');
  // A text that is done stays in the list until somebody looks for something else: it would vanish under their hands.
  const [asked, ask] = useState(0);
  const keys = useMemo(() => chosenKeys(texts, show, find), [language?.id, show, find, asked, texts.length]);
  const [selected, setSelected] = useState<string | undefined>(undefined);
  /** The text whose field gets the keyboard: one that was reached from the field before it. */
  const [writing, write] = useState<string | undefined>(undefined);
  const text = selected === undefined ? undefined : byKey.get(selected);
  const id = language?.id;
  const silent = countOf(texts, 'silent');
  const said = texts.some((t) => t.said);
  const letters = useMemo(
    () =>
      language
        ? lettersWithoutFont(
            project,
            Object.values(language.lines).flatMap((l) => l.text ?? []),
          )
        : '',
    [project, language],
  );
  const gone = language ? Object.keys(language.lines).filter((key) => !byKey.has(key)).length : 0;
  const slug = slugFor(String(project.name ?? 'game'), 'game');

  const look = (next: Show): void => {
    setShow(next);
    ask(asked + 1);
  };
  const saveTable = (): void => {
    const lines = texts.map((t) => ({ key: t.key, where: t.where, who: t.who, text: t.text, translation: t.other?.text }));
    saveAs(`${slug}-${id}.csv`, new TextEncoder().encode(tableOf(lines, separatorFor())), 'text/csv');
  };
  const saveReading = (): void => {
    const open = texts.filter((t) => t.said && t.voice === undefined);
    const rows = open.map((t) => [`${t.key}.wav`, t.who ?? '', t.other?.text ?? t.text, t.where]);
    saveAs(
      `${slug}-${id ?? project.language ?? 'lines'}-to-read.csv`,
      new TextEncoder().encode(csvOf([['file', 'who', 'words', 'where'], ...rows], separatorFor())),
      'text/csv',
    );
  };
  const items = (): MenuItem[] => [
    ...(id === undefined
      ? []
      : [
          { title: 'Save a table for a translator', run: saveTable },
          { title: 'Bring in a table…', run: () => chooseFiles('.csv,.tsv,.txt,text/csv', false, ([file]) => file && void bringTable(p, id, file, texts)) },
        ]),
    { title: 'Save the lines without a recording', apart: id !== undefined, disabled: silent === 0, run: saveReading },
    { title: 'Bring in recordings…', disabled: !said, run: () => chooseFiles(SOUNDS, true, (files) => void bringRecordings(p, files, id)) },
    ...(id === undefined
      ? []
      : [
          { title: `Remove ${gone} without a text`, apart: true, disabled: gone === 0, run: () => void edits.does('language.tidy', { id }) },
          { title: `Remove ${name}`, run: () => void edits.does('language.remove', { id }) },
        ]),
  ];
  const go = (key: string | undefined): void => setSelected(key);
  if (texts.length === 0)
    return (
      <p class="muted list-none">
        {language ? 'The game has no words yet.' : 'Nobody says anything in this game yet: write a dialogue, and its lines can get recordings here.'}
      </p>
    );
  return (
    <>
      <div class="lang-bar">
        <fieldset class="seg">
          <legend class="sr-only">Which texts</legend>
          {language ? <ShowButton which="open" label="To do" show={show} count={countOf(texts, 'open')} onPick={look} /> : null}
          {said ? <ShowButton which="silent" label="Without a recording" show={show} count={silent} onPick={look} /> : null}
          <ShowButton which="all" label="All" show={show} count={texts.length} onPick={look} />
        </fieldset>
        <input type="search" aria-label="Find a text" placeholder="Find" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
        {id === undefined ? null : (
          <button type="button" title={`Play the game in ${name}`} onClick={() => p.onPlay(id)}>
            <IconPlay /> Play in {name}
          </button>
        )}
        <MenuButton label="Tables, recordings and more" class="icon" right items={items}>
          <IconMore />
        </MenuButton>
      </div>
      {letters === '' ? null : (
        <p class="lang-letters">
          <IconWarn /> No font of the game has these letters, and players see a question mark in their place:{' '}
          <span lang={id}>{[...letters].slice(0, 60).join(' ')}</span>
        </p>
      )}
      <Rows
        keys={keys}
        byKey={byKey}
        language={language}
        selected={selected}
        onSelect={go}
        empty={find !== '' ? 'Nothing like this is there.' : show === 'silent' ? 'Every line has its recording.' : 'Everything is translated.'}
      />
      {text ? (
        <Edit
          // Another text, and another state of this one after an undo, is another field.
          key={`${text.key}\n${text.other?.text ?? ''}`}
          {...p}
          text={text}
          writes={writing === text.key}
          onNext={() => {
            const next = nextKey(keys, byKey, text.key, show);
            write(next);
            go(next);
          }}
        />
      ) : null}
    </>
  );
}

function ShowButton(p: { which: Show; label: string; show: Show; count: number; onPick(show: Show): void }) {
  return (
    <button type="button" aria-pressed={p.show === p.which} onClick={() => p.onPick(p.which)}>
      {p.label} <span class="note">{p.count}</span>
    </button>
  );
}

function Rows(p: {
  keys: readonly string[];
  byKey: ReadonlyMap<string, Text>;
  language: Translation | undefined;
  selected: string | undefined;
  empty: string;
  onSelect(key: string): void;
}) {
  const { keys, byKey, language, selected } = p;
  const box = useRef<HTMLDivElement>(null);
  const view = useVirtual(box, keys.length);
  const at = selected === undefined ? -1 : keys.indexOf(selected);
  useEffect(() => {
    if (at >= 0) view.reveal(at);
  }, [at]);
  const onKeys = (e: KeyboardEvent): void => {
    const page = Math.max(1, Math.floor((box.current?.clientHeight ?? 0) / view.row) - 1);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + page, PageUp: at - page, Home: 0, End: keys.length - 1 }[e.key];
    if (e.key === 'Enter') document.getElementById('lang-words')?.focus();
    else if (to === undefined) return;
    else {
      const key = keys[Math.max(0, Math.min(keys.length - 1, to))];
      if (key !== undefined) p.onSelect(key);
    }
    e.preventDefault();
  };
  if (keys.length === 0) return <p class="muted list-none lang-rows">{p.empty}</p>;
  return (
    <div
      class="lang-rows"
      role="listbox"
      aria-label="Texts"
      tabIndex={0}
      aria-activedescendant={at >= view.first && at < view.last ? `lang-row-${at}` : undefined}
      ref={box}
      onKeyDown={onKeys}
    >
      <div class="tree-room" role="none" style={{ height: `${keys.length * view.row}px` }}>
        <div role="none" style={{ transform: `translateY(${view.first * view.row}px)` }}>
          {keys.slice(view.first, view.last).map((key, i) => {
            const t = byKey.get(key);
            const index = view.first + i;
            const { icon: Mark, words } = STATE[t?.state ?? 'done'];
            return (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the list has the keyboard, and its keys go through the rows
              <div
                key={key}
                id={`lang-row-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === at}
                aria-posinset={index + 1}
                aria-setsize={keys.length}
                class={`lang-row${index === at ? ' selected' : ''}`}
                onClick={() => p.onSelect(key)}
              >
                <span class="lang-line">
                  {t?.who === undefined ? null : <b>{t.who} </b>}
                  {t?.text ?? key}
                </span>
                <span
                  class={`lang-line note${t?.state === 'changed' || t?.state === 'long' ? ' look' : ''}`}
                  lang={t?.other?.text === undefined ? undefined : language?.id}
                >
                  {language ? (t?.other?.text ?? 'Not translated yet') : (t?.voice ?? 'No recording yet')}
                </span>
                {language ? (
                  <span class={`lang-mark ${t?.state ?? ''}`} role="img" aria-label={words} title={words}>
                    <Mark />
                  </span>
                ) : null}
                {t?.voice === undefined ? null : (
                  <span class="lang-voice" role="img" aria-label="Has a recording" title="Has a recording">
                    <IconSound />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** One text: the words of the game, those of the language, and the recording. */
function Edit(p: Tools & { language: Translation | undefined; name: string; text: Text; writes: boolean; onNext(): void }) {
  const { host, language, name, text } = p;
  const has = text.other?.text ?? '';
  const [length, setLength] = useState(has.length);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (p.writes) field.current?.focus();
  }, []);
  const lost = language && has !== '' ? shownIn(text.text).filter((n) => !shownIn(has).includes(n)) : [];
  const keep = (words: string): void => {
    if (language && words !== has) void translate(p, language.id, text.key, words);
  };
  const next = (): void => {
    keep(field.current?.value ?? has);
    p.onNext();
  };
  return (
    <section class="lang-edit" aria-label="The text">
      <p class="muted">
        {text.where}
        {text.who === undefined ? '' : `, ${text.who} says it`}
      </p>
      <p class="lang-text" lang={typeof host.project.language === 'string' ? host.project.language : undefined}>
        {text.text}
      </p>
      {language ? (
        <>
          {text.state === 'changed' && text.other ? (
            <p class="look">
              It was translated from other words: “{text.other.of}”.{' '}
              <button type="button" onClick={() => void translate(p, language.id, text.key, has)}>
                <IconCheck /> The translation is still right
              </button>
            </p>
          ) : null}
          <label for="lang-words">{name}</label>
          <textarea
            id="lang-words"
            class="words"
            ref={field}
            lang={language.id}
            rows={2}
            maxLength={text.most}
            defaultValue={has}
            onInput={(e) => setLength(e.currentTarget.value.length)}
            onChange={(e) => keep(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                e.stopPropagation();
                next();
              } else
                commitKeys(e, () => {
                  if (field.current) field.current.value = has;
                });
            }}
          />
          {lost.length === 0 ? null : <p class="look">The original shows {lost.map((n) => `{${n}}`).join(', ')}, and the translation does not.</p>}
        </>
      ) : null}
      <div class="lang-actions">
        {text.said ? <Recording {...p} /> : null}
        <span class="lang-room" />
        {length > text.most * 0.8 ? <output class="note">{`${length} of ${text.most} letters`}</output> : null}
        {language ? (
          <button type="button" title="Ctrl+Enter" onClick={next}>
            Next
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Recording(p: Tools & { language: Translation | undefined; name: string; text: Text }) {
  const { host, language, text } = p;
  const sound = text.voice === undefined ? undefined : assetsOf(host.project, 'sound').find((a) => a.id === text.voice);
  const first = language && !sound ? firstVoice(p) : undefined;
  return (
    <>
      {sound ? (
        <>
          <ListenButton place={`lang/${text.key}`} asset={soundOf(sound)} host={host} name="the recording" />
          <span class="lang-line">{sound.id}</span>
        </>
      ) : (
        <span class="muted">{first === undefined ? 'No recording yet.' : `The recording of the original is heard (${first}).`}</span>
      )}
      <button type="button" onClick={() => chooseFiles(SOUNDS, false, (files) => void bringRecordings(p, files, language?.id, text.key))}>
        {sound ? null : <IconPlus />} {sound ? 'Another recording…' : 'Add a recording…'}
      </button>
      {sound ? (
        <button type="button" onClick={() => void dropRecording(p, text.key, language?.id)}>
          Remove it
        </button>
      ) : null}
    </>
  );
}

/** What is heard with the line in the language of the game. */
function firstVoice({ host, text }: Tools & { text: Text }): string | undefined {
  for (const { step } of saidLines(host.project)) if (step.id === text.key) return step.voice;
  return undefined;
}
