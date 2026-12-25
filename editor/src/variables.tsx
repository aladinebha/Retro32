/** The game variables of the project: the list in the inspector, and the offer to declare the ones that a dialogue or a script names. */
import type { RObject } from '@retro32/commands';
import { isVariableName, KEEPS, type Keep, VARIABLE_KINDS, type Variable, type VariableKind } from '@retro32/protocol/variables';
import { useState } from 'preact/hooks';
import type { Edits } from './edit.ts';
import { IconPlus, IconTrash } from './icons.tsx';
import type { Problem } from './script-model.ts';
import { variableName } from './variable-name.ts';

/** More than this many are found by typing. */
const SHOWN = 30;

const KIND_LABEL: Readonly<Record<VariableKind, string>> = {
  any: 'Anything',
  int: 'Whole number',
  number: 'Number',
  bool: 'Yes or no',
  text: 'Words',
  list: 'List of numbers',
};

const KEEP_LABEL: Readonly<Record<Keep, string>> = {
  saved: 'Kept in the saved game',
  always: 'Stays in a new game too',
  never: 'Not kept',
};

const variablesOf = (project: RObject): readonly Variable[] => (project.variables ?? []) as unknown as readonly Variable[];

export function VariableList({ project, edits }: { project: RObject; edits: Edits }) {
  const [find, setFind] = useState('');
  const all = variablesOf(project);
  const wanted = find.trim().toLowerCase();
  const matches = all.filter((v) => wanted === '' || [v.id, v.begins, v.label, v.group].some((t) => t?.toLowerCase().includes(wanted)));
  const rest = matches.length - SHOWN;
  return (
    <>
      <p class="muted">What the game remembers, such as coins or a met friend. Dialogues and scripts share them: {'{coins}'} in a text shows one.</p>
      {all.length > SHOWN ? (
        <input
          type="search"
          aria-label="Find a variable"
          placeholder={`Find one of ${all.length}`}
          value={find}
          onInput={(e) => setFind(e.currentTarget.value)}
        />
      ) : null}
      <ul class="variables" aria-label="Variables">
        {matches
          .slice(0, SHOWN)
          .map((v) => (v.id === undefined ? <Family key={`${v.begins}*`} v={v} edits={edits} /> : <Row key={v.id} v={{ ...v, id: v.id }} edits={edits} />))}
      </ul>
      {rest > 0 ? <p class="muted">And {rest} more: type a part of the name to find them.</p> : null}
      <NewVariable edits={edits} taken={all} />
    </>
  );
}

function Row({ v, edits }: { v: Variable & { id: string }; edits: Edits }) {
  return (
    <li title={v.label}>
      <input
        type="text"
        aria-label={`Name of the variable ${v.id}`}
        key={v.id}
        defaultValue={v.id}
        maxLength={32}
        autoComplete="off"
        spellcheck={false}
        onChange={(e) => {
          const box = e.currentTarget;
          const name = variableName(box.value);
          box.value = v.id;
          if (name !== '' && name !== v.id) void edits.renameVariable(v.id, name);
        }}
      />
      <button type="button" class="icon" aria-label={`Delete ${v.id}`} title="Delete" onClick={() => void edits.deleteVariable({ id: v.id })}>
        <IconTrash />
      </button>
      <select
        aria-label={`What ${v.id} holds`}
        value={v.type}
        onChange={(e) => {
          const box = e.currentTarget;
          const type = box.value as VariableKind;
          // The start and the limits were for the old kind.
          void edits.setVariable({ id: v.id, type, start: null, min: null, max: null }).then((done) => {
            if (!done) box.value = v.type;
          });
        }}
      >
        {VARIABLE_KINDS.map((k) => (
          <option key={k} value={k}>
            {KIND_LABEL[k]}
          </option>
        ))}
      </select>
      <Start v={v} edits={edits} />
      <Keeps v={v} name={v.id} which={{ id: v.id }} edits={edits} />
    </li>
  );
}

/** What becomes of a variable when the game ends. */
function Keeps({ v, name, which, edits }: { v: Variable; name: string; which: { id: string } | { begins: string }; edits: Edits }) {
  return (
    <select
      class="keep"
      aria-label={`What becomes of ${name} when the game ends`}
      title="What becomes of it when the game ends"
      value={v.keep ?? 'saved'}
      onChange={(e) => {
        const box = e.currentTarget;
        void edits.setVariable({ ...which, keep: box.value as Keep }).then((done) => {
          if (!done) box.value = v.keep ?? 'saved';
        });
      }}
    >
      {KEEPS.map((k) => (
        <option key={k} value={k}>
          {KEEP_LABEL[k]}
        </option>
      ))}
    </select>
  );
}

/** What a variable holds when the game begins. */
function Start({ v, edits }: { v: Variable & { id: string }; edits: Edits }) {
  const label = `What ${v.id} is at the start`;
  if (v.type === 'any' || v.type === 'list') return null;
  if (v.type === 'bool')
    return (
      <select
        aria-label={label}
        value={v.start === undefined ? '' : String(v.start)}
        onChange={(e) => void edits.setVariable({ id: v.id, start: e.currentTarget.value === '' ? null : e.currentTarget.value === 'true' })}
      >
        <option value="">not set</option>
        <option value="false">no</option>
        <option value="true">yes</option>
      </select>
    );
  const isNumber = v.type !== 'text';
  const shown = v.start === undefined ? '' : String(v.start);
  return (
    <input
      type="text"
      inputMode={isNumber ? 'decimal' : 'text'}
      aria-label={label}
      key={shown}
      defaultValue={shown}
      placeholder="not set"
      maxLength={256}
      autoComplete="off"
      onChange={(e) => {
        const box = e.currentTarget;
        const text = box.value;
        void edits.setVariable({ id: v.id, start: text === '' ? null : isNumber ? Number(text) : text }).then((done) => {
          if (!done) box.value = shown;
        });
      }}
    />
  );
}

/** Names that scripts make up. */
function Family({ v, edits }: { v: Variable; edits: Edits }) {
  const what = v.begins === '' ? 'Every other name' : `${v.begins}…`;
  return (
    <li title={v.label}>
      <span class="family">{what}</span>
      <button type="button" class="icon" aria-label={`Delete ${what}`} title="Delete" onClick={() => void edits.deleteVariable({ begins: v.begins ?? '' })}>
        <IconTrash />
      </button>
      <span class="muted">{KIND_LABEL[v.type]}, for names that scripts make up</span>
      <Keeps v={v} name={what} which={{ begins: v.begins ?? '' }} edits={edits} />
    </li>
  );
}

function NewVariable({ edits, taken }: { edits: Edits; taken: readonly Variable[] }) {
  const [text, setText] = useState('');
  const name = variableName(text);
  const problem =
    name === ''
      ? undefined
      : taken.some((v) => v.id === name)
        ? `There is a variable ${name} already.`
        : isVariableName(name)
          ? undefined
          : `The game uses the name ${name} itself.`;
  return (
    <form
      class="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (name !== '' && !problem) void edits.setVariable({ id: name }).then((done) => done && setText(''));
      }}
    >
      <input
        type="text"
        aria-label="Name of a new variable"
        placeholder="coins"
        value={text}
        maxLength={32}
        autoComplete="off"
        onInput={(e) => setText(e.currentTarget.value)}
      />
      <button type="submit" disabled={name === '' || problem !== undefined}>
        <IconPlus /> Add
      </button>
      {problem ? <span class="muted">{problem}</span> : null}
    </form>
  );
}

/** Under a text that names variables which nobody has declared. */
export function DeclareButtons({ problems, edits }: { problems: readonly Problem[]; edits: Edits }) {
  const wanted = new Map(problems.flatMap((p) => (p.variable ? [[p.variable.id, p.variable] as const] : [])));
  if (wanted.size === 0) return null;
  const list = [...wanted.values()];
  return (
    <div class="row">
      {list.slice(0, 6).map((v) => (
        <button key={v.id} type="button" onClick={() => void edits.setVariable(v)}>
          Declare {v.id}
        </button>
      ))}
      <span class="muted">A variable is declared once, so that a name with a typing mistake is found.</span>
    </div>
  );
}
